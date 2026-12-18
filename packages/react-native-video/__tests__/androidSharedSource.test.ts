import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// One VideoPlayerSource can be given to several players (useVideoPlayer(other.source)). A Media3
// MediaSource belongs to the playback thread of the first player that prepares it, so each player
// needs its own. This test reads the Kotlin sources: on a device it needs two players.
const read = (path: string) =>
  readFileSync(
    join(__dirname, '../android/src/main/java/com/twg/video', path),
    'utf8'
  );

test('each player sets a MediaSource of its own', () => {
  const player = read('hybrids/videoplayer/HybridVideoPlayer.kt');
  expect(player).toContain('hybridSource.mediaSourceForPlayer()');
  expect(player).not.toContain('hybridSource.mediaSource,');
  expect(player).not.toContain('setMediaSource(hybridSource.mediaSource)');

  const source = read('hybrids/videoplayersource/HybridVideoPlayerSource.kt');
  const from = source.indexOf('fun mediaSourceForPlayer()');
  expect(from).toBeGreaterThan(-1);
  const body = source.slice(from, source.indexOf('\n\n', from));
  // The first player gets the one built with the source, every other one a new one.
  expect(body).toContain('mediaSourceTaken.compareAndSet(false, true)');
  expect(body).toContain('buildClippedMediaSource()');
});
