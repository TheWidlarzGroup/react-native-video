import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A new surfaceType makes a new PlayerView. HybridVideoPlayer remembers the PlayerView it shows on
// (movePlayerToVideoView), and PlayerView.switchTargetView() moves the player from that one. When the
// VideoView gave the player to the new PlayerView itself, the player kept the old one: after the player
// went to another view and came back, PlayerView.setPlayer() saw the same player, did not attach its
// surface again, and the video stayed black. These tests read the Kotlin source: it only shows on a
// device after a runtime surfaceType change and a player shared by two views.
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

const setter = (() => {
  const from = VIEW.indexOf('var surfaceType: SurfaceType');
  return VIEW.slice(from, VIEW.indexOf('\n  var ', from + 1));
})();

test('a new PlayerView gets the player through the player itself', () => {
  expect(setter).toContain('movePlayerToVideoView(this)');
  expect(setter).not.toMatch(/playerView\.player = hybridPlayer/);
});

test('the new PlayerView is in the view before it gets the player', () => {
  expect(setter.indexOf('addView(playerView)')).toBeLessThan(
    setter.indexOf('movePlayerToVideoView(this)')
  );
});
