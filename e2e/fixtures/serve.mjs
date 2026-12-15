// Static file server for E2E media fixtures. No dependencies on purpose: `npx serve`
// would fetch a package from the network before every CI job, which is a flake source
// unrelated to the library under test.
import { createServer } from 'node:http';
import { appendFileSync, closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';
import { join, normalize, extname, resolve } from 'node:path';
import { openLink, scenarioLink, simulatorDevice } from './open-link.mjs';
import { gsm, gsmAction, emulatorSerial } from './gsm.mjs';
import { mediaKey, sendMediaKey } from './media-key.mjs';

const [, , rootArg = 'e2e/fixtures/media', portArg = '8090'] = process.argv;
const root = resolve(rootArg);
const port = Number(portArg);

const TYPES = {
  '.mp4': 'video/mp4',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.vtt': 'text/vtt',
};

// Tokens whose media requests now fail as a lost connection would (the socket is closed
// without an answer). `GET /__go-offline?token=<t>` adds one: smoke-cache.yaml cuts its source
// off after the first playback, so a second playback can only come from the disk cache.
const offlineTokens = new Set();

// A file without a known extension (hls-noext/stream) is typed by its first bytes, the way a
// CDN serves a playlist behind a uri that does not show it.
function sniffType(file) {
  const head = Buffer.alloc(7);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  return head.toString('latin1') === '#EXTM3U' ? TYPES['.m3u8'] : 'application/octet-stream';
}

// Requests seen per `?token=`, for flows that count how often the player asked
// (`GET /__requests?token=<t>` answers `{ "count": n }`; smoke-retry-count.yaml).
const requestCounts = new Map();

// Common Media Client Data of a source's segments, told apart by the request header the source
// carries: `GET /__cmcd?token=<t>` answers how many segments were asked for with
// `X-RNV-Test: <t>`, how many had it in the query and in headers, and what the last one said
// (smoke-cmcd.yaml).
const cmcdCounts = new Map();

function countCmcd(req, path, query) {
  const token = req.headers['x-rnv-test'];
  if (!token || extname(path) !== '.ts') return;
  const seen = cmcdCounts.get(token) ?? { segments: 0, query: 0, header: 0, said: {} };
  const said = {};
  if (query.has('CMCD')) said.query = query.get('CMCD');
  for (const part of ['object', 'request', 'session', 'status']) {
    const value = req.headers[`cmcd-${part}`];
    if (value !== undefined) said[part] = value;
  }
  seen.segments += 1;
  if (said.query !== undefined) seen.query += 1;
  if (Object.keys(said).some((key) => key !== 'query')) seen.header += 1;
  seen.said = { ...seen.said, ...said };
  cmcdCounts.set(token, seen);
}

// Request headers of a source (`headers` in the source config). `GET
// /__header-watch?token=<t>&prefix=<path>` starts counting every later request whose path
// starts with `/<prefix>`: how many there were, how many carried `X-RNV-Test: <t>`, and the
// same for HLS segments (`.ts`). `GET /__header-stats?token=<t>` answers the counts as JSON
// and ends the watch: later reads answer the same counts, and the flows that run after it
// are not counted or logged. Each watched request is logged with the header it carried
// (smoke-headers-*.yaml).
const HEADER_NAME = 'x-rnv-test';
const headerWatches = new Map();

function countHeaders(req, path) {
  for (const [token, watch] of headerWatches) {
    if (watch.ended || !path.startsWith(`/${watch.prefix}`)) continue;
    const carried = req.headers[HEADER_NAME] === token;
    const segment = extname(path) === '.ts';
    watch.total += 1;
    if (carried) watch.withHeader += 1;
    if (segment) {
      watch.segments += 1;
      if (carried) watch.segmentsWithHeader += 1;
    }
    console.log(`[fixtures] header ${path}: ${HEADER_NAME}=${req.headers[HEADER_NAME] ?? '(none)'}`);
  }
}

// Media requests per path of a source, told apart by the request header it carries on every one
// of them: `GET /__paths?token=<t>` answers `{ "/hls-quality/v0_000.ts": 1, ... }` for
// `X-RNV-Test: <t>`. A query would not do: HLS segments are relative to the playlist and lose
// it (smoke-quality-*.yaml).
const pathCounts = new Map();

function countPath(req, path) {
  const token = req.headers[HEADER_NAME];
  if (!token) return;
  const counts = pathCounts.get(token) ?? new Map();
  counts.set(path, (counts.get(path) ?? 0) + 1);
  pathCounts.set(token, counts);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// `?delay=<ms>` holds a response back, so a flow can act while a source is still loading
// (smoke-replace-while-loading.yaml). Whole milliseconds only, and capped: a typo must not
// hang a job.
const MAX_DELAY_MS = 10000;
function responseDelay(url) {
  const raw = new URL(url, 'http://x').searchParams.get('delay');
  if (raw === null || !/^\d+$/.test(raw)) return 0;
  return Math.min(Number(raw), MAX_DELAY_MS);
}

// The one route that is not a file: iOS flows open their deep link through here (see
// open-link.mjs). It runs a process, so it answers loopback only, and only for a scenario
// link. The simulator comes from `&device=<udid>`, else E2E_SIM_UDID, else the booted one.
async function handleOpenLink(req, res) {
  const json = (status, body) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

  if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { ok: false, error: 'loopback only' });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
  const link = scenarioLink(req.url);
  if (!link) return json(400, { ok: false, error: 'expected ?url=rnvtest://scenario/<name>' });
  const device = simulatorDevice(req.url);
  if (device === null) return json(400, { ok: false, error: 'device must be a simulator UDID' });

  const result = await openLink({
    link,
    device: device || process.env.E2E_SIM_UDID || 'booted',
    xcrun: process.env.E2E_XCRUN || 'xcrun',
    pauseMs: Number(process.env.E2E_OPEN_LINK_PAUSE_MS || 2000),
  });
  console.log(`[fixtures] open-link ${link}: ${JSON.stringify(result)}`);
  return json(result.ok ? 200 : 502, result);
}

// Android flows start and end an incoming call through here (see gsm.mjs), which takes the
// app's audio focus and gives it back. Loopback only, like open-link: it runs a process. The
// emulator comes from `&device=<serial>`, else E2E_ANDROID_SERIAL, else the one adb picks.
async function handleGsm(req, res) {
  const json = (status, body) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

  if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { ok: false, error: 'loopback only' });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
  const action = gsmAction(req.url);
  if (!action) return json(400, { ok: false, error: 'expected ?action=call|cancel' });
  const serial = emulatorSerial(req.url);
  if (serial === null) return json(400, { ok: false, error: 'device must be an emulator serial' });

  const result = await gsm({ action, serial: serial || process.env.E2E_ANDROID_SERIAL || undefined });
  console.log(`[fixtures] gsm ${action}: ${JSON.stringify(result)}`);
  return json(result.ok ? 200 : 502, result);
}

