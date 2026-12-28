import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// iOS onAudioTrackChange is deduplicated by a signature that includes the channel count of
// the selected track. AVFoundation gives that count only while exactly one audio track is
// loaded, so during a switch to another rendition it disappeared for a few dozen ms and the
// same selection went out two or three times (es -> auto in smoke-audio-tracks: 2, then
// nothing, then 2). AudioTrackEventDedupe keeps the last count of the selected track.

const HELPER = join(__dirname, '../ios/core/Utils/AudioTrackEventDedupe.swift');
const SWIFT_TEST = join(__dirname, 'swift/audioTrackEventDedupe/main.swift');
const PLAYER = readFileSync(
  join(__dirname, '../ios/hybrids/VideoPlayer/HybridVideoPlayer.swift'),
  'utf8'
);

const body = (signature: string) => {
  const from = PLAYER.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  return PLAYER.slice(from, PLAYER.indexOf('\n  }\n', from));
};

test('emitAudioTrackChange fills a missing count before publishing and deduping', () => {
  const emit = body('private func emitAudioTrackChange(force: Bool = false) {');
  expect(emit).toContain('audioTrackEventDedupe.channels(');
  expect(emit).toContain('audioTrackEventDedupe.shouldEmit(');
  // The filled tracks are what the getter and the event see.
  expect(emit.indexOf('audioTrackEventDedupe.channels(')).toBeLessThan(
    emit.indexOf('publishAudioTracks(tracks')
  );
  expect(PLAYER).not.toContain('lastEmittedAudioTrackSignature');
});

test('a new source or release forgets the last signature and the counts', () => {
  expect(PLAYER.split('audioTrackEventDedupe.reset()').length - 1).toBe(2);
});

// The helper uses the Swift standard library only, so it compiles without the app. swiftc
// comes with Xcode and with the Swift toolchain of the GitHub Ubuntu images. It is built
// and run here, at load, so the compile time does not count against the test timeout.
const swiftc = spawnSync('swiftc', ['--version'], { encoding: 'utf8' });
const hasSwift = !swiftc.error && swiftc.status === 0;

const runSwiftTest = () => {
  const dir = mkdtempSync(join(tmpdir(), 'rnv-audio-dedupe-'));
  try {
    const bin = join(dir, 'dedupe-test');
    const build = spawnSync('swiftc', ['-o', bin, HELPER, SWIFT_TEST], {
      encoding: 'utf8',
    });
    if (build.status !== 0) return { build, lines: [] as string[] };
    const run = spawnSync(bin, { encoding: 'utf8' });
    return { build, run, lines: run.stdout.trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const swiftResult = hasSwift ? runSwiftTest() : undefined;

test.skipIf(!hasSwift)(
  'the dedupe sends one event for a switch with a missing count',
  () => {
    const { build, run, lines } = swiftResult!;
    expect(build.stderr).toBe('');
    expect(build.status).toBe(0);
    expect(run?.status).toBe(0);
    expect(lines.filter((l) => l.startsWith('FAIL'))).toEqual([]);
    expect(lines.at(-1)).toBe('all passed');
  }
);
