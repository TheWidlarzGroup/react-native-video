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
// Names only, of what the segments said.
const said = [...new Set(screen.match(/(?:com\.example-[a-z]+|\b(?:sid|cid|bl|br|d|ot|sf|st|tb|cs|mtp|rtp|su|nor|pr|bs|dl))(?==)/g) ?? [])];
if (said.length > 0) console.log(`|   keys seen: ${said.join(' ')}`);
const lines = [
  ...(screen.match(/buffer (?:small|default|smallAfter|defaultAfter): \d+ segments/g) ?? []),
  ...(screen.match(/pin (?:set|replaced): (?:\d+|none)/g) ?? []),
  ...(screen.match(/limit (?:open|limited|lifted): 360p \d+, 180p \d+, 90p \d+ segments/g) ?? []),
  ...(screen.match(/cmcd (?:query|header|none): \d+ in the query and \d+ in headers of \d+ segments/g) ?? []),
  ...(screen.match(/evt-(?:limit|cmcd|buffer|pin)-[a-z-]+/g) ?? []),
];
for (const line of new Set(lines)) console.log(`|   ${line}`);
if (lines.length === 0) console.log('|   NOT READ: no line of the panel');
