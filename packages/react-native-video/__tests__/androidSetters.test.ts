import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// On Android a write from JS goes to a copy of the player's state first and to the player later, on the
// main thread (PlayerStateCache). These tests read the Kotlin source: a value that the player would
// ignore must not reach the copy either, or the getter returns it until the main thread is free.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

// The text of a property or function, up to the next declaration of the class.
const member = (start: string) => {
  const from = PLAYER.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  const end = PLAYER.slice(from + start.length).search(
    /\n {2}(?:override|private|internal|var|val|fun|@|\/\/|\/\*\*)/
  );
  return PLAYER.slice(from, end < 0 ? undefined : from + start.length + end);
};

for (const [name, check] of [
  ['currentTime: Double', 'if (value.isNaN()) return'],
  ['volume: Double', 'volumeFor(value) ?: return'],
  ['rate: Double', 'playbackSpeedFor(value) ?: return'],
] as const) {
  test(`${name} checks the value before it writes anything`, () => {
    const setter = member(`override var ${name}`).split('set(value)')[1]!;
    const at = setter.indexOf(check);
    expect(at).toBeGreaterThan(-1);
    for (const write of ['writeOnMain(', 'userVolume =', 'pause()']) {
      const written = setter.indexOf(write);
      if (written >= 0) expect(written).toBeGreaterThan(at);
    }
    // The raw value goes nowhere but into the check.
    expect(setter).not.toMatch(/value\.toFloat\(\)|value \* 1000|= value\b/);
  });
}

// The duration JS reads is the copy's. Right after replaceSourceAsync() it is still the old source's, so
// a seek clamped to it on the JS thread would stop at the end of the old clip.
test('a seek is clamped on the main thread, to the source the player has then', () => {
  for (const seek of ['fun seekTo(', 'fun seekBy(']) {
    expect(member(`override ${seek}`)).not.toContain('coerceIn');
  }
  const setter = member('override var currentTime: Double');
  expect(setter).toContain(
    'requestPosition(seekPositionMsFor(value, durationSeconds))'
  );
  // On the main thread: clamped to the content's duration (the player's own while no ad plays),
  // or waiting for it before onLoad.
  expect(setter).toContain('seekToSeconds(value)');
  const seekToSeconds = member('private fun seekToSeconds(');
  expect(seekToSeconds).toContain('val durationMs = player.contentDuration');
  expect(seekToSeconds).toContain(
    'seekPositionMsFor(seconds, durationMs / 1000.0)'
  );
});

test('a seek on a source that is ready without a duration runs unclamped instead of waiting', () => {
  // A progressive live stream or a file without a length never gets a duration: a seek that
  // waited for one would be lost.
  const seekToSeconds = member('private fun seekToSeconds(');
  expect(seekToSeconds).toContain('player.playbackState == Player.STATE_READY');
  expect(seekToSeconds).toContain('player.seekTo((target * 1000).toLong())');
  const runPendingSeek = member('private fun runPendingSeek(');
  expect(runPendingSeek).toContain(
    'player.contentDuration == C.TIME_UNSET && player.playbackState != Player.STATE_READY'
  );
});
