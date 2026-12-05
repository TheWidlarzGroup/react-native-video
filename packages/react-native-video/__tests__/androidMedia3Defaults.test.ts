import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Media3 1.9 ends a player it thinks is stuck with an error, which 1.4.1 never did, and drops its
// wake lock when one of those checks is off and no wake mode is set. These tests read the Kotlin
// sources: neither shows in a short run.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

const defaults = () => {
  const from = PLAYER.indexOf('fun ExoPlayer.Builder.withLibraryDefaults()');
  if (from < 0) throw new Error('withLibraryDefaults not found');
  return PLAYER.slice(from, PLAYER.indexOf('\n\n', from));
};

test('all four stuck checks of Media3 1.9 are off', () => {
  for (const check of [
    'setStuckBufferingDetectionTimeoutMs',
    'setStuckPlayingDetectionTimeoutMs',
    'setStuckPlayingNotEndingTimeoutMs',
    'setStuckSuppressedDetectionTimeoutMs',
  ]) {
    expect(defaults()).toContain(`${check}(Int.MAX_VALUE)`);
  }
});

test('the wake mode is set, so turning the checks off keeps the wake lock', () => {
  expect(defaults()).toContain('setWakeMode(C.WAKE_MODE_LOCAL)');
});

test('every ExoPlayer, the placeholder too, gets the same settings', () => {
  const builders = PLAYER.match(/ExoPlayer\.Builder\(context\)/g) ?? [];
  const withDefaults =
    PLAYER.match(
      /ExoPlayer\.Builder\(context\)[\s\S]*?\.withLibraryDefaults\(\)[\s\S]*?\.build\(\)/g
    ) ?? [];
  expect(builders.length).toBe(2);
  expect(withDefaults.length).toBe(builders.length);
});
