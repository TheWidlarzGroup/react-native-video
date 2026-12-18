import { describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appLines,
  cleanLine,
  crashLines,
  failedStepFile,
  main,
  MAX_DEVICE_LINES,
  MAX_CRASH_HEADER,
  MAX_EVENTS,
  MAX_FLOWS,
  MAX_FRAMES,
  MAX_LINE,
  MAX_RAW_LINE,
  readScreen,
  readTail,
  redact,
  renderFailedFlowLog,
  requestsDuring,
} from './failed-flow-log.mjs';
import { fakeIo, useTmpDirs } from './test-helpers.mjs';

const tmpDir = useTmpDirs();

const testcase = (name, failure) =>
  `<testcase id="${name}" name="${name}" classname="${name}" time="35.2" timestamp="2026-11-30T11:59:30" status="${failure ? 'ERROR' : 'SUCCESS'}">` +
  `${failure ? `<failure>${failure}</failure>` : ''}</testcase>`;
const report = (...cases) =>
  `<?xml version='1.0' encoding='UTF-8'?>\n<testsuites><testsuite name="Test Suite">${cases.join('\n')}</testsuite></testsuites>`;

// Shapes as Maestro 2.10 writes them: on iOS an element and its text repeat the label, on
// Android the markers' ids are the resource ids.
const node = (attributes, children = []) => ({ attributes, children });
const twice = (text) => node({ accessibilityText: text }, [node({ accessibilityText: text })]);
const IOS_SCREEN = node({}, [
  twice('scenario:mp4-info-while-loading'),
  twice('evt-onLoadStart'),
  twice('evt-onBuffer'),
  twice('11:00:03.123 initialStatus:idle\n11:00:03.200 onLoadStart\n11:00:03.900 info 640x360'),
]);

const IOS_LOG = [
  'Timestamp                       (process)[PID]    ',
  '2026-11-30 12:00:01.000000+0100  localhost SpringBoard[10]: (UIKitCore) [com.apple.coremedia:] another process',
  '2026-11-30 12:00:02.000000+0100  localhost ReactTestApp[73511]: (XCTAutomationSupport) [com.apple.dt.xctest:Default] Replying to query (error: (null))',
  '2026-11-30 12:00:03.000000+0100  localhost ReactTestApp[73511]: (MediaToolbox) [com.apple.coremedia:] <<<< FAQ >>>> subaq_enqueueAQBufferIntoAudioQueue',
  '2026-11-30 12:00:04.000000+0100  localhost ReactTestApp[73511]: (MediaToolbox) [com.apple.coremedia:player] <<<< FigFilePlayer >>>> item failed',
].join('\n');

const ANDROID_LOG = [
  '--------- beginning of main',
  '11-28 21:31:18.225 I/ReactNativeJS( 5558): Running "RNVideoE2E"',
  '11-28 21:31:18.300 D/MediaCodec( 5558): keep callback message for reclaim',
  '11-28 21:31:18.400 W/SoLoader( 5558): noise',
  '11-28 21:31:20.204 E/VideoPlaybackServiceConnection( 5558): Could not bind',
  '11-28 21:31:20.205 E/ActivityManager(  639): another process',
  '11-28 21:31:20.206 E/ExoPlayerImplInternal( 5558): Playback error',
  '11-28 21:31:20.207 E/ExoPlayerImplInternal( 5558):   at androidx.media3.Foo(Foo.java:1)',
  '11-28 21:31:21.000 E/AndroidRuntime( 6001): FATAL EXCEPTION: main',
].join('\n');

const REQUESTS = [
  '2026-11-30T11:59:20.000 GET /before.mp4 200 1ms',
  '2026-11-30T11:59:31.000 GET /short.mp4 bytes=0-1 206 2ms',
  '2026-11-30T12:00:05.500 GET /short.mp4 200 aborted 40ms',
  '2026-11-30T12:01:00.000 GET /after.mp4 200 1ms',
].join('\n');

function debugDir({ name = 'smoke-info-while-loading', screen = IOS_SCREEN, log = IOS_LOG, logName = 'device-simulator.log' } = {}) {
  const dir = tmpDir();
  mkdirSync(join(dir, name, 'screen-hierarchy'), { recursive: true });
  mkdirSync(join(dir, name, 'logs'));
  const steps = join(dir, name, 'screen-hierarchy');
  writeFileSync(join(steps, 'step-020-assertCondition-Open.json'), JSON.stringify(node({ text: '11:00:00.000 too early' })));
  writeFileSync(join(steps, 'step-023-assertCondition-evt-onLoad.json'), typeof screen === 'string' ? screen : JSON.stringify(screen));
  writeFileSync(join(dir, name, 'logs', logName), log);
  return dir;
}

