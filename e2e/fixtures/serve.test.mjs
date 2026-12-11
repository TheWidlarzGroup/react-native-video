import { test, expect, beforeAll, afterAll } from 'bun:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { join } from 'node:path';

// A free port from the OS, so the test doesn't collide with whatever else listens on a
// fixed one (and doesn't talk to that other server by mistake).
const PORT = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
const BASE = `http://127.0.0.1:${PORT}`;
let proc;

// Stands in for `xcrun` on the /__open-link route: records its arguments and fails the
// first call, the way `simctl openurl` times out on a slow runner.
const fakeDir = mkdtempSync(join(tmpdir(), 'rnv-open-link-'));
const fakeXcrun = join(fakeDir, 'xcrun');
const fakeCalls = join(fakeDir, 'calls');
const requestLog = join(fakeDir, 'requests.log');
writeFileSync(
  fakeXcrun,
  `#!/bin/sh\necho "$@" >> "${fakeCalls}"\n[ "$(wc -l < "${fakeCalls}")" -gt 1 ] || exit 60\n`
);
chmodSync(fakeXcrun, 0o755);

beforeAll(async () => {
  proc = spawn('node', ['e2e/fixtures/serve.mjs', 'e2e/fixtures/media', String(PORT)], {
    stdio: 'ignore',
    env: { ...process.env, E2E_XCRUN: fakeXcrun, E2E_OPEN_LINK_PAUSE_MS: '10', E2E_SIM_UDID: 'SIM-1', E2E_FIXTURE_LOG: requestLog },
  });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/short.mp4`, { method: 'HEAD' });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('server did not start');
});

afterAll(() => {
  proc?.kill();
  rmSync(fakeDir, { recursive: true, force: true });
});

test('serves a fixture with the right content type', async () => {
  const res = await fetch(`${BASE}/short.mp4`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('video/mp4');
});

test('serves a WebVTT subtitle file as text/vtt', async () => {
  const res = await fetch(`${BASE}/subs-en.vtt`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/vtt');
  expect((await res.text()).startsWith('WEBVTT')).toBe(true);
});

test('?noRanges answers a Range request with the whole file and no Accept-Ranges', async () => {
  const whole = await (await fetch(`${BASE}/subs-en.vtt`)).text();
  const res = await fetch(`${BASE}/subs-en.vtt?noRanges`, { headers: { Range: 'bytes=0-1' } });
  expect(res.status).toBe(200);
  expect(res.headers.get('accept-ranges')).toBeNull();
  expect(await res.text()).toBe(whole);
});

test('?delay=<ms> holds the response back, and only a whole number of milliseconds does', async () => {
  const timed = async (query) => {
    const started = Date.now();
    const res = await fetch(`${BASE}/subs-en.vtt${query}`);
    await res.arrayBuffer();
    return { status: res.status, ms: Date.now() - started };
  };
  const delayed = await timed('?delay=400');
  expect(delayed.status).toBe(200);
  expect(delayed.ms).toBeGreaterThanOrEqual(390);
  for (const query of ['', '?delay=abc', '?delay=-400', '?delay=1.5']) {
    const plain = await timed(query);
    expect(plain.status).toBe(200);
    expect(plain.ms).toBeLessThan(390);
  }
});

test('serves the HLS manifest from a subdirectory', async () => {
  const res = await fetch(`${BASE}/hls/index.m3u8`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl');
});

test('a token cut off with /__go-offline loses the connection; other requests do not', async () => {
  expect((await fetch(`${BASE}/short.mp4?token=t1`)).status).toBe(200);
  expect((await fetch(`${BASE}/__go-offline?token=t1`)).status).toBe(200);
  await expect(fetch(`${BASE}/short.mp4?token=t1`)).rejects.toThrow();
  expect((await fetch(`${BASE}/short.mp4?token=t2`)).status).toBe(200);
  expect((await fetch(`${BASE}/short.mp4`)).status).toBe(200);
  expect((await fetch(`${BASE}/__go-offline`)).status).toBe(400);
});

test('serves a playlist without an extension as HLS, by its first bytes', async () => {
  const res = await fetch(`${BASE}/hls-noext/stream`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl');
});

test('counts the requests of a token', async () => {
  expect(await (await fetch(`${BASE}/__requests?token=c1`)).json()).toEqual({ count: 0 });
  await fetch(`${BASE}/does-not-exist.mp4?token=c1`);
  await fetch(`${BASE}/short.mp4?token=c1`);
  await fetch(`${BASE}/short.mp4?token=c2`);
  expect(await (await fetch(`${BASE}/__requests?token=c1`)).json()).toEqual({ count: 2 });
  expect((await fetch(`${BASE}/__requests`)).status).toBe(400);
});

test('redirects with /__redirect, from localhost to another host name', async () => {
  const url = '/__redirect?to=hls-noext/master';
  const location = async (base, path = url) => {
    const res = await fetch(base + path, { redirect: 'manual' });
    return [res.status, res.headers.get('location')];
  };
  expect(await location(BASE)).toEqual([302, '/hls-noext/master']);
  expect(await location(`http://localhost:${PORT}`)).toEqual([302, `${BASE}/hls-noext/master`]);
  expect((await fetch(BASE + url)).headers.get('content-type')).toBe(
    'application/vnd.apple.mpegurl'
  );
  for (const bad of ['', '?to=', '?to=//evil.example', '?to=http://evil.example', '?to=/a']) {
    expect((await location(BASE, `/__redirect${bad}`))[0]).toBe(400);
  }
});

