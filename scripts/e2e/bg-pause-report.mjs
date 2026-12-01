// Experiment (not for master), see bg-pause-loop.sh.
//   bg-pause-report.mjs run <dir> <nn>   one line for a run, and its details when it was red
//   bg-pause-report.mjs table <dir>      all runs and the histograms
// Prints only fields parsed here or lines through cleanLine(), as failed-flow-log.mjs does.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanLine, crashLines, readScreen } from './failed-flow-log.mjs';
import { runIfMain } from './is-main.mjs';

// Not a workflow command, whatever a device line says.
const safe = (line) => `| ${cleanLine(line).replaceAll('##[', '##_[')}`.trimEnd();

const ACTIVITY = /reacttestapp|rnvtest/i;
const text = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

// Milliseconds of the day: the panel has no date, and both clocks are the device's, in UTC.
export function clock(value) {
  const m = /(\d\d):(\d\d):(\d\d)[.:](\d{3})/.exec(value ?? '');
  return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4] : undefined;
}

export function parsePanel(hierarchy) {
  const start = hierarchy.indexOf('{');
  if (start < 0) return { events: [], markers: [] };
  try {
    return readScreen(JSON.parse(hierarchy.slice(start, hierarchy.lastIndexOf('}') + 1)));
  } catch {
    return { events: [], markers: [] };
  }
}

export function parseEvents(log) {
  return log.split('\n').flatMap((line) => {
    const m = /^\d\d-\d\d (\d\d:\d\d:\d\d\.\d{3})(?: [+-]\d{4})?\s+(\d+)\s+\d+ \w ((?:wm_on|am)_\w+)\s*: ?(.*)$/.exec(line);
    if (!m || !ACTIVITY.test(m[4])) return [];
    return [{ at: clock(m[1]), pid: +m[2], name: m[3], rest: m[4] }];
  });
}

// `MM-dd HH:mm:ss:SSS player piid:71 event:paused`; only players of the app's process count.
export function ownPlayers(log, pid) {
  const own = new Set();
  for (const line of log.split('\n')) {
    const m = /piid:(\d+).*?u\/pid:\d+\/(\d+)/.exec(line) ?? /piid:(\d+) uid\/pid:\d+\/(\d+)/.exec(line);
    if (m && +m[2] === pid) own.add(m[1]);
  }
  return own;
}

// Only players of the app's process (its pid, so another app's sound does not count).
export function parseAudio(log, pid) {
  const own = ownPlayers(log, pid);
  return log.split('\n').flatMap((line) => {
    const m = /(\d\d:\d\d:\d\d[:.]\d{3}).*?piid:(\d+).*?event:(\w+)/.exec(line);
    if (!m || !own.has(m[2])) return [];
    return [{ at: clock(m[1]), piid: m[2], event: m[3] }];
  });
}

// When the app's players could be heard, from the audio system alone. A player whose first
// known event ends it was playing before. Nothing is said without an event of the app's own
// player at or before the resume.
export function audible(events, from, to) {
  if (from === undefined || to === undefined || to <= from) return undefined;
  const known = events
    .filter((e) => /^(started|paused|stopped|released)$/.test(e.event))
    .map((e, order) => ({ ...e, order }))
    .sort((a, b) => a.at - b.at || a.order - b.order);
  if (!known.some((e) => e.at <= to)) return undefined;
  const playing = new Set();
  const seen = new Set();
  for (const e of known) {
    if (!seen.has(e.piid) && e.event !== 'started') playing.add(e.piid);
    seen.add(e.piid);
  }
  // Stretches with sound, then their part between the pause and the resume.
  const stretches = [];
  let since = playing.size > 0 ? -Infinity : undefined;
  for (const e of known) {
    if (e.event === 'started') playing.add(e.piid);
    else playing.delete(e.piid);
    if (playing.size > 0) since ??= e.at;
    else if (since !== undefined) {
      stretches.push([since, e.at]);
      since = undefined;
    }
  }
  if (since !== undefined) stretches.push([since, Infinity]);
  const inside = stretches.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);
  // The longest silence that overlaps the time away, from the real stop to the real start.
  const ends = [from - 60_000, ...stretches.flat().filter(Number.isFinite), to + 60_000];
  const quiet = ends
    .slice(1)
    .map((b, k) => [ends[k], b])
    .filter(([a, b]) => Math.min(b, to) > Math.max(a, from) && !stretches.some(([x, y]) => x <= a && y >= b))
    .sort((x, y) => y[1] - y[0] - (x[1] - x[0]))[0];
  return {
    played: inside.reduce((sum, [a, b]) => sum + b - a, 0),
    pieces: inside.length,
    // Only with both ends seen.
    silence: quiet && quiet[0] > from - 60_000 && quiet[1] < to + 60_000 ? quiet[1] - quiet[0] : undefined,
    stopAfterPause: quiet && quiet[0] > from - 60_000 ? quiet[0] - from : undefined,
    startAfterResume: quiet && quiet[1] < to + 60_000 ? quiet[1] - to : undefined,
    always: !quiet,
  };
}

