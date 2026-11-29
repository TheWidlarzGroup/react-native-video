// Joins the JUnit reports of several Maestro processes into one. All of them have to be
// there: a merged report without one process would look like a smaller, greener run, and
// a missing report is what junit-summary.mjs and record-result.mjs already score as failed.
//
// Usage: merge-junit.mjs <out.xml> <report.xml>...
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { runIfMain } from './is-main.mjs';

export function mergeJUnit(reports) {
  const suites = reports.map((xml) => {
    const found = xml.match(/<testsuite\b[^>]*(?:\/>|>[\s\S]*?<\/testsuite>)/g);
    if (!found) throw new Error('no <testsuite> in a report');
    return found.join('\n');
  });
  return `<?xml version='1.0' encoding='UTF-8'?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>\n`;
}

export function main({ argv, stderr }) {
  const [out, ...inputs] = argv.slice(2);
  if (!out || inputs.length === 0) {
    stderr.write('usage: merge-junit.mjs <out.xml> <report.xml>...\n');
    return 2;
  }
  const missing = inputs.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    stderr.write(`missing report: ${missing.join(', ')}\n`);
    return 1;
  }
  try {
    writeFileSync(out, mergeJUnit(inputs.map((file) => readFileSync(file, 'utf8'))));
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 1;
  }
  return 0;
}

runIfMain(import.meta.url, main);