// Android flows send a media key through here (see media-key.mjs). Loopback only and emulators
// only, like gsm.
async function handleMediaKey(req, res) {
  const json = (status, body) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

  if (!LOOPBACK.has(req.socket.remoteAddress)) return json(403, { ok: false, error: 'loopback only' });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
  const key = mediaKey(req.url);
  if (!key) return json(400, { ok: false, error: 'expected ?key=play|pause|stop' });
  const serial = emulatorSerial(req.url);
  if (serial === null) return json(400, { ok: false, error: 'device must be an emulator serial' });

  const result = await sendMediaKey({ key, serial: serial || process.env.E2E_ANDROID_SERIAL || undefined });
  console.log(`[fixtures] media key ${key}: ${JSON.stringify(result)}`);
  return json(result.ok ? 200 : 502, result);
}

// `?hold=<ms>` keeps a request waiting that long before it is answered, so a flow can
// look at what the app shows while a source loads. With `&holdId=<id>`, every request
// carrying the id waits until <ms> after the first one arrived, and once that moment has
// passed none waits: AVPlayer fetches a clip in several range requests, some of them in
// parallel, and holding each one by <ms> would multiply the wait. A client that goes away
// cancels its wait. Capped at MAX_HOLD_MS. `GET /__release?holdId=<id>` ends the hold of an id:
// smoke-background-while-loading.yaml lets the load go on once the app is in the background.
const MAX_HOLD_MS = 120_000;
const holdDeadlines = new Map();
const heldResponses = new Map();