const nearest = (items, at, window) =>
  at === undefined
    ? undefined
    : items
        .filter((x) => Math.abs(x.at - at) <= window)
        .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];

const num = (pattern, line) => {
  const m = pattern.exec(line ?? '');
  return m ? Number(m[1]) : undefined;
};

export function readRun(dir, n) {
  const at = (ext) => text(join(dir, `${n}.${ext}`));
  const rc = at('rc').trim();
  const log = at('maestro');
  // What did not pass; optional steps only warn.
  const failed = log.split('\n').filter((l) => /\bFAILED\b/.test(l)).map((l) => l.trim())[0] ?? '';
  const screen = parsePanel(at('hierarchy'));
  const line = (pattern) => screen.events.find((e) => pattern.test(e));
  const away = line(/ away \d/);
  const leave = line(/ app background /);
  // The app logs `app active` when it starts, too: the return is the one after the leave (the
  // panel lists the oldest entry first).
  const left = screen.events.indexOf(leave);
  const back = left < 0 ? undefined : screen.events.slice(left + 1).find((e) => / app active /.test(e));
  // Heard by JS after the leave: how long before `app active`.
  const heard = left < 0 || !back ? undefined : screen.events.slice(left + 1, screen.events.indexOf(back)).find((e) => / playbackState isPlaying=true/.test(e));
  const events = parseEvents(at('events'));
  const pid = Number(at('pid').trim().split(/\s+/)[0]) || undefined;
  const paused = nearest(events.filter((e) => e.name === 'wm_on_paused_called'), clock(leave), 5000);
  const resumed = nearest(events.filter((e) => e.name === 'wm_on_resume_called'), clock(back), 5000);
  const audio = parseAudio(at('audio'), pid);
  const from = clock(leave);
  const to = clock(back);
  return {
    n,
    rc,
    green: rc === '0',
    failed,
    pid,
    notPaused: Number(at('nopause').trim()) || 0,
    pids: [...new Set(events.filter((e) => e.name.startsWith('wm_on')).map((e) => e.pid))],
    away,
    awayS: num(/away ([\d.]+) s/, away),
    stopped: num(/stopped ([\d.]+) s/, away),
    moved: num(/moved (-?[\d.]+) s/, away),
    leftAt: num(/from ([\d.]+) s/, away),
    resumedBefore: num(/resumed ([\d.]+) s before/, away),
    passes: num(/loop passes (\d+)/, away),
    leave,
    back,
    pauseLag: from !== undefined && paused ? from - paused.at : undefined,
    resumeLag: to !== undefined && resumed ? to - resumed.at : undefined,
    playback: screen.events.filter((e) => / playbackState isPlaying=| app (background|active) | away /.test(e)),
    markers: screen.markers.filter((m) => m.startsWith('evt-bg')),
    system: events,
    heardBefore: to !== undefined && heard ? to - clock(heard) : undefined,
    own: [...ownPlayers(at('audio'), pid)],
    sound: audible(audio, paused?.at, resumed?.at),
    awaySystem: paused && resumed ? resumed.at - paused.at : undefined,
    audio: from === undefined ? audio : audio.filter((a) => a.at >= from - 3000 && a.at <= (to ?? from + 15000) + 1000),
    crash: crashLines(at('crash')),
    hasPanel: screen.events.length > 0,
    // Nothing at all to read means that the reading is wrong, not the app.
    unread: ['events', 'audio', 'hierarchy'].filter((ext) => !at(ext).trim()),
  };
}

