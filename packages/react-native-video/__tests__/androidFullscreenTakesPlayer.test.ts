import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// With two VideoViews of one player, the one mounted last shows it. Fullscreen of the other one
// moved a PlayerView without the player: black with sound. Like picture in picture, fullscreen
// takes the player first. This test reads the Kotlin source: on a device it needs two views.
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

test('enterFullscreen() takes the player before the fragment moves the PlayerView', () => {
  const from = VIEW.indexOf('fun enterFullscreen()');
  expect(from).toBeGreaterThan(-1);
  const enter = VIEW.slice(from, VIEW.indexOf('fun exitFullscreen()', from));
  const take = enter.indexOf('player.movePlayerToVideoView(this)');
  expect(take).toBeGreaterThan(-1);
  expect(take).toBeLessThan(enter.indexOf('FullscreenVideoFragment(this)'));
  // Only when this view does not show it already.
  expect(enter).toContain('if (playerView.player !== player.player)');
});
