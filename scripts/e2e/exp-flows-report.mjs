// Experiment (not for master), see exp-flows.sh.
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
const screen = text('hierarchy');
const lines = [
  ...(screen.match(/limit (?:open|limited|lifted): 360p \d+, 180p \d+, 90p \d+ segments/g) ?? []),
  ...(screen.match(/cmcd (?:query|header|none): \d+ in the query and \d+ in headers of \d+ segments/g) ?? []),
  ...(screen.match(/evt-(?:limit|cmcd)-[a-z-]+/g) ?? []),
];
for (const line of new Set(lines)) console.log(`|   ${line}`);
if (lines.length === 0) console.log('|   NOT READ: no line of the panel');