const s = (v, digits = 2) => (v === undefined || Number.isNaN(v) ? '-' : v.toFixed(digits));
const hms = (ms) => {
  const t = ms % 86_400_000;
  const p = (x, w = 2) => String(x).padStart(w, '0');
  return `${p(Math.floor(t / 3_600_000))}:${p(Math.floor(t / 60_000) % 60)}:${p(Math.floor(t / 1000) % 60)}.${p(t % 1000, 3)}`;
};

// What the numbers say (notes of the experiment): 1 late JS, 2 loop pass, 3 not paused, 4 process.
export function verdict(r) {
  if (r.green) return 'green';
  if (r.crash.length > 0) return 'RED crash';
  if (r.rc === '124' || r.rc === '137') return 'TIMEOUT';
  if (!r.hasPanel) return 'RED no panel';
  if (!r.away) return r.back ? 'RED no away line' : 'RED app not active';
  if (r.stopped !== undefined && r.awayS && r.stopped < r.awayS * 0.75) return 'RED not stopped';
  if (r.moved !== undefined && r.moved < -2) return 'RED loop pass';
  // BG_HELD_MAX_SECONDS of test-app/src/e2e/eventLog.ts.
  if (r.moved !== undefined && r.moved > (r.resumedBefore ?? 0) + 0.75) return 'RED moved';
  return 'RED other';
}

// The independent line: nothing in it comes from JS.
export function audioLine(r) {
  if (r.pid === undefined) return 'audio independently: the pid is not known, nothing counted';
  if (r.own.length === 0) return `audio independently: no player of pid ${r.pid} in dumpsys audio, nothing counted`;
  const who = `audio independently: pid ${r.pid} piid ${r.own.join(',')}`;
  if (!r.sound) return `${who}: no event of it up to the resume, or no pause and resume of the activity, nothing counted`;
  const { played, pieces, silence, stopAfterPause, startAfterResume, always } = r.sound;
  return (
    `${who}: the activity was away ${s(r.awaySystem / 1000)} s, ` +
    (always
      ? 'no silence at all'
      : `silence ${silence === undefined ? 'not seen whole' : `${s(silence / 1000)} s`}, from ${stopAfterPause ?? '-'} ms after the pause, start ${startAfterResume === undefined ? '-' : `${s(startAfterResume / 1000)} s`} after the return`) +
    `, heard while away ${s(played / 1000)} s in ${pieces} piece(s)`
  );
}

export function runLines(r) {
  const out = [
    `run ${r.n} ${verdict(r)} rc=${r.rc} pid=${r.pid ?? 'none'}${r.pids.length > 1 ? ` (pids seen ${r.pids.join(',')})` : ''}` +
      ` | left at ${s(r.leftAt)} away ${s(r.awayS, 1)} stopped ${s(r.stopped, 1)} moved ${s(r.moved)} resumed ${s(r.resumedBefore)} before, passes ${r.passes ?? '-'}` +
      ` | JS after pause ${r.pauseLag ?? '-'} ms, after resume ${r.resumeLag ?? '-'} ms, heard playing ${r.heardBefore ?? '-'} ms before${r.unread.length > 0 ? ` | NOT READ: ${r.unread.join(' ')}` : ''}`,
  ];
  out.push(audioLine(r));
  // Which library ran: the control leg's must say it did not pause, the others' never.
  out.push(`library without the pause: ${r.notPaused > 0 ? `yes (${r.notPaused})` : 'no'}`);
  // Green runs too: what the panel showed cannot be read again afterwards.
  {
    if (!r.green) out.push(`failed: ${r.failed}`);
    out.push(...r.playback);
    out.push(...r.system.slice(-8).map((e) => `system ${hms(e.at)} ${e.name} pid ${e.pid}`));
    out.push(...r.audio.slice(-10).map((a) => `audio ${hms(a.at)} piid ${a.piid} ${a.event}`));
    out.push(...r.crash);
  }
  return out;
}

export function histogram(name, values, edges) {
  const known = values.filter((v) => v !== undefined && !Number.isNaN(v));
  const label = (i) => (i === 0 ? `< ${edges[0]}` : i === edges.length ? `>= ${edges[i - 1]}` : `${edges[i - 1]}..${edges[i]}`);
  const bins = Array(edges.length + 1).fill(0);
  for (const v of known) bins[edges.filter((e) => v >= e).length] += 1;
  return [`${name} (${known.length} of ${values.length} runs):`, ...bins.map((b, i) => `  ${label(i).padEnd(14)} ${String(b).padStart(3)} ${'#'.repeat(b)}`)];
}

