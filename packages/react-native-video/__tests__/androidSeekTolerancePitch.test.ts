import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// There are no Kotlin unit tests, so this reads the source. On a device the e2e flows
// smoke-seek-tolerance and smoke-preserves-pitch run it.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

const between = (from: string, to: string) => {
  const start = PLAYER.indexOf(from);
  expect(start).toBeGreaterThan(-1);
  const end = PLAYER.indexOf(to, start);
  expect(end).toBeGreaterThan(start);
  return PLAYER.slice(start, end);
};

test('seekTolerance sets the seek parameters of the player', () => {
  const setter = between(
    'override var seekTolerance: SeekTolerance',
    'override var preservesPitch'
  );
  expect(setter).toContain(
    'player.setSeekParameters(seekParametersFor(value))'
  );
  const mapping = between(
    'internal fun seekParametersFor(',
    'internal fun Player.applyPlaybackSpeed('
  );
  expect(mapping).toContain(
    'SeekTolerance.KEYFRAME -> SeekParameters.CLOSEST_SYNC'
  );
  expect(mapping).toContain('SeekTolerance.EXACT -> SeekParameters.EXACT');
});

test('without preservesPitch the pitch follows the speed, for rate too', () => {
  const apply = between(
    'internal fun Player.applyPlaybackSpeed(',
    '@UnstableApi'
  );
  expect(apply).toContain(
    'PlaybackParameters(speed, if (preservesPitch) 1f else speed)'
  );
  expect(apply).not.toContain('withSpeed(');

  const rate = between(
    'override var rate: Double',
    'private fun isMainThread('
  );
  expect(rate).toContain('player.applyPlaybackSpeed(speed, preservesPitch)');

  const pitch = between(
    'override var preservesPitch: Boolean',
    'override var allowsExternalPlayback'
  );
  expect(pitch).toContain(
    'player.applyPlaybackSpeed(player.playbackParameters.speed, value)'
  );
});

test('a player built again keeps both settings', () => {
  const init = between(
    'private fun initializePlayer()',
    'loadedWithSource = true'
  );
  expect(init).toContain(
    'player.playbackParameters = previousPlayer.playbackParameters'
  );
  expect(init).toContain(
    'player.setSeekParameters(previousPlayer.seekParameters)'
  );
});