const FAILED = report(
  testcase('smoke-seek'),
  testcase('smoke-info-while-loading', 'Assertion is false: id: evt-onLoad is visible')
);

describe('redact', () => {
  test.each([
    ['GET https://cdn.example.com/a/b.m3u8?token=abc failed', 'GET <url> failed'],
    ['open http://localhost:8090/hls/index.m3u8?token=abc', 'open <fixture>/hls/index.m3u8'],
    ['http://10.0.2.2:8090/short.mp4', '<fixture>/short.mp4'],
    ['https://user:pw@localhost.example.com/x', '<url>'],
    ['rnvtest://scenario/mp4', '<url>'],
    ['to 192.168.1.20:8090 and localhost/127.0.0.1:8081', 'to <ip>:8090 and localhost/<ip>:8081'],
    ['peer fe80::1c2b:3d4e%en0 and 2a00:1450:4001:81b:0:0:0:200e', 'peer <ip> and <ip>'],
    ['Authorization: Bearer abcdefgh12345', 'Authorization: Bearer <redacted>'],
    ['{"access_token":"abc","n":1}', '{"access_token":"<redacted>","n":1}'],
    ['apiKey=abc123&x', 'apiKey=<redacted>&x'],
    [`ghp_${'a'.repeat(30)}`, '<redacted>'],
    ['mail jane.doe@example.com', 'mail <email>'],
    ['/Users/jane/Library/x and /home/runner/work', '~/Library/x and ~/work'],
  ])('%s', (line, expected) => {
    expect(redact(line)).toBe(expected);
  });

  // What the first version let through.
  test.each([
    ['github_pat_11ABCDEFG0aBcDeFgHiJkL_mNoPqRsTuVwXyZ', '<redacted>'],
    ['cut JWT eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'cut JWT <redacted>'],
    ['Credential=AKIAIOSFODNN7EXAMPLE/20261201/eu', 'Credential=<redacted>'],
    ['Authorization: AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE, Signature=1', 'Authorization: <redacted>'],
    ['Authorization: Digest username="jane", response="66"', 'Authorization: Digest <redacted>'],
    ['Cookie: sid=aaa111; session=bbb222', 'Cookie: <redacted>'],
    ['{"password":"correct horse battery","n":1}', '{"password":"<redacted>","n":1}'],
    ['{ "X-Session" = "dead"; }', '{ "X-Session" = "<redacted>"; }'],
    ['tokenValue: abc pwd=hunter2 sig=0a1b', 'tokenValue: <redacted> pwd=<redacted> sig=<redacted>'],
    ['spcBase64: AAAAAQAAAAC3m9kq8Zk3Xv0s1ZbQwP2hTn5c', 'spcBase64: <redacted>'],
    ['blob AAAAAQAAAAC3m9kq8Zk3Xv0s1ZbQwP2hTn5cY7uL', 'blob <redacted>'],
    ['open https://cdn.example.com/a,b(1)/secretpath?x=1 failed', 'open <url> failed'],
    ['{"uri":"https:\\/\\/cdn.example.com\\/a"}', '{"uri":"<url>"}'],
    ['next=https%3A%2F%2Fcdn.example.com%2Fa', 'next=<url>'],
    ['open //cdn.example.com/a', 'open <url>'],
    ['data:text/vtt;base64,V0VCVlRUCg==', '<url>'],
    ['q=token%3Dabc u=jane.doe%40example.com', 'q=token%3D<redacted> u=<email>'],
    ['Janes-MacBook-Pro.local ip-10-1-2-3.ec2.internal', '<host> <ip>.<host>'],
    ['-----BEGIN PRIVATE KEY----- MIIEvQIBADAN', '-----BEGIN PRIVATE KEY----- <redacted>'],
  ])('%s', (line, expected) => {
    expect(redact(line)).toBe(expected);
  });

  test.each([
    '23:45:10.724 onLoad duration=8 (#1)',
    '11-28 21:31:20.137 I/ExoPlayerImpl( 5558): Init e2cacac [AndroidXMedia3/1.4.1]',
    '[0x10df59080:0x10df61080:0x116e35630] RP/RZ.0',
    'FATAL in androidx::media3::Foo',
    'bossScheduleAdvanceForOverlappedPlaybackCallbackForTime: <0x10df41080|I/VKV.01> called',
    'avplayer_fpNotificationCallback_block_invoke_10: P/DT no token from boss',
    'com.facebook.react.internal.featureflags //hls/index.m3u8',
  ])('leaves %s alone', (line) => {
    expect(redact(line)).toBe(line);
  });
});

describe('cleanLine', () => {
  test('a secret split by what cannot be seen is still one', () => {
    expect(cleanLine('Bearer\u001b[0m abcdefgh12345')).toBe('Bearer <redacted>');
    expect(cleanLine('to\u0000ken=abc jane\u200b@example.com')).toBe('token=<redacted> <email>');
    expect(cleanLine('a\u009b31mb\u2028c\u202ed\te')).toBe('abcd e');
  });

  test('a long line is cut at a word before the patterns see it', () => {
    expect(cleanLine(`${'x'.repeat(MAX_RAW_LINE - 5)} jane.doe@example.com`)).toBe(`${'x'.repeat(MAX_RAW_LINE - 5)}…`);
    expect(cleanLine('a'.repeat(MAX_RAW_LINE + 1))).toBe('…');
    // Each took seconds at 50 000 characters, and the time grew with the square.
    const started = performance.now();
    for (const part of ['a.', 'a-', '1.', 'a:', 'a@a.', 'http://', '/Users/', 'x-a=']) cleanLine(part.repeat(500_000));
    appLines(`11-28 21:31:18.225 I/${' '.repeat(500_000)}x`);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('the failed step', () => {
  test('is the last one, by number', () => {
    expect(failedStepFile(['step-007-a.json', 'step-101-b.json', 'step-23-c.json', 'x.png'])).toBe('step-101-b.json');
    expect(failedStepFile([])).toBeUndefined();
  });

  test('gives each event and marker once, on iOS and on Android', () => {
    expect(readScreen(IOS_SCREEN)).toEqual({
      events: ['11:00:03.123 initialStatus:idle', '11:00:03.200 onLoadStart', '11:00:03.900 info 640x360'],
      markers: ['evt-onLoadStart', 'evt-onBuffer'],
      other: ['scenario:mp4-info-while-loading'],
    });
    const android = node({}, [
      node({ 'resource-id': 'evt-onLoad', 'text': 'evt-onLoad' }),
      node({ text: 'error-code:source/not-found' }),
      node({ text: '21:31:20.188 a\n21:31:20.201 b' }),
    ]);
    expect(readScreen(android)).toEqual({
      events: ['21:31:20.188 a', '21:31:20.201 b'],
      markers: ['evt-onLoad', 'error-code:source/not-found'],
      other: [],
    });
  });
});

describe('appLines', () => {
  test('keeps the app and the media stack on iOS', () => {
    expect(appLines(IOS_LOG)).toEqual([IOS_LOG.split('\n').at(-1)]);
  });

  test('keeps the app, its errors and crashes on Android', () => {
    expect(appLines(ANDROID_LOG).map((line) => /\/(\w+)\(/.exec(line)[1])).toEqual([
      'ReactNativeJS',
      'VideoPlaybackServiceConnection',
      'ExoPlayerImplInternal',
      'AndroidRuntime',
    ]);
  });
});

// The shape that debuggerd writes (tombstone_proto_to_text.cpp in AOSP), with made up values.
const debug = (pid, ...messages) => messages.map((message) => `12-01 10:00:01.100 F/DEBUG   (${String(pid).padStart(5)}): ${message}`);
const FATAL_LINE =
  '12-01 10:00:00.900 F/libc    ( 4321): Fatal signal 11 (SIGSEGV), code 2 (SEGV_ACCERR), fault addr 0x7e5c00000008 in tid 4350 (mqt_v_js), pid 4321 (om.rnvtest.host)';
const block = ({ process = 'com.rnvtest.host', frames = [] } = {}) => [
  '*** *** *** *** *** *** *** *** *** *** *** *** *** *** *** ***',
  "Build fingerprint: 'maker/jane_phone/emu64xa:16/BP22.250325.006/13344233:userdebug/dev-keys'",
  "Revision: '0'",
  "ABI: 'x86_64'",
  'Timestamp: 2026-12-01 10:00:00.950000000+0000',
  'Process uptime: 2s',
  `Cmdline: ${process}`,
  `pid: 4321, tid: 4350, name: mqt_v_js  >>> ${process} <<<`,
  'uid: 10150',
  'signal 11 (SIGSEGV), code 2 (SEGV_ACCERR), fault addr 0x00007e5c00000008',
  "Abort message: 'open https://cdn.example.com/a?token=abc from 10.1.2.3'",
  '    rax 0000000000000000  rbx 00007e5c00000000  rcx 0000000000000001  rdx 0000000000000002',
  `${frames.length} total frames`,
  'backtrace:',
  ...frames,
];
const FRAMES = [
  '      #00 pc 00000000000a2b3c  /data/app/~~aB3dEfGhIjKlMnOpQrStUv==/com.rnvtest.host-xYz==/lib/x86_64/libhermesvm.so (facebook::hermes::run(int, bool)+42) (BuildId: 0123456789abcdef0123456789abcdef01234567)',
  '      #01 pc 00000000000012f0  /data/app/~~aB3d==/com.rnvtest.host-xYz==/base.apk!libNitroModules.so (offset 0x4000) (margelo::nitro::call+16)',
  '      #02 pc 0000000000070000  /apex/com.android.runtime/lib64/bionic/libc.so (__pthread_start(void*)+64)',
  '      #03 pc 0000000000000100  <anonymous:7e5c11111000>',
];
const CRASH_LOG = [
  ANDROID_LOG,
  '12-01 10:00:00.500 I/ReactNativeJS( 4321): Running "RNVideoE2E"',
  FATAL_LINE,
  '12-01 10:00:01.000 I/crash_dump64( 4400): obtaining output fd from tombstoned, type: kDebuggerdTombstoneProto',
  ...debug(4400, ...block({ frames: FRAMES }), '', 'memory near rax:', '    0000000000000000 1111111111111111 2222222222222222'),
].join('\n');

describe('crashLines', () => {
  test('gives the header and the backtrace of a native crash', () => {
    expect(crashLines(CRASH_LOG)).toEqual([
      'Android 16',
      "ABI: 'x86_64'",
      'Process uptime: 2s',
      'pid: 4321, tid: 4350, name: mqt_v_js  >>> com.rnvtest.host <<<',
      'signal 11 (SIGSEGV), code 2 (SEGV_ACCERR), fault addr 0x00007e5c00000008',
      "Abort message: 'open https://cdn.example.com/a?token=abc from 10.1.2.3'",
      'backtrace:',
      '#00 pc 00000000000a2b3c  libhermesvm.so (facebook::hermes::run(int, bool)+42)',
      '#01 pc 00000000000012f0  base.apk!libNitroModules.so (offset 0x4000) (margelo::nitro::call+16)',
      '#02 pc 0000000000070000  libc.so (__pthread_start(void*)+64)',
      '#03 pc 0000000000000100  <anonymous:7e5c11111000>',
    ]);
  });

  test('is the last crash of the app, not one of another process, also with mixed lines', () => {
    const [mine, other] = [debug(4400, ...block({ frames: FRAMES })), debug(4500, ...block({ process: 'com.android.systemui', frames: FRAMES }))];
    const mixed = mine.flatMap((line, i) => [line, other[i]]);
    expect(crashLines([ANDROID_LOG, ...mixed].join('\n'))).toEqual(crashLines(CRASH_LOG));
    expect(crashLines(other.join('\n'))).toEqual([]);
    const second = debug(4600, ...block({ frames: FRAMES.slice(3) }));
    expect(crashLines([CRASH_LOG, ...second].join('\n')).slice(-2)).toEqual(['backtrace:', FRAMES[3].trim()]);
  });

  test('limits the frames and the header', () => {
    const frames = Array.from({ length: MAX_FRAMES + 40 }, (_, i) => `      #${String(i).padStart(2, '0')} pc 0000000000000100  /system/lib64/libart.so (f+${i})`);
    const lines = crashLines(debug(4400, ...block({ frames })).join('\n'));
    expect(lines.filter((line) => line.startsWith('#'))).toHaveLength(MAX_FRAMES);
    expect(lines.at(-1)).toBe('and 40 more frames');
    const causes = Array.from({ length: 50 }, () => 'Cause: null pointer dereference');
    expect(crashLines(debug(4400, ...block().slice(0, 8), ...causes).join('\n'))).toHaveLength(MAX_CRASH_HEADER + 2);
  });

  test('says when crash_dump left nothing', () => {
    expect(crashLines(FATAL_LINE)).toEqual([expect.stringContaining('Fatal signal 11 (SIGSEGV)'), 'no backtrace in the log']);
    expect(crashLines(FATAL_LINE.replace('(om.rnvtest.host)', '(ndroid.systemui)'))).toEqual([]);
    expect(crashLines(debug(4400, ...block().slice(0, -1)).join('\n')).at(-1)).toBe('no backtrace');
  });

  test('gives why the app went on iOS, and not when the test ended it', () => {
    const exited = (status) =>
      `2026-11-30 12:00:06.000000+0100  localhost SpringBoard[10]: (FrontBoard) [com.apple.FrontBoard:Process] [app<com.rnvtest.host>:73511] Process exited: <RBSProcessExitContext| specific, status:<RBSProcessExitStatus| ${status}>>.`;
    const reason = "2026-11-30 12:00:05.000000+0100  localhost ReactTestApp[73511]: (CoreFoundation) *** Terminating app due to uncaught exception 'NSRangeException', reason: 'x'";
    const ended = ['domain:runningboard(15) code:0', 'domain:frontboard(10) code:force-quit(0xfbfbfbfb)', 'domain:signal(2) code:SIGKILL(9)'].map(exited).join('\n');
    const crashed = exited('domain:signal(2) code:SIGSEGV(11)');
    expect(crashLines([IOS_LOG, ended].join('\n'))).toEqual([]);
    expect(crashLines([IOS_LOG, reason, crashed].join('\n'))).toEqual([reason, crashed]);
    expect(crashLines([IOS_LOG, crashed.replace('com.rnvtest.host', 'com.apple.Maps')].join('\n'))).toEqual([]);
  });

  test('has nothing to add to a log without a crash', () => {
    expect(crashLines(ANDROID_LOG)).toEqual([]);
    expect(crashLines(IOS_LOG)).toEqual([]);
    expect(crashLines('')).toEqual([]);
  });
});

test('requestsDuring keeps the requests of the flow', () => {
  const flow = { timestamp: '2026-11-30T11:59:30', seconds: 35.2 };
  expect(requestsDuring(REQUESTS, flow)).toEqual(REQUESTS.split('\n').slice(1, 3));
  expect(requestsDuring(REQUESTS, { timestamp: '', seconds: Number.NaN })).toEqual([]);
  expect(requestsDuring('', flow)).toEqual([]);
});

describe('renderFailedFlowLog', () => {
  const render = (options = {}) =>
    renderFailedFlowLog({ report: FAILED, debugDir: options.dir ?? debugDir(options), fixtureLog: REQUESTS, ...options });

  test('prints the failed flow and no other', () => {
    expect(render()).toBe(
      [
        '::group::smoke-info-while-loading: Assertion is false: id: evt-onLoad is visible',
        'Screen at the failed step (step-023-assertCondition-evt-onLoad)',
        'Markers:',
        '| evt-onLoadStart evt-onBuffer',
        'Event log of the app:',
        '| 11:00:03.123 initialStatus:idle',
        '| 11:00:03.200 onLoadStart',
        '| 11:00:03.900 info 640x360',
        'Fixture server during the flow:',
        '| 2026-11-30T11:59:31.000 GET /short.mp4 bytes=0-1 206 2ms',
        '| 2026-11-30T12:00:05.500 GET /short.mp4 200 aborted 40ms',
        'App in device-simulator.log:',
        `| ${IOS_LOG.split('\n').at(-1)}`,
        '::endgroup::',
        '',
      ].join('\n')
    );
  });

  test('prints nothing when every flow passed', () => {
    expect(render({ report: report(testcase('smoke-seek')) })).toBe('');
  });

  test('says what is on screen when there is no panel', () => {
    const out = render({ screen: node({}, [node({ text: "System UI isn't responding" }), node({ text: 'Wait' })]) });
    expect(out).toContain("Event log of the app: none\nTexts on screen:\n| System UI isn't responding\n| Wait\n");
  });

  test('limits flows, lines and line length', () => {
    const many = Array.from({ length: MAX_FLOWS + 2 }, (_, i) => testcase(`smoke-${i}`, 'failed'));
    const out = render({ report: report(...many) });
    expect(out.match(/::group::/g)).toHaveLength(MAX_FLOWS);
    expect(out).toContain(`| 2 more failed flows, see the artifact: smoke-${MAX_FLOWS}, smoke-${MAX_FLOWS + 1}\n`);

    const long = render({
      screen: node({ text: Array.from({ length: 200 }, (_, i) => `11:00:00.000 ${i} ${'x'.repeat(500)}`).join('\n') }),
      log: Array.from({ length: 200 }, (_, i) => `${IOS_LOG.split('\n').at(-1)} ${i}`).join('\n'),
    });
    expect(long).toContain(`Event log of the app (last ${MAX_EVENTS} of 200):`);
    expect(long).toContain(`App in device-simulator.log (last ${MAX_DEVICE_LINES} of 200):`);
    expect(Math.max(...long.split('\n').map((line) => line.length))).toBe(MAX_LINE + 2);
  });

  test('adds the native crash, redacted', () => {
    const out = render({ log: CRASH_LOG, logName: 'device-logcat.txt' });
    expect(out).toContain('Crash of the app in device-logcat.txt:\n| Android 16\n');
    expect(out).toContain("| Abort message: 'open <url> from <ip>'\n| backtrace:\n| #00 pc 00000000000a2b3c  libhermesvm.so (facebook::hermes::run(int, bool)+42)\n");
    for (const hidden of ['jane', '/data/app', 'BuildId', 'rax', 'cdn.example.com']) expect(out).not.toContain(hidden);
    expect(render({ log: ANDROID_LOG, logName: 'device-logcat.txt' })).not.toContain('Crash of the app');
  });

  test('a logged line is never a workflow command', () => {
    const out = render({ screen: node({ text: '11:00:00.000 ##[error]x\n::error::y\n11:00:00.001 \u001b[31mz' }) });
    expect(out).not.toContain('##[');
    expect(out.split('\n').filter((line) => line.startsWith('::'))).toHaveLength(2);
    expect(out).not.toContain('\u001b');
  });

  test('nor is the name of a file, a flow or a failure', () => {
    const dir = debugDir({ logName: 'device-logcat\n::error::log' });
    writeFileSync(join(dir, 'smoke-info-while-loading', 'screen-hierarchy', 'step-099-##[error]x\u001b[31m jane@example.com.json'), '{}');
    const out = render({ dir, report: report(testcase('smoke-info-while-loading', 'a%0A::error::b')) });
    expect(out).toContain('Screen at the failed step (step-099-##_[error]x <email>)');
    expect(out).toContain('::group::smoke-info-while-loading: a%250A::error::b\n');
    expect(out).not.toContain('##[');
    expect(out.split('\n').filter((line) => line.startsWith('::'))).toHaveLength(2);
  });

  test('reads the end of a file that has no limit of its own', () => {
    const path = join(tmpDir(), 'big.log');
    writeFileSync(path, `${'first line\n'.repeat(10)}last line\n`);
    expect(readTail(path, 25)).toBe('first line\nlast line\n');
    expect(readTail(path)).toStartWith('first line\nfirst line\n');
  });

  test('survives missing and broken files', () => {
    expect(render({ dir: tmpDir() })).toContain('Maestro left no debug output for this flow.');
    expect(render({ screen: '{"children": [' })).toContain('Screen at the failed step: not recorded.');
    const outside = render({ report: report(testcase('../smoke-info-while-loading', 'failed')) });
    expect(outside).toContain('Maestro left no debug output for this flow.');
  });
});

describe('main', () => {
  const run = (...args) => {
    const io = fakeIo();
    return { code: main({ argv: ['node', 'x', ...args], ...io.io }), out: io.stdout(), err: io.stderr() };
  };

  test('reads the files', () => {
    const dir = debugDir();
    writeFileSync(join(dir, 'report.xml'), FAILED);
    writeFileSync(join(dir, 'fixture.log'), REQUESTS);
    const { code, out } = run(join(dir, 'report.xml'), dir, join(dir, 'fixture.log'));
    expect(code).toBe(0);
    expect(out).toContain('GET /short.mp4 bytes=0-1 206 2ms');
    expect(run(join(dir, 'report.xml'), dir, join(dir, 'none.log')).out).toContain('Fixture server during the flow: none');
    expect(run(join(dir, 'report.xml'), dir).out).not.toContain('Fixture server');
  });

  test('stays quiet without a report and explains its usage', () => {
    expect(run('none.xml', 'none')).toEqual({ code: 0, out: '', err: '' });
    expect(run().code).toBe(1);
  });
});