export function table(dir) {
  const runs = readdirSync(dir).filter((f) => f.endsWith('.rc')).sort().map((f) => readRun(dir, f.slice(0, -3)));
  const kinds = {};
  for (const r of runs) kinds[verdict(r)] = (kinds[verdict(r)] ?? 0) + 1;
  return [
    ...(process.env.BG_NO_PAUSE === 'true' ? ['CONTROL: the library does not pause in the background here, so every run should be red'] : []),
    `smoke-background-pause: ${runs.filter((r) => !r.green).length} red of ${runs.length}`,
    ...Object.entries(kinds).map(([k, v]) => `  ${k}: ${v}`),
    `  (of the green ones, with a loop pass after the return, red before a022a7a78: ${runs.filter((r) => r.green && r.passes > 0).length})`,
    'run verdict            left   away  stop   moved  resumed  js-pause  js-resume  heard silence   start     pid',
    ...runs.map((r) =>
      [
        r.n.padEnd(3), verdict(r).padEnd(18), s(r.leftAt).padStart(5), s(r.awayS, 1).padStart(6), s(r.stopped, 1).padStart(5), s(r.moved).padStart(7),
        s(r.resumedBefore).padStart(8), String(r.pauseLag ?? '-').padStart(9), String(r.resumeLag ?? '-').padStart(10), s(r.sound && r.sound.played / 1000).padStart(6), s(r.sound?.silence === undefined ? undefined : r.sound.silence / 1000).padStart(7), s(r.sound?.startAfterResume === undefined ? undefined : r.sound.startAfterResume / 1000).padStart(7), String(r.pid ?? '-').padStart(6),
      ].join(' ')
    ),
    ...histogram('left at, s of the clip', runs.map((r) => r.leftAt), [1, 2, 3, 4, 5, 6, 7, 7.5]),
    ...histogram('stopped, share of the time away', runs.map((r) => (r.awayS ? r.stopped / r.awayS : undefined)), [0.25, 0.5, 0.75, 0.9]),
    ...histogram('moved, s, without what JS heard it play', runs.map((r) => (r.moved === undefined ? undefined : r.moved - (r.resumedBefore ?? 0))), [-0.5, 0, 0.25, 0.5, 1, 1.5]),
    ...histogram('moved, s', runs.map((r) => r.moved), [-7, -2, 0, 0.1, 0.25, 0.5, 1, 1.5]),
    ...histogram('resumed before JS read it, s', runs.map((r) => r.resumedBefore), [0.05, 0.1, 0.2, 0.3, 0.5, 1]),
    `library without the pause in ${runs.filter((r) => r.notPaused > 0).length} of ${runs.length} runs`,
    `audio of the app's own player read in ${runs.filter((r) => r.sound).length} of ${runs.length} runs`,
    ...histogram('sound heard while the activity was away, s', runs.map((r) => r.sound && r.sound.played / 1000), [0.01, 0.1, 0.3, 0.5, 1, 2, 5]),
    ...histogram('silence, share of the time the activity was away', runs.map((r) => (r.sound?.silence === undefined ? undefined : r.sound.silence / r.awaySystem)), [0.5, 0.75, 0.9, 0.95, 1]),
    ...histogram('sound after wm_on_resume_called, s', runs.map((r) => (r.sound?.startAfterResume === undefined ? undefined : r.sound.startAfterResume / 1000)), [-1, -0.2, 0, 0.2, 0.5, 1]),
    ...histogram('JS "app active" after wm_on_resume_called, ms', runs.map((r) => r.resumeLag), [0, 100, 200, 400, 600, 1000, 1500, 2000]),
    ...histogram('JS "app background" after wm_on_paused_called, ms', runs.map((r) => r.pauseLag), [0, 50, 100, 200, 400, 600, 1000]),
  ];
}

export function main({ argv, stdout, stderr }) {
  const [mode, dir, n] = argv.slice(2);
  const lines = mode === 'run' ? runLines(readRun(dir, n)) : mode === 'table' ? table(dir) : undefined;
  if (!lines) {
    stderr.write('usage: bg-pause-report.mjs run <dir> <nn> | table <dir>\n');
    return 2;
  }
  stdout.write(`${lines.map(safe).join('\n')}\n`);
  return 0;
}

runIfMain(import.meta.url, main);
