import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// There are no Kotlin unit tests, so this reads the source; smoke-surface-type.yaml runs it.
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

test('surfaceType hands the player to the new PlayerView through the player', () => {
  const setter = VIEW.slice(
    VIEW.indexOf('var surfaceType'),
    VIEW.indexOf('var fullscreenOrientation')
  );
  const created = setter.indexOf('playerView = createPlayerView()');
  expect(created).toBeGreaterThan(0);
  expect(setter.indexOf('movePlayerToVideoView(this)')).toBeGreaterThan(
    created
  );
  // The player would not know that view, and initialize() would leave it with the old player.
  expect(setter).not.toContain('playerView.player = hybridPlayer');
});
