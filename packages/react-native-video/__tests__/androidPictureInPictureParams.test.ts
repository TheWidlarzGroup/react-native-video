import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// An activity has one set of picture-in-picture params, and VideoManager keeps them on the last
// played video (refreshPictureInPictureParams). A VideoView that writes them itself overwrites them
// for another view: a second view that is unmounted, or mounted with `autoEnterPictureInPicture`,
// turned auto-enter off for the video that was playing. These tests read the Kotlin source: on the
// emulator it only shows with two views and no play or pause after the second one changed.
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

test('VideoView leaves the activity PiP params to VideoManager', () => {
  expect(VIEW).not.toContain('safeSetPictureInPictureParams(');
  expect(VIEW).not.toContain('createDisabledPictureInPictureParams(');
});

for (const start of [
  'var autoEnterPictureInPicture: Boolean',
  'override fun onDetachedFromWindow(',
]) {
  test(`${start} refreshes the params for the last played video`, () => {
    expect(block(start)).toContain(
      'VideoManager.refreshPictureInPictureParams()'
    );
  });
}

test('a detached view is unregistered before the params are refreshed', () => {
  const detach = block('override fun onDetachedFromWindow(');
  expect(detach.indexOf('VideoManager.unregisterView(this)')).toBeLessThan(
    detach.indexOf('VideoManager.refreshPictureInPictureParams()')
  );
});