test("refuses the hls-query master's own query on any other file", async () => {
  const status = async (path) => (await fetch(BASE + path)).status;
  expect(await status('/hls-query/index.m3u8?master=1')).toBe(200);
  expect(await status('/hls/index.m3u8?variant=1')).toBe(200);
  expect(await status('/hls/index.m3u8?master=1')).toBe(403);
  expect(await status('/hls/index.m3u8?variant=1&master=1')).toBe(403);
  expect(await status('/hls/seg_000.ts?master=1')).toBe(403);
});

test('answers 503 under /__unavailable/', async () => {
  expect((await fetch(`${BASE}/__unavailable/short.mp4`)).status).toBe(503);
});

test('asks for the header under /__protected/', async () => {
  const url = `${BASE}/__protected/hls/index.m3u8`;
  expect((await fetch(url)).status).toBe(401);
  const res = await fetch(url, { headers: { 'x-e2e-key': 'fixture' } });
  expect(res.status).toBe(200);
  expect(await res.text()).toStartWith('#EXTM3U');
});

test('honours Range requests', async () => {
  const res = await fetch(`${BASE}/short.mp4`, { headers: { Range: 'bytes=0-99' } });
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toMatch(/^bytes 0-99\/\d+$/);
  expect((await res.arrayBuffer()).byteLength).toBe(100);
});

test('404s an unknown path', async () => {
  expect((await fetch(`${BASE}/does-not-exist.mp4`)).status).toBe(404);
});

test('refuses to escape the root directory', async () => {
  const res = await fetch(`${BASE}/../../package.json`);
  expect(res.status).toBe(404);
});

test('ignores malformed Range header and serves full file', async () => {
  const res1 = await fetch(`${BASE}/short.mp4`, { headers: { Range: 'bytes=abc-def' } });
  expect(res1.status).toBe(200);

  // Verify server is still alive after malformed request
  const res2 = await fetch(`${BASE}/short.mp4`);
  expect(res2.status).toBe(200);
});

test('returns 416 for start beyond EOF', async () => {
  const res = await fetch(`${BASE}/short.mp4`, { headers: { Range: 'bytes=999999999-9999999999' } });
  expect(res.status).toBe(416);
  expect(res.headers.get('content-range')).toMatch(/^bytes \*\/\d+$/);
});

test('handles suffix ranges correctly (bytes=-N)', async () => {
  const res = await fetch(`${BASE}/short.mp4`, { headers: { Range: 'bytes=-100' } });
  expect(res.status).toBe(206);
  const data = await res.arrayBuffer();
  expect(data.byteLength).toBe(100);
  // The Content-Range header should indicate it's the last 100 bytes
  const contentRange = res.headers.get('content-range');
  expect(contentRange).toMatch(/^bytes \d+-\d+\/\d+$/);
});

