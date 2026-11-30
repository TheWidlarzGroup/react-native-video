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
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runIfMain } from './is-main.mjs';
import { flowTimes, parseJUnit } from './junit-summary.mjs';

export const MAX_FLOWS = 5;
export const MAX_EVENTS = 50;
export const MAX_SCREEN_TEXTS = 15;
export const MAX_REQUESTS = 30;
export const MAX_DEVICE_LINES = 30;
export const MAX_MARKER_LINES = 12;
export const MAX_LINE = 240;

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/;

function redactUrl(url) {
  // Only a fixture's path says anything; any other address goes as a whole, and no query
  // string is kept (`?token=`).
  const [, host, path] = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#]*@)?([^/:?#]*)(?::\d+)?([^?#]*)/i.exec(url) ?? [];
  if (host !== undefined && LOOPBACK_HOST.test(host)) return `<fixture>${path}`;
  return '<url>';
}

export function redact(line) {
  return (
    line
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]},]+/gi, redactUrl)
      .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
      .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 <redacted>')
      .replace(
        /\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|signature))(["']?\s*[=:]\s*["']?)(?!<redacted>|(?:bearer|basic)\s)[^\s"',;&)}\]]+/gi,
        '$1$2<redacted>'
      )
      .replace(/\b(?:gh[pousr]_\w{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]*)/g, '<redacted>')
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
      .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])/gi, '<ip>')
      .replace(/(?<![\w:])[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?(?:%\w+)?(?![\w:])/gi, '<ip>')
      .replace(/\/(?:Users|home)\/[^/\s"']+/g, '~')
  );
}

// A line of the app must not be read as a workflow command (`::error::`, `##[error]`); the
// prefix takes care of the first, which counts only at the start of a line.
function safe(line) {
  const text = redact(line)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replaceAll('##[', '##_[')
    .trim();
  return `| ${text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text}`;
}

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

export function appLines(deviceLog) {
  const lines = deviceLog.split(/\r?\n/);
  if (lines.some((line) => IOS_APP_RE.test(line))) {
    return lines.filter((line) => IOS_APP_RE.test(line) && IOS_KEEP_RE.test(line) && !IOS_DROP_RE.test(line));
  }
  const parsed = lines.map((line) => ({ line, match: ANDROID_RE.exec(line) })).filter(({ match }) => match);
  const pids = new Set(parsed.filter(({ match }) => match[2] === 'ReactNativeJS').map(({ match }) => match[3]));
  return parsed
    .filter(({ match: [, level, tag, pid, message] }) => {
      if (tag === 'AndroidRuntime' && 'EF'.includes(level)) return true;
      if (!pids.has(pid) || level === 'D' || ANDROID_DROP_TAG_RE.test(tag) || ANDROID_DROP_RE.test(message)) return false;
      return ANDROID_KEEP_RE.test(tag) || 'EF'.includes(level);
    })
    .map(({ line }) => line);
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

const readIfExists = (path) => (path && existsSync(path) ? readFileSync(path, 'utf8') : '');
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
      screen = step && readScreen(JSON.parse(readFileSync(join(hierarchyDir, step), 'utf8')));
    } catch {
      // A file cut off mid-write; the rest is still worth printing.
    }
    if (!screen) {
      out.push('Screen at the failed step: not recorded.');
    } else {
      out.push(`Screen at the failed step (${step.replace(/\.json$/, '')})`);
      out.push(...section('Markers', wrap(screen.markers), MAX_MARKER_LINES));
      out.push(...section('Event log of the app', screen.events, MAX_EVENTS));
      // No panel: say what covered it (a system dialog, the redbox, the home screen).
      if (screen.events.length === 0) out.push(...section('Texts on screen', screen.other, MAX_SCREEN_TEXTS, 'first'));
    }
  }
  if (fixtureLog !== null) out.push(...section('Fixture server during the flow', requestsDuring(fixtureLog, time), MAX_REQUESTS));
  if (known) {
    const logs = join(dir, 'logs');
    const deviceLog = listIfExists(logs).find((name) => /^device-(simulator|logcat)\b/.test(name));
    if (deviceLog) out.push(...section(`App in ${deviceLog}`, appLines(readFileSync(join(logs, deviceLog), 'utf8')), MAX_DEVICE_LINES));
  }
  return out;
}

export function renderFailedFlowLog({ report, debugDir, fixtureLog }) {
  const failed = parseJUnit(report).cases.filter((c) => c.failed);
  const times = flowTimes(report);
  const out = [];
  for (const flow of failed.slice(0, MAX_FLOWS)) {
    out.push(`::group::${safe(`${flow.name}: ${flow.message || 'failed'}`).slice(2)}`);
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
