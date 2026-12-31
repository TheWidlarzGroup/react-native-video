import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A player released while it plays must report isPlaying false afterwards, as on Android, where
// ExoPlayer.release() stops it. On iOS `replaceCurrentItem(with: nil)` alone leaves AVPlayer's
// rate as it was (it waits for an item to play), and the observers are gone by then, so the copy
// JS reads kept the rate. This test reads the native source: on a device it needs a player that
// is released while it plays and read in the moment before JS drops it.
const read = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

const body = (source: string, signature: string) => {
  const from = source.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  const next = source
    .slice(from + signature.length)
    .search(/\n {2}(override |internal |private |public )?(fun|func) /);
  return source.slice(
    from,
    next < 0 ? undefined : from + signature.length + next
  );
};

const player = read('ios/hybrids/VideoPlayer/HybridVideoPlayer.swift');

test('iOS: release() makes JS read the player as stopped at once', () => {
  const release = body(player, 'func release()');
  expect(
    release.indexOf('withPublishedPlayback { $0.rate = 0 }')
  ).toBeGreaterThan(release.indexOf('close()'));
});

test('iOS: the release pauses AVPlayer before it drops the item', () => {
  const teardown = body(player, 'private func releaseOnMainThread()');
  const pause = teardown.indexOf('player.pause()');
  expect(pause).toBeGreaterThan(-1);
  expect(pause).toBeLessThan(
    teardown.indexOf('player.replaceCurrentItem(with: nil)')
  );
  // The observers are invalidated earlier in the same function: the copy is set by hand.
  expect(
    teardown.indexOf('withPublishedPlayback { $0.rate = 0 }')
  ).toBeGreaterThan(pause);
});

test('iOS: a released player takes no playback writes and keeps the copy at 0', () => {
  expect(body(player, 'private func sendPlaybackWrite(')).toContain(
    'guard !isReleased else { return }'
  );
  expect(body(player, 'func publishRate(')).toContain('!released');
});

test('Android: release() stops the player and publishes that', () => {
  const android = read(
    'android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  );
  const complete = body(android, 'private fun completeRelease()');
  expect(complete.indexOf('state.publish(player)')).toBeGreaterThan(
    complete.indexOf('player.release()')
  );
});