test('handles open-ended ranges correctly (bytes=N-)', async () => {
  const res = await fetch(`${BASE}/short.mp4`, { headers: { Range: 'bytes=100-' } });
  expect(res.status).toBe(206);
  const data = await res.arrayBuffer();
  // Should return from byte 100 to EOF
  const contentRange = res.headers.get('content-range');
  expect(contentRange).toMatch(/^bytes 100-\d+\/\d+$/);
  // Verify Content-Length matches actual data
  const contentLength = parseInt(res.headers.get('content-length'), 10);
  expect(data.byteLength).toBe(contentLength);
});

const openLinkUrl = (link) => `${BASE}/__open-link?url=${encodeURIComponent(link)}`;

const elapsedMs = async (url, init) => {
  const start = performance.now();
  const res = await fetch(url, init);
  await res.arrayBuffer();
  return { res, ms: performance.now() - start };
};

test('?hold keeps a request waiting, then serves the file', async () => {
  const { res, ms } = await elapsedMs(`${BASE}/short.mp4?hold=300`, {
    headers: { Range: 'bytes=0-99' },
  });
  expect(res.status).toBe(206);
  expect(ms).toBeGreaterThanOrEqual(290);
});

test('?hold with holdId holds every request of the id until one moment, then none', async () => {
  const url = `${BASE}/short.mp4?hold=400&holdId=serve-test-1`;
  // Two parallel requests (AVPlayer's range requests) end together, not one hold apart.
  const [a, b] = await Promise.all([elapsedMs(url), elapsedMs(url, { headers: { Range: 'bytes=0-1' } })]);
  expect(a.res.status).toBe(200);
  expect(b.res.status).toBe(206);
  for (const { ms } of [a, b]) {
    expect(ms).toBeGreaterThanOrEqual(390);
    expect(ms).toBeLessThan(700);
  }
  // After that moment the id is not held again.
  expect((await elapsedMs(url)).ms).toBeLessThan(250);
  // Another id waits again.
  expect((await elapsedMs(`${BASE}/short.mp4?hold=300&holdId=serve-test-2`)).ms).toBeGreaterThanOrEqual(290);
});

test('/__release ends the hold of an id, for waiting requests and later ones', async () => {
  const url = `${BASE}/subs-en.vtt?hold=60000&holdId=released`;
  const started = Date.now();
  const waiting = fetch(url);
  await new Promise((r) => setTimeout(r, 200));
  expect((await fetch(`${BASE}/__release?holdId=released`)).status).toBe(200);
  expect((await waiting).status).toBe(200);
  expect((await fetch(url)).status).toBe(200);
  expect(Date.now() - started).toBeLessThan(5000);
  expect((await fetch(`${BASE}/__release`)).status).toBe(400);
});

test('?hold ignores a value that is not a positive number', async () => {
  for (const hold of ['0', '-5', 'abc', '', 'NaN', '-Infinity']) {
    const { res, ms } = await elapsedMs(`${BASE}/short.mp4?hold=${hold}`);
    expect(res.status).toBe(200);
    expect(ms).toBeLessThan(250);
  }
});

