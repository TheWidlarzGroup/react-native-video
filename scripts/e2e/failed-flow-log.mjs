// Prints, for every failed flow in Maestro's JUnit report, what is needed to tell why it
// failed without downloading the artifact (hundreds of MB): the event panel at the failed
// step, the fixture server's requests while the flow ran, and the app's lines at the end of
// the flow's device log. All of it comes from files the leg already has: Maestro writes one
// directory per failed flow into its debug output (screen hierarchy of every failed step,
// logs/device-*), so each line belongs to that flow and not to another one that opens the
// same scenario. Prints nothing when no flow failed.
//
// The job log of a public repository is public: addresses, tokens, e-mails and home
// directories are replaced, and every list has a limit.
//
// Usage: failed-flow-log.mjs <report.xml> <maestro-debug-dir> [<fixture-server.log>]
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runIfMain } from './is-main.mjs';
import { flowTimes, parseJUnit } from './junit-summary.mjs';

export const MAX_FLOWS = 5;
export const MAX_EVENTS = 50;
export const MAX_SCREEN_TEXTS = 15;
export const MAX_REQUESTS = 30;
export const MAX_DEVICE_LINES = 30;
export const MAX_FRAMES = 25;
export const MAX_CRASH_HEADER = 8;
export const MAX_MARKER_LINES = 12;
export const MAX_LINE = 240;
// Read of one line before it is redacted: the patterns below cost up to its square.
export const MAX_RAW_LINE = 4000;
// Read of one file, from its end: a device log has no limit of its own.
const MAX_FILE_BYTES = 32 * 1024 * 1024;

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/;

function redactUrl(url) {
  // Only a fixture's path says anything; any other address goes as a whole, and no query
  // string is kept (`?token=`).
  const [, host, path] = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#]*@)?([^/:?#]*)(?::\d+)?([^?#]*)/i.exec(url) ?? [];
  if (host !== undefined && LOOPBACK_HOST.test(host)) return `<fixture>${path}`;
  return '<url>';
}

// Names whose value is a secret: the long ones also inside a longer name (`tokenValue`), the
// short ones as a word of it (`ckc` is in `playbackCallback` too).
const SECRET_NAME =
  '[\\w-]{0,40}?(?:token|secret|passw(?:or)?d|api[_-]?key|(?:access|private)[_-]?key|credential|signature|session[_-]?id|key-pair-id)[\\w-]{0,20}' +
  '|(?:[\\w-]{0,40}[_-])?(?:sig|hmac|jwt|spc|ckc|pssh|pwd)(?:base64)?|x-[\\w-]{1,40}';
const SECRET_RE = new RegExp(
  `(?<![\\w-])("?(?:${SECRET_NAME})(?:["']|%22)?\\s*(?:[=:]|%3D|%3A)\\s*(?:%22)?)(?!<redacted>)(?:"[^"]*"?|'[^']*'?|[^\\s"',;&)}\\]]+)`,
  'gi'
);

