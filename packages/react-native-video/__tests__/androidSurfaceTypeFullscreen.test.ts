import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// In fullscreen and picture in picture the PlayerView is not a child of the VideoView. A new
// surfaceType made the new PlayerView there anyway: it stayed hidden in the VideoView, and the old
// one, which fullscreen still showed, lost its player and went black. The new surface type now waits
// until the PlayerView is back. These tests read the Kotlin source: on a device it needs a
// surfaceType change during fullscreen (e.g. the next item is DRM and asks for 'secureSurface').
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

// The text from `start` up to the brace that closes the one opened there.
const block = (start: string) => {
  const from = VIEW.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  let depth = 0;
  for (let i = VIEW.indexOf('{', from); i < VIEW.length; i++) {
    if (VIEW[i] === '{') depth++;
    if (VIEW[i] === '}' && --depth === 0) return VIEW.slice(from, i);
  }
  throw new Error(`not closed: ${start}`);
};

test('the PlayerView is not made again while it is in fullscreen or picture in picture', () => {
  const recreate = block('private fun recreatePlayerView()');
  const guard = recreate.indexOf(
    'if ((isInFullscreen || isInPictureInPicture) &&'
  );
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(
    recreate.indexOf('playerView = createPlayerView()')
  );
  expect(recreate).toContain('playerViewOutdated = true');
});

for (const flag of ['var isInFullscreen', 'var isInPictureInPicture']) {
  test(`leaving it (${flag}) applies a surface type that changed meanwhile`, () => {
    expect(block(flag)).toContain('recreatePlayerViewIfOutdated()');
  });
}

// Waiting must not lower protection: a change to 'secureSurface' applies at once, so the PlayerView
// that fullscreen shows (not secure) loses the player instead of showing the video until the end.
test('a change to SECURESURFACE is not deferred', () => {
  const recreate = block('private fun recreatePlayerView()');
  expect(recreate).toContain(
    'if ((isInFullscreen || isInPictureInPicture) && surfaceType != SurfaceType.SECURESURFACE)'
  );
});