function release(id) {
  holdDeadlines.set(id, 0);
  [...(heldResponses.get(id) ?? [])].forEach((respondNow) => respondNow());
}

function holdMs(url, now = Date.now()) {
  const { searchParams } = new URL(url, 'http://x');
  const hold = Math.min(Number(searchParams.get('hold')), MAX_HOLD_MS);
  if (!Number.isFinite(hold) || hold <= 0) return 0;
  const id = searchParams.get('holdId');
  if (id === null) return hold;
  if (!holdDeadlines.has(id)) holdDeadlines.set(id, now + hold);
  return Math.max(0, holdDeadlines.get(id) - now);
}

// E2E_FIXTURE_LOG=<file>: one line per request, for the failed flows' part of a CI job's log
// (scripts/e2e/failed-flow-log.mjs). Local time, like the app's event log and Maestro's
// report. The query is left out: it carries tokens.
const requestLog = process.env.E2E_FIXTURE_LOG;
const pad = (n, width = 2) => String(n).padStart(width, '0');
function localTime(d) {
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

function logRequest(req, res) {
  const started = new Date();
  const path = req.url.split('?', 1)[0];
  const range = req.headers.range ? ` ${req.headers.range}` : '';
  res.on('close', () => {
    // A client that went away, or a source taken offline: what the server never finished.
    const status = res.writableFinished ? res.statusCode : res.headersSent ? `${res.statusCode} aborted` : 'no answer';
    const line = `${localTime(started)} ${req.method} ${path}${range} ${status} ${Date.now() - started}ms\n`;
    try {
      appendFileSync(requestLog, line);
    } catch {
      // The log is an aid; a full disk must not take the fixtures down.
    }
  });
}

// `/__live/index.m3u8`: a live HLS stream made from the 2 s segments of `hls/` in a loop.
// A sliding window of LIVE_WINDOW segments, each with EXT-X-PROGRAM-DATE-TIME from the
// server clock, and a discontinuity where the loop wraps (the segments' timestamps restart).
// The stream "started" LIVE_BACKLOG_MS before the server, so the window is full at once.
const LIVE_SEGMENTS = 4;
const LIVE_SEGMENT_MS = 2000;
const LIVE_WINDOW = 4;
const LIVE_BACKLOG_MS = 60_000;
const liveStart = Date.now() - LIVE_BACKLOG_MS;

function livePlaylist(now, start = liveStart) {
  const newest = Math.floor((now - start) / LIVE_SEGMENT_MS) - 1; // last complete segment
  const first = Math.max(0, newest - LIVE_WINDOW + 1);
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${LIVE_SEGMENT_MS / 1000}`,
    `#EXT-X-MEDIA-SEQUENCE:${first}`,
    `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / LIVE_SEGMENTS)}`,
  ];
  for (let n = first; n <= newest; n++) {
    if (n > first && n % LIVE_SEGMENTS === 0) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(start + n * LIVE_SEGMENT_MS).toISOString()}`);
    lines.push(`#EXTINF:${(LIVE_SEGMENT_MS / 1000).toFixed(6)},`);
    lines.push(`../hls/seg_${String(n % LIVE_SEGMENTS).padStart(3, '0')}.ts`);
  }
  return lines.join('\n') + '\n';
}

