// ios-run-flows.sh drives Maestro, curl and the fixture server; all three are replaced by
// scripts on PATH that record how they were called, so no simulator is needed.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTmpDirs } from './test-helpers.mjs';
import { mergeJUnit } from './merge-junit.mjs';
import { parseJUnit } from './junit-summary.mjs';

const tmpDir = useTmpDirs();
const REAL_NODE = spawnSync('bash', ['-c', 'command -v node'], { encoding: 'utf8' }).stdout.trim();

// One line per call in calls.log; a report lists the flows the call was given. FAIL_UDID's
// suite fails, NO_REPORT_UDID dies without a report.
const FAKE_MAESTRO = `#!/usr/bin/env bash
echo "$*" >> "$STATE/calls.log"
udid=$2; out=""; prev=""
for a in "$@"; do [ "$prev" = --output ] && out=$a; prev=$a; dir=$a; done
case "$dir" in *warmup*) exit "\${WARMUP_RC:-0}" ;; esac
[ "$udid" = "\${NO_REPORT_UDID:-}" ] && exit "\${NO_REPORT_RC:-1}"
{ echo "<testsuites><testsuite name=\\"$udid\\">"
  for f in "$dir"*.yaml; do echo "<testcase name=\\"$(basename "$f" .yaml)\\"/>"; done
  echo "</testsuite></testsuites>"; } > "$out"
[ "$udid" = "\${FAIL_UDID:-}" ] && exit 1
exit 0
`;
const FAKE_NODE = `#!/usr/bin/env bash
case "$1" in *serve.mjs) echo "serve $3" >> "$STATE/calls.log"; exec sleep 30 ;; esac
exec "${REAL_NODE}" "$@"
`;

function run(udids, env = {}, flows = ['a', 'b', 'c', 'd', 'e']) {
  const dir = tmpDir();
  const bin = join(dir, 'bin');
  for (const d of ['bin', 'e2e/flows', 'e2e/warmup', 'scripts/e2e']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of flows) writeFileSync(join(dir, `e2e/flows/${f}.yaml`), 'x');
  for (const f of ['ios-run-flows.sh', 'merge-junit.mjs', 'is-main.mjs'])
    cpSync(join(import.meta.dir, f), join(dir, 'scripts/e2e', f));
  for (const [name, body] of [
    ['maestro', FAKE_MAESTRO],
    ['node', FAKE_NODE],
    ['curl', '#!/usr/bin/env bash\nexit 0\n'],
  ]) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  const r = spawnSync('bash', ['scripts/e2e/ios-run-flows.sh'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STATE: dir, SIM_UDIDS: udids, APP_ID: 'x', TAGS: '--exclude-tags=flaky', ...env },
  });
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const report = read('e2e-report.xml');
  return {
    status: r.status,
    stderr: r.stderr,
    calls: (read('calls.log') ?? '').trim().split('\n'),
    cases: report && parseJUnit(report).cases.map((c) => c.name).sort(),
    leftovers: readdirSync(join(dir, 'e2e')).filter((d) => d.startsWith('flows-')),
  };
}

describe('one simulator', () => {
  test('runs e2e/flows/ itself, on the port the action started', () => {
    const r = run('U1');
    expect(r.status).toBe(0);
    expect(r.calls.some((c) => c.startsWith('serve'))).toBe(false);
    expect(r.calls.at(-1)).toMatch(/--udid U1 test .*SIM_UDID=U1 .*FIXTURE_PORT=8090 --exclude-tags=flaky .*e2e\/flows\/$/);
    expect(r.cases).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  test('a failed suite fails, a failed warm-up does not', () => {
    expect(run('U1', { FAIL_UDID: 'U1' }).status).not.toBe(0);
    expect(run('U1', { WARMUP_RC: '1' }).status).toBe(0);
  });
});

describe('two simulators', () => {
  test('each has its own device, port and half; the report has every flow once', () => {
    const r = run('U1 U2');
    expect(r.status).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('serve'))).toEqual(['serve 8091']);
    const suites = r.calls.filter((c) => c.includes('--format junit')).sort();
    expect(suites).toHaveLength(2);
    expect(suites[0]).toMatch(/--udid U1 .*SIM_UDID=U1 .*FIXTURE_PORT=8090 .*flows-shard-1\/$/);
    expect(suites[1]).toMatch(/--udid U2 .*SIM_UDID=U2 .*FIXTURE_PORT=8091 .*flows-shard-2\/$/);
    expect(r.cases).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(r.leftovers).toEqual([]);
  });
  test.each(['U1', 'U2'])('fails when %s fails, and still reports every flow', (FAIL_UDID) => {
    const r = run('U1 U2', { FAIL_UDID });
    expect(r.status).toBe(1);
    expect(r.cases).toHaveLength(5);
  });
  test.each(['U1', 'U2'])('%s dying without a report leaves no report', (NO_REPORT_UDID) => {
    const r = run('U1 U2', { NO_REPORT_UDID });
    expect(r.status).toBe(1);
    expect(r.cases).toBe(null);
    expect(r.stderr).toContain('missing report');
  });
  test('a process that exits 0 without a report fails too', () => {
    const r = run('U1 U2', { NO_REPORT_UDID: 'U2', NO_REPORT_RC: '0' });
    expect(r.status).toBe(1);
    expect(r.cases).toBe(null);
  });
});

describe('mergeJUnit', () => {
  test('keeps failures', () => {
    const xml = mergeJUnit([
      '<testsuites><testsuite name="1"><testcase name="a"/></testsuite></testsuites>',
      '<testsuites><testsuite name="2"><testcase name="b"><failure>no</failure></testcase></testsuite></testsuites>',
    ]);
    const { total, failures } = parseJUnit(xml);
    expect([total, failures]).toEqual([2, 1]);
  });
  test('refuses a report without a suite', () => expect(() => mergeJUnit(['<testsuites/>'])).toThrow());
});
