import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The Kotlin code has no unit tests of its own; these pin what the flows in CI proved
// (smoke-fullscreen-controls, smoke-fullscreen-controls-rotate, smoke-controls-texture).
const android = join(__dirname, '../android/src/main/java/com/twg/video');
const view = readFileSync(join(android, 'view/VideoView.kt'), 'utf8');
const fragment = readFileSync(
  join(android, 'core/fragments/FullscreenVideoFragment.kt'),
  'utf8'
);

test('the controls prop does not turn the controls off in fullscreen, nor on in picture in picture', () => {
  expect(view).toContain(
    'playerView.useController = (value || isInFullscreen) && !isInPictureInPicture'
  );
});

test('a rotation and a return from picture in picture keep the controls of fullscreen', () => {
  expect(
    fragment.match(
      /useController = videoView\.useController \|\| videoView\.isInFullscreen/g
    )
  ).toHaveLength(2);
  expect(fragment).not.toMatch(/useController = videoView\.useController\s*\n/);
});

test('leaving fullscreen gives the controls back to the prop before the view counts as inline', () => {
  const exit = fragment.slice(fragment.indexOf('fun exitFullscreen()'));
  const off = exit.indexOf('videoView.useController == false');
  expect(off).toBeGreaterThan(-1);
  expect(exit.indexOf('videoView.isInFullscreen = false')).toBeGreaterThan(off);
});

test('a PlayerView made for another surface type takes controls and keepScreenAwake', () => {
  const create = view.slice(view.indexOf('private fun createPlayerView()'));
  expect(create).toContain(
    'useController = (this@VideoView.useController || isInFullscreen) && !isInPictureInPicture'
  );
  expect(create).toContain('keepScreenOn = this@VideoView.keepScreenAwake');
});