const server = createServer((req, res) => {
  if (requestLog) logRequest(req, res);
  let delay = 0;
  try {
    delay = responseDelay(req.url);
  } catch {
    // An unparsable URL: respond() answers it.
  }
  const wait = Math.max(holdMs(req.url), delay);
  // holdMs() and responseDelay() already cap the wait; the bound is checked again here,
  // where the timer is set, so a code scanner sees that the request-controlled delay is
  // limited.
  if (!(wait > 0 && wait <= MAX_HOLD_MS)) return respond(req, res);
  const id = new URL(req.url, 'http://x').searchParams.get('holdId');
  const held = heldResponses.get(id) ?? new Set();
  const stopWaiting = () => {
    clearTimeout(timer);
    if (held.delete(respondNow) && held.size === 0) heldResponses.delete(id);
  };
  const respondNow = () => {
    stopWaiting();
    respond(req, res);
  };
  const timer = setTimeout(respondNow, wait);
  held.add(respondNow);
  heldResponses.set(id, held);
  res.on('close', stopWaiting);
});

function respond(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    const token = url.searchParams.get('token');

    if (path === '/__go-offline') {
      if (!token) {
        res.writeHead(400).end('expected ?token=<t>');
        return;
      }
      offlineTokens.add(token);
      console.log(`[fixtures] offline: ${token}`);
      res.writeHead(200).end('ok');
      return;
    }
    if (path === '/__release') {
      const id = url.searchParams.get('holdId');
      if (id) release(id);
      res.writeHead(id ? 200 : 400).end(id ? 'ok' : 'expected ?holdId=<id>');
      return;
    }
    if (token && offlineTokens.has(token)) {
      req.socket.destroy();
      return;
    }

    if (path === '/__header-watch') {
      const prefix = url.searchParams.get('prefix');
      if (!token || !prefix) {
        res.writeHead(400).end('expected ?token=<t>&prefix=<path>');
        return;
      }
      headerWatches.set(token, {
        prefix,
        ended: false,
        total: 0,
        withHeader: 0,
        segments: 0,
        segmentsWithHeader: 0,
      });
      res.writeHead(200).end('ok');
      return;
    }
    if (path === '/__header-stats') {
      const watch = token ? headerWatches.get(token) : undefined;
      if (watch) watch.ended = true;
      res
        .writeHead(watch ? 200 : 404, { 'Content-Type': 'application/json' })
        .end(
          JSON.stringify(
            watch
              ? { ...watch, prefix: undefined, ended: undefined }
              : { error: 'no watch for this token' },
          ),
        );
      return;
    }
    if (path === '/__cmcd') {
      const seen = token ? (cmcdCounts.get(token) ?? { segments: 0, query: 0, header: 0, said: {} }) : undefined;
      res
        .writeHead(seen ? 200 : 400, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(seen ?? { error: 'expected ?token=<t>' }));
      return;
    }
    if (path === '/__paths') {
      res
        .writeHead(token ? 200 : 400, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(token ? Object.fromEntries(pathCounts.get(token) ?? []) : { error: 'expected ?token=<t>' }));
      return;
    }
    countHeaders(req, path);
    countCmcd(req, path, url.searchParams);
    countPath(req, path);

    if (path === '/__requests') {
      res
        .writeHead(token ? 200 : 400, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(token ? { count: requestCounts.get(token) ?? 0 } : { error: 'expected ?token=<t>' }));
      return;
    }
    if (token) requestCounts.set(token, (requestCounts.get(token) ?? 0) + 1);
    // `/__redirect?to=<path>` answers 302 to that file, for a client on localhost under another
    // host name, as a playback URL that sends the player to a CDN does.
    if (path === '/__redirect') {
      const to = url.searchParams.get('to');
      if (!to || !/^[\w.-]+(\/[\w.-]+)*$/.test(to)) {
        res.writeHead(400).end('expected ?to=<path>');
        return;
      }
      const fromLocalhost = req.headers.host === `localhost:${port}`;
      res
        .writeHead(302, { Location: fromLocalhost ? `http://127.0.0.1:${port}/${to}` : `/${to}` })
        .end();
      return;
    }
    // A server that is temporarily unavailable (503), which players retry, unlike a 404.
    if (path.startsWith('/__unavailable/')) {
      res.writeHead(503).end();
      return;
    }

    if (path === '/__live/index.m3u8') {
      res
        .writeHead(200, { 'Content-Type': TYPES['.m3u8'], 'Cache-Control': 'no-store' })
        .end(livePlaylist(Date.now()));
      return;
    }
    if (path === '/__gsm') {
      handleGsm(req, res).catch((err) => {
        console.error(`[fixtures] gsm failed: ${err.message}`);
        res.destroy();
      });
      return;
    }
    if (path === '/__media-key') {
      handleMediaKey(req, res).catch((err) => {
        console.error(`[fixtures] media key failed: ${err.message}`);
        res.destroy();
      });
      return;
    }
    if (path === '/__open-link') {
      handleOpenLink(req, res).catch((err) => {
        console.error(`[fixtures] open-link failed: ${err.message}`);
        res.destroy();
      });
      return;
    }
    // `?master=` is in the address of the hls-query master playlist alone. Any other file asked
    // for with it was given a query that its playlist does not have, which no player does.
    if (url.searchParams.has('master') && path !== '/hls-query/index.m3u8') {
      console.error(`[fixtures] the master's query on another file: ${req.url}`);
      res.writeHead(403).end();
      return;
    }
    // Files under /__protected/ need a request header, as on a protected CDN.
    const isProtected = path.startsWith('/__protected/');
    if (isProtected && req.headers['x-e2e-key'] !== 'fixture') {
      res.writeHead(401).end();
      return;
    }

    const file = join(root, normalize(isProtected ? path.slice('/__protected'.length) : path));

    if (!file.startsWith(root)) {
      res.writeHead(404).end();
      return;
    }

    let size;
    try {
      const stat = statSync(file);
      if (!stat.isFile()) throw new Error('not a file');
      size = stat.size;
    } catch {
      res.writeHead(404).end();
      return;
    }

    const type = TYPES[extname(file)] ?? sniffType(file);
    // `?noRanges` answers as a host without Range support does (#5433): the whole file with
    // 200 and no Accept-Ranges, whatever Range the client asked for.
    const noRanges = url.searchParams.has('noRanges');
    const range = noRanges ? undefined : req.headers.range;

    // AVPlayer and ExoPlayer both request byte ranges; without this, playback stalls.
    if (range) {
      // Parse range strictly: bytes=<int>-<int>, bytes=<int>-, or bytes=-<int>
      const rangeMatch = /^bytes=(\d+)?-(\d+)?$/.exec(range);

      if (rangeMatch && (rangeMatch[1] !== undefined || rangeMatch[2] !== undefined)) {
        const startStr = rangeMatch[1];
        const endStr = rangeMatch[2];

        let start, end;

        if (startStr === undefined && endStr !== undefined) {
          // bytes=-N: last N bytes
          const suffix = Number(endStr);
          start = Math.max(0, size - suffix);
          end = size - 1;
        } else if (startStr !== undefined && endStr === undefined) {
          // bytes=N-: from N to EOF
          start = Number(startStr);
          end = size - 1;
        } else {
          // bytes=N-M: from N to M
          start = Number(startStr);
          end = Number(endStr);
        }

        // Clamp end to size - 1
        end = Math.min(end, size - 1);

        // Check if range is satisfiable
        if (start >= size || start > end) {
          res.writeHead(416, {
            'Content-Range': `bytes */${size}`,
          });
          res.end();
          return;
        }

        // Valid range
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
        });
        const stream = createReadStream(file, { start, end });
        stream.on('error', () => res.destroy());
        stream.pipe(res);
        return;
      }
      // Malformed range header: fall through to full file response
    }

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': size,
      ...(noRanges ? {} : { 'Accept-Ranges': 'bytes' }),
    });
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (err) {
    console.error(`[fixtures] unexpected error: ${err.message}`);
    res.destroy();
  }
}

server.on('error', (err) => {
  console.error(`[fixtures] ${err.message}`);
  process.exit(1);
});

server.listen(port, () => console.log(`[fixtures] serving ${root} on :${port}`));
