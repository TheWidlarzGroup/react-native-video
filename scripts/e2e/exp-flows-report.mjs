// Experiment (not for master), see exp-flows.sh. Prints only what it parsed: numbers, the frame
// names and values of the fixture, track types and our own markers (the job log is public).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , dir, flow, run, rc] = process.argv;
const text = (ext) => {
  try {
    return readFileSync(join(dir, `${flow}-${run}.${ext}`), 'utf8');
  } catch {
    return '';
  }
};
const failed = /id: (evt-[\w-]+) is visible\.\.\. FAILED/.exec(text('maestro'));
console.log(`| ${flow} run ${run} ${rc === '0' ? 'green' : 'RED'} rc=${Number(rc)}${failed ? ` at ${failed[1]}` : ''}`);
let first;
let lines = 0;
for (const line of text('logcat').split('\n')) {
  const at = /^\d\d-\d\d (\d\d):(\d\d):(\d\d\.\d+)/.exec(line);
  const said = /RNVMETA ((?:js|native) [\w .,:=/[\]-]*)/.exec(line);
  if (!at || !said) continue;
  const seconds = at[1] * 3600 + at[2] * 60 + Number(at[3]);
  first ??= seconds;
  lines += 1;
  if (lines <= 120) console.log(`|   +${(seconds - first).toFixed(2)} ${said[1].trim().slice(0, 160)}`);
}
if (lines === 0) console.log('|   NOT READ: no RNVMETA line in logcat');
for (const marker of new Set(text('hierarchy').match(/evt-(?:metadata|onLoad|onError|playing|onEnded)[a-z-]*/g) ?? [])) console.log(`|   ${marker}`);
