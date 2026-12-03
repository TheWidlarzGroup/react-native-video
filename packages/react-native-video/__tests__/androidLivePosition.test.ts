import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// In a sliding live window a paused position falls behind the window's start, and ExoPlayer
// reports it negative. Clamped to 0, it made the offset from the live edge stop growing while
// paused (smoke-live-position). This test reads the Kotlin source.
const CACHE = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/PlayerStateCache.kt'
  ),
  'utf8'
);

const getter = (name: string) => {
  const from = CACHE.indexOf(`val ${name}:`);
  expect(from).toBeGreaterThan(-1);
  return CACHE.slice(from, CACHE.indexOf('\n\n', from));
};

test('the live getters use the position without clamping it', () => {
  for (const name of [
    'currentOffsetFromLiveSeconds',
    'currentLiveTimestampMs',
  ]) {
    const body = getter(name);
    expect(body).toContain('unclampedPositionMs(');
    expect(body).not.toContain('estimatedPositionMs(');
  }
  const from = CACHE.indexOf('private fun unclampedPositionMs(');
  expect(from).toBeGreaterThan(-1);
  const fn = CACHE.slice(from, CACHE.indexOf('\n  }\n', from));
  expect(fn).not.toContain('coerce');
});