test('?hold above the cap is still held (capped at MAX_HOLD_MS), not answered at once', async () => {
  for (const hold of ['1e12', 'Infinity']) {
    const controller = new AbortController();
    let answered = false;
    const pending = fetch(`${BASE}/short.mp4?hold=${hold}`, { signal: controller.signal }).then((res) => {
      answered = true;
      return res;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(answered).toBe(false);
    controller.abort();
    await expect(pending).rejects.toThrow();
  }
});

test('a held request whose client went away is dropped, and the server keeps serving', async () => {
  const controller = new AbortController();
  const pending = fetch(`${BASE}/short.mp4?hold=60000`, { signal: controller.signal });
  await new Promise((r) => setTimeout(r, 50));
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect((await fetch(`${BASE}/short.mp4`, { method: 'HEAD' })).status).toBe(200);
});

test('/__header-watch counts the watched requests and the ones that carried the header', async () => {
  const token = `t-${Date.now()}`;
  expect((await fetch(`${BASE}/__header-watch?token=${token}&prefix=hls/`)).status).toBe(200);
  await fetch(`${BASE}/hls/index.m3u8`, { headers: { 'X-RNV-Test': token } });
  await fetch(`${BASE}/hls/seg_000.ts`, { headers: { 'X-RNV-Test': token } });
  await fetch(`${BASE}/hls/seg_001.ts`); // no header
  await fetch(`${BASE}/short.mp4`, { headers: { 'X-RNV-Test': token } }); // not watched
  const stats = await (await fetch(`${BASE}/__header-stats?token=${token}`)).json();
  expect(stats).toEqual({ total: 3, withHeader: 2, segments: 2, segmentsWithHeader: 1 });
});

test('/__header-stats ends the watch: later requests are not counted', async () => {
  const token = `t-end-${Date.now()}`;
  await fetch(`${BASE}/__header-watch?token=${token}&prefix=short.mp4`);
  await fetch(`${BASE}/short.mp4`, { method: 'HEAD', headers: { 'X-RNV-Test': token } });
  const first = await (await fetch(`${BASE}/__header-stats?token=${token}`)).json();
  expect(first).toEqual({ total: 1, withHeader: 1, segments: 0, segmentsWithHeader: 0 });
  await fetch(`${BASE}/short.mp4`, { method: 'HEAD' });
  expect(await (await fetch(`${BASE}/__header-stats?token=${token}`)).json()).toEqual(first);
});

test('/__header-watch needs a token and a prefix, and stats need a watch', async () => {
  expect((await fetch(`${BASE}/__header-watch?token=x`)).status).toBe(400);
  expect((await fetch(`${BASE}/__header-watch?prefix=hls/`)).status).toBe(400);
  expect((await fetch(`${BASE}/__header-stats?token=never-watched`)).status).toBe(404);
});

test('/__cmcd tells where the segments of a header value had their CMCD', async () => {
  const headers = { 'X-RNV-Test': `t-cmcd-${Date.now()}` };
  const cmcd = async () => (await fetch(`${BASE}/__cmcd?token=${headers['X-RNV-Test']}`)).json();
  expect(await cmcd()).toEqual({ segments: 0, query: 0, header: 0, said: {} });
  await fetch(`${BASE}/hls/seg_000.ts?CMCD=${encodeURIComponent('bl=1,sid="a"')}`, { headers });
  await fetch(`${BASE}/hls/seg_001.ts`, { headers: { ...headers, 'CMCD-Session': 'sid="b"', 'CMCD-Request': 'bl=2' } });
  await fetch(`${BASE}/hls/seg_002.ts`, { headers });
  await fetch(`${BASE}/hls/index.m3u8?CMCD=x`, { headers }); // not a segment
  await fetch(`${BASE}/hls/seg_003.ts?CMCD=x`); // another source
  expect(await cmcd()).toEqual({
    segments: 3,
    query: 1,
    header: 1,
    said: { query: 'bl=1,sid="a"', session: 'sid="b"', request: 'bl=2' },
  });
  expect((await fetch(`${BASE}/__cmcd`)).status).toBe(400);
});

test('/__paths counts the requests of a header value per path', async () => {
  const headers = { 'X-RNV-Test': `t-paths-${Date.now()}` };
  const paths = async () => (await fetch(`${BASE}/__paths?token=${headers['X-RNV-Test']}`)).json();
  expect(await paths()).toEqual({});
  await fetch(`${BASE}/hls/seg_000.ts`, { headers });
  await fetch(`${BASE}/hls/seg_000.ts`, { headers });
  await fetch(`${BASE}/hls/seg_001.ts?x=1`, { headers });
  await fetch(`${BASE}/hls/seg_000.ts`); // no header
  await fetch(`${BASE}/hls/seg_000.ts`, { headers: { 'X-RNV-Test': 'another' } });
  expect(await paths()).toEqual({ '/hls/seg_000.ts': 2, '/hls/seg_001.ts': 1 });
  expect((await fetch(`${BASE}/__paths`)).status).toBe(400);
});

test('/__open-link opens a scenario link on the simulator, retrying a failed attempt', async () => {
  const res = await fetch(openLinkUrl('rnvtest://scenario/mp4'), { method: 'POST' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, attempts: 2 });
  expect(readFileSync(fakeCalls, 'utf8')).toBe(
    'simctl openurl SIM-1 rnvtest://scenario/mp4\nsimctl openurl SIM-1 rnvtest://scenario/mp4\n'
  );
});

test('/__open-link refuses anything but a scenario link', async () => {
  const before = readFileSync(fakeCalls, 'utf8');
  for (const link of ['https://example.com', 'rnvtest://scenario/mp4 --help', '']) {
    expect((await fetch(openLinkUrl(link), { method: 'POST' })).status).toBe(400);
  }
  expect(readFileSync(fakeCalls, 'utf8')).toBe(before);
});

test('/__open-link targets the simulator the flow names, and refuses a non-UDID', async () => {
  const udid = '7D16E67F-1E34-43CB-BD36-B95CCE24981A';
  const res = await fetch(`${openLinkUrl('rnvtest://scenario/hls')}&device=${udid}`, { method: 'POST' });
  expect(res.status).toBe(200);
  expect(readFileSync(fakeCalls, 'utf8').trimEnd().split('\n').at(-1)).toBe(
    `simctl openurl ${udid} rnvtest://scenario/hls`
  );
  const bad = await fetch(`${openLinkUrl('rnvtest://scenario/hls')}&device=booted`, { method: 'POST' });
  expect(bad.status).toBe(400);
});

test('/__open-link is POST only', async () => {
  expect((await fetch(openLinkUrl('rnvtest://scenario/mp4'))).status).toBe(405);
});

test('E2E_FIXTURE_LOG gets one line per request, without the query', async () => {
  const before = existsSync(requestLog) ? readFileSync(requestLog, 'utf8').length : 0;
  const lines = async (count) => {
    for (let i = 0; i < 50; i++) {
      const all = readFileSync(requestLog, 'utf8').slice(before).trimEnd().split('\n');
      if (all.length >= count) return all;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('the request log did not grow');
  };
  await (await fetch(`${BASE}/subs-en.vtt?token=secret`, { headers: { Range: 'bytes=0-5' } })).arrayBuffer();
  await (await fetch(`${BASE}/missing.mp4`)).arrayBuffer();
  await fetch(`${BASE}/__go-offline?token=log-test`);
  await fetch(`${BASE}/subs-en.vtt?token=log-test`).catch(() => {});

  const [range, missing, offline, dropped] = await lines(4);
  expect(range).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3} GET \/subs-en\.vtt bytes=0-5 206 \d+ms$/);
  expect(missing).toMatch(/ GET \/missing\.mp4 404 \d+ms$/);
  expect(offline).toMatch(/ GET \/__go-offline 200 \d+ms$/);
  expect(dropped).toMatch(/ GET \/subs-en\.vtt no answer \d+ms$/);
});

test('?failSegment=<n> marks segment n of a playlist, and that segment answers 404', async () => {
  const res = await fetch(`${BASE}/hls/index.m3u8?failSegment=2`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl');
  const segments = (await res.text()).split('\n').filter((line) => line && !line.startsWith('#'));
  expect(segments).toEqual(['seg_000.ts', 'seg_001.ts', 'seg_002.ts?segment404', 'seg_003.ts']);
  expect((await fetch(`${BASE}/hls/seg_002.ts?segment404`)).status).toBe(404);
  expect((await fetch(`${BASE}/hls/seg_002.ts`)).status).toBe(200);
  // Not a number, or on something other than a playlist
  expect((await fetch(`${BASE}/hls/index.m3u8?failSegment=x`)).status).toBe(400);
  expect((await fetch(`${BASE}/short.mp4?failSegment=1`)).status).toBe(200);
});

test('?stallSegment=<n> holds segment n back from the playlist request, and only that one', async () => {
  const res = await fetch(`${BASE}/hls/index.m3u8?stallSegment=1`);
  expect(res.status).toBe(200);
  const segments = (await res.text()).split('\n').filter((line) => line && !line.startsWith('#'));
  expect(segments[0]).toBe('seg_000.ts');
  expect(segments[1]).toMatch(/^seg_001\.ts\?hold=6500&holdId=stall-\d+-\d+$/);
  expect(segments.slice(2)).toEqual(['seg_002.ts', 'seg_003.ts']);
  // The held segment is the hold this server already has: released early by its id, here
  const id = new URL(segments[1], 'http://x').searchParams.get('holdId');
  const started = Date.now();
  const waiting = fetch(`${BASE}/hls/${segments[1]}`);
  await new Promise((r) => setTimeout(r, 300));
  expect(Date.now() - started).toBeGreaterThanOrEqual(290);
  expect((await fetch(`${BASE}/__release?holdId=${id}`)).status).toBe(200);
  expect((await waiting).status).toBe(200);
  expect(Date.now() - started).toBeLessThan(5000);
});