// Quantifiers are bounded: a line may be 4000 characters of anything (cleanLine).
export function redact(line) {
  return (
    line
      // To the next space or quote: addresses have commas and brackets too. `:\/\/` as in JSON.
      .replace(/\b[a-z][a-z0-9+.-]{0,30}:(?:\\?\/){2}[^\s"'<>]+/gi, redactUrl)
      .replace(/\b[a-z][a-z0-9+.-]{0,30}%3A%2F%2F[^\s"'<>]+/gi, '<url>')
      .replace(/(?<![\w:/])\/\/[\w-]{1,63}(?:\.[\w-]{1,63})+[^\s"'<>]*/g, '<url>')
      .replace(/\bdata:[\w.+-]{0,40}(?:\/[\w.+-]{0,40})?[;,][^\s"'<>]*/gi, '<url>')
      .replace(/\b[\w.+-]{1,64}(?:@|%40)[\w-]{1,63}(?:\.[\w-]{1,63})+/g, '<email>')
      // A header's value has spaces and more than one secret: the rest of the line.
      .replace(
        /(authorization["']?\s*[=:]\s*["']?(?:bearer|basic|digest|token)\b|authorization["']?\s*[=:]|\bcookie["']?\s*[=:]|-----BEGIN [A-Z ]{0,30}KEY-----).*$/i,
        '$1 <redacted>'
      )
      .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 <redacted>')
      .replace(SECRET_RE, (all, name) => `${name}${/["']$/.test(all) ? `${all.at(-1)}<redacted>${all.at(-1)}` : '<redacted>'}`)
      .replace(/\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|npm_\w{20,}|xox[a-z]-[\w-]{10,}|A(?:KIA|SIA|PKA)\w{10,}|AIza[\w-]{30,}|eyJ[\w-]{8,}(?:\.[\w-]*){0,2})/g, '<redacted>')
      .replace(/\bip(?:-\d{1,3}){4}\b|\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
      .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])/gi, '<ip>')
      .replace(/(?<![\w:])[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?(?:%\w{1,15})?(?![\w:])/gi, '<ip>')
      .replace(/(?<![\w-])[\w-]{1,63}(?:\.[\w-]{1,63}){0,5}\.(?:local|internal|corp|lan)(?![\w.(])/gi, '<host>')
      .replace(/\/(?:Users|home)\/[^/\s"']+/g, '~')
      // What no rule above knows: long base64 (without its `/`, or a path would be one) and hex.
      .replace(/(?<![\w+])(?=[A-Za-z+]*\d)(?=[\d+a-z]*[A-Z])(?=[\d+A-Z]*[a-z])[A-Za-z\d+]{32,}={0,2}|\b[0-9a-f]{32,}\b/g, '<redacted>')
  );
}

/* eslint-disable no-control-regex */
// Escape sequences (with the 8-bit forms), then what cannot be seen: control characters, the
// line separators of Unicode, zero-width and direction marks. Any of them splits a secret.
const ESCAPE_RE = /\u001b\][^\u0007\u001b]*\u0007?|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
const INVISIBLE_RE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
/* eslint-enable no-control-regex */

// One line of text, readable and without what must not be public.
export function cleanLine(line) {
  let text = line;
  if (text.length > MAX_RAW_LINE) {
    // Not in the middle of a word: half a secret is recognised by nothing.
    text = text.slice(0, MAX_RAW_LINE);
    text = `${text.slice(0, Math.max(text.lastIndexOf(' '), 0))}…`;
  }
  return redact(text.replace(ESCAPE_RE, '').replace(INVISIBLE_RE, '').replace(/[\t-\r]+/g, ' '));
}

// A line of the app must not be read as a workflow command (`::error::`, `##[error]`): the
// first counts only at the start of a line, which the caller's prefix takes, the second anywhere.
function inline(line) {
  const text = cleanLine(line).replaceAll('##[', '##_[').trim();
  return text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text;
}

const safe = (line) => `| ${inline(line)}`;

function section(title, lines, max, keep = 'last') {
  if (lines.length === 0) return [`${title}: none`];
  const shown = keep === 'last' ? lines.slice(-max) : lines.slice(0, max);
  const cut = shown.length < lines.length ? ` (${keep} ${shown.length} of ${lines.length})` : '';
  return [`${title}${cut}:`, ...shown.map(safe)];
}

const wrap = (words, perLine = 6) =>
  Array.from({ length: Math.ceil(words.length / perLine) }, (_, i) =>
    words.slice(i * perLine, (i + 1) * perLine).join(' ')
  );

// The hierarchy of the failed step. The directory also holds one for every optional step that
// did not pass (the "Open" confirmation, the sleep on a marker that never renders), and the
// step that failed the flow is the last one.
export function failedStepFile(names) {
  const step = (name) => Number(/^step-(\d+)-.*\.json$/.exec(name)?.[1] ?? -1);
  return names.filter((name) => step(name) >= 0).sort((a, b) => step(b) - step(a))[0];
}

// The event log is one element with a line per entry (EventLogPanel.tsx).
const EVENT_RE = /^\d\d:\d\d:\d\d\.\d{3} /;
const MARKER_RE = /^(evt-|pressed-|error-code:)/;

// iOS repeats a text in its parent's label, hence the sets.
export function readScreen(hierarchy) {
  const texts = new Set();
  const ids = new Set();
  const walk = (node) => {
    const { text, accessibilityText, 'resource-id': id } = node?.attributes ?? {};
    for (const value of [text, accessibilityText]) {
      for (const line of value?.split('\n') ?? []) if (line.trim()) texts.add(line.trim());
    }
    if (id) ids.add(id);
    for (const child of node?.children ?? []) walk(child);
  };
  walk(hierarchy);
  const all = [...texts];
  return {
    events: all.filter((text) => EVENT_RE.test(text)),
    markers: [...new Set([...all, ...ids].filter((text) => MARKER_RE.test(text)))],
    other: all.filter((text) => !EVENT_RE.test(text) && !MARKER_RE.test(text)),
  };
}

// iOS: the whole simulator's log, `… localhost <process>[pid]: (<library>) [<subsystem>:…] …`.
const IOS_APP_RE = /\s(?:RNVideoE2E|ReactTestApp)\[\d+\]/;
const IOS_KEEP_RE = /\[com\.(?:apple\.(?:coremedia|avfoundation)|facebook\.react)\b/;
// What CoreMedia writes many times a second whether a video plays well or not.
const IOS_DROP_RE = /<<<< (?:FAQ|FAQRP|FAQ TIMING SHIM|IQ-CA|LayerSync|VMC|VRP|VDMST|FigDeferredTransaction|CRABS) >>>>/;

// Android: logcat, `MM-DD HH:MM:SS.mmm L/Tag( pid): …`.
const ANDROID_RE = /^\d\d-\d\d [\d:.]+ ([VDIWEF])\/(.+?)\s*\(\s*(\d+)\): (.*)$/;
const ANDROID_KEEP_RE = /^(?:ReactNativeJS|AndroidRuntime|ExoPlayer|MediaCodec|Video|RNV|unknown:ReactNative)/i;
const ANDROID_DROP_TAG_RE = /soloader|PictureInPictureUtils|HybridObject|CCodec|Codec2|HWUI|BridgelessReact|ViewManager|ashmem|EGL_emulation/i;
// Present in every run of the debug build on the emulator, green ones included.
const ANDROID_DROP_RE =
  /^\s*at |packager|Packager|Deep imports from|SafeAreaView has been|Nitro Modules core runtime|keep callback message|Media Quality Service|async mode|query component interface/;

// One character over the limit tells cleanLine that the line was cut.
const splitLog = (deviceLog) =>
  deviceLog.split(/\r?\n/).map((line) => (line.length > MAX_RAW_LINE ? line.slice(0, MAX_RAW_LINE + 1) : line));

const parseLogcat = (lines) => lines.map((line) => ({ line, match: ANDROID_RE.exec(line) })).filter(({ match }) => match);

export function appLines(deviceLog) {
  const lines = splitLog(deviceLog);
  if (lines.some((line) => IOS_APP_RE.test(line))) {
    return lines.filter((line) => IOS_APP_RE.test(line) && IOS_KEEP_RE.test(line) && !IOS_DROP_RE.test(line));
  }
  const parsed = parseLogcat(lines);
  const pids = new Set(parsed.filter(({ match }) => match[2] === 'ReactNativeJS').map(({ match }) => match[3]));
  return parsed
    .filter(({ match: [, level, tag, pid, message] }) => {
      if (tag === 'AndroidRuntime' && 'EF'.includes(level)) return true;
      if (!pids.has(pid) || level === 'D' || ANDROID_DROP_TAG_RE.test(tag) || ANDROID_DROP_RE.test(message)) return false;
      return ANDROID_KEEP_RE.test(tag) || 'EF'.includes(level);
    })
    .map(({ line }) => line);
}

// A native crash: on Android the block that crash_dump writes as `F/DEBUG`, under its own pid,
// after the `Fatal signal` line of the app; registers and memory stay out of it. Maestro's
// log has it, as `logcat -d` reads the crash buffer too.
const APP_ID_RE = /com\.rnvtest\.host/;
// The kernel keeps the last 15 characters of a process's name.
const FATAL_SIGNAL_RE = /^Fatal signal \d+ .* \(om\.rnvtest\.host\)$/;
const CRASH_HEADER_RE = /^(?:ABI: |Process uptime: |pid: |signal \d+ |Cause: |Abort message: )/;
const FRAME_RE = /^\s*#\d+ pc /;

// The address of the code, the file without its directories, and the symbol.
function shortFrame(frame) {
  return frame.trim().replace(/ \(BuildId: [^)]*\)/, '').replace(/( pc \w+\s+)(\S*\/)/, '$1');
}

function crashBlock(lines) {
  const at = lines.findIndex((line) => line.startsWith('backtrace:'));
  const head = at < 0 ? lines : lines.slice(0, at);
  const after = at < 0 ? [] : lines.slice(at + 1);
  const end = after.findIndex((line) => line.trim() !== '' && !/^\s*NOTE: /.test(line) && !FRAME_RE.test(line));
  const frames = (end < 0 ? after : after.slice(0, end)).filter((line) => FRAME_RE.test(line));
  const rest = frames.length - MAX_FRAMES;
  // The rest of the fingerprint names the device.
  const version = head.map((line) => /^Build fingerprint: '[^:']*:([\w.]+)\//.exec(line)?.[1]).find(Boolean);
  return [
    ...(version ? [`Android ${version}`] : []),
    ...head.filter((line) => CRASH_HEADER_RE.test(line)).slice(0, MAX_CRASH_HEADER),
    ...(frames.length > 0 ? ['backtrace:', ...frames.slice(0, MAX_FRAMES).map(shortFrame)] : ['no backtrace']),
    ...(rest > 0 ? [`and ${rest} more frames`] : []),
  ];
}

function androidCrash(parsed) {
  const blocks = [];
  const open = new Map();
  for (const { match: [, level, tag, pid, message] } of parsed) {
    if (tag !== 'DEBUG' || level !== 'F') continue;
    if (message.startsWith('*** ***') || !open.has(pid)) {
      open.set(pid, []);
      blocks.push(open.get(pid));
    }
    open.get(pid).push(message);
  }
  const ours = blocks.filter((lines) => lines.some((line) => /^pid: .*>>> /.test(line) && APP_ID_RE.test(line.split('>>> ')[1])));
  if (ours.length > 0) return crashBlock(ours.at(-1));
  const fatal = parsed.find(({ match: [, , tag, , message] }) => tag === 'libc' && FATAL_SIGNAL_RE.test(message));
  return fatal ? [fatal.match[4], 'no backtrace in the log'] : [];
}

// iOS writes the backtrace to a crash report of the host, not to this log: only why the app
// went. Maestro's own stops are `runningboard(15)`, `frontboard(10) force-quit` or SIGKILL.
const IOS_EXIT_RE = /\[app<com\.rnvtest\.host\b[^\]]*\] Process exited: .*domain:signal\(\d+\) code:SIG(?!KILL|TERM)/;
const IOS_REASON_RE = /\*\*\* Terminating app due to uncaught exception|libc\+\+abi: terminating|\bFatal error: /;

export function crashLines(deviceLog) {
  const lines = splitLog(deviceLog);
  if (lines.some((line) => IOS_APP_RE.test(line))) {
    return lines.filter((line) => IOS_EXIT_RE.test(line) || (IOS_APP_RE.test(line) && IOS_REASON_RE.test(line)));
  }
  return androidCrash(parseLogcat(lines));
}

// Both the report and the fixture server's log carry local time without a zone, so they
// compare as text (`2026-11-30T12:00:05.123`).
export function requestsDuring(fixtureLog, { timestamp, seconds }) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(timestamp) || !(seconds >= 0)) return [];
  // Read as UTC on both sides only to add the duration.
  const start = Date.parse(`${timestamp}Z`);
  return fixtureLog.split(/\r?\n/).filter((line) => {
    const at = Date.parse(`${/^(\d{4}-\d\d-\d\dT[\d:.]+) /.exec(line)?.[1]}Z`);
    return at >= start && at <= start + (seconds + 1) * 1000;
  });
}

// The end of a file; its first line, cut in two, is left out.
export function readTail(path, max = MAX_FILE_BYTES) {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, max));
    const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    const text = buffer.toString('utf8', 0, read);
    return size > max ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    closeSync(fd);
  }
}

const readIfExists = (path) => (path && existsSync(path) ? readTail(path) : '');
const listIfExists = (path) => (existsSync(path) ? readdirSync(path) : []);

function flowLines(flow, time, debugDir, fixtureLog) {
  // The name becomes a path; Maestro's are file names.
  const dir = join(debugDir, flow.name);
  const known = /^[\w.-]+$/.test(flow.name) && !flow.name.startsWith('.') && existsSync(dir);
  const out = [];
  if (!known) {
    out.push('Maestro left no debug output for this flow.');
  } else {
    const hierarchyDir = join(dir, 'screen-hierarchy');
    const step = failedStepFile(listIfExists(hierarchyDir));
    let screen;
    try {
      screen = step && readScreen(JSON.parse(readTail(join(hierarchyDir, step))));
    } catch {
      // A file cut off mid-write, or larger than one read; the rest is still worth printing.
    }
    if (!screen) {
      out.push('Screen at the failed step: not recorded.');
    } else {
      out.push(`Screen at the failed step (${inline(step.replace(/\.json$/, ''))})`);
      out.push(...section('Markers', wrap(screen.markers), MAX_MARKER_LINES));
      out.push(...section('Event log of the app', screen.events, MAX_EVENTS));
      // No panel: say what covered it (a system dialog, the redbox, the home screen).
      if (screen.events.length === 0) out.push(...section('Texts on screen', screen.other, MAX_SCREEN_TEXTS, 'first'));
    }
  }
  if (fixtureLog !== null) out.push(...section('Fixture server during the flow', requestsDuring(fixtureLog, time), MAX_REQUESTS));
  if (known) {
    const logs = join(dir, 'logs');
    const deviceLog = listIfExists(logs).find((name) => /^device-(simulator|logcat)[\w.-]*$/.test(name));
    if (deviceLog) {
      const text = readTail(join(logs, deviceLog));
      out.push(...section(`App in ${deviceLog}`, appLines(text), MAX_DEVICE_LINES));
      const crash = crashLines(text);
      if (crash.length > 0) out.push(...section(`Crash of the app in ${deviceLog}`, crash, MAX_FRAMES + MAX_CRASH_HEADER + 3, 'first'));
    }
  }
  return out;
}

export function renderFailedFlowLog({ report, debugDir, fixtureLog }) {
  const failed = parseJUnit(report).cases.filter((c) => c.failed);
  const times = flowTimes(report);
  const out = [];
  for (const flow of failed.slice(0, MAX_FLOWS)) {
    // The runner decodes %0A in a command's text.
    out.push(`::group::${inline(`${flow.name}: ${flow.message || 'failed'}`).replaceAll('%', '%25')}`);
    try {
      out.push(...flowLines(flow, times.get(flow.name), debugDir, fixtureLog));
    } catch (err) {
      out.push(safe(`could not read the flow's output: ${err.message}`));
    }
    out.push('::endgroup::');
  }
  const rest = failed.slice(MAX_FLOWS).map((flow) => flow.name);
  if (rest.length > 0) out.push(safe(`${rest.length} more failed flows, see the artifact: ${rest.join(', ')}`));
  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

export function main({ argv, stdout, stderr }) {
  const [, , reportPath, debugDir, fixtureLogPath] = argv;
  if (!reportPath || !debugDir) {
    stderr.write('usage: failed-flow-log.mjs <report.xml> <maestro-debug-dir> [<fixture-server.log>]\n');
    return 1;
  }
  // No report: the leg died before its flows, and the job says so already.
  if (!existsSync(reportPath)) return 0;
  stdout.write(
    renderFailedFlowLog({
      report: readFileSync(reportPath, 'utf8'),
      debugDir,
      fixtureLog: fixtureLogPath ? readIfExists(fixtureLogPath) : null,
    })
  );
  return 0;
}

runIfMain(import.meta.url, main);
