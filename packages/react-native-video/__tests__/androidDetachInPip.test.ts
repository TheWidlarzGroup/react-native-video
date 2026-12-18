import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// In picture in picture the PlayerView sits in the activity's root and the app is hidden. A view
// unmounted then (setShow(false), a screen change) took its PiP helper with it, and nothing showed
// the app again: expanding the window gave a black screen. This test reads the Kotlin source: on a
// device it needs PiP and an unmount while the window is shown.
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

const body = (signature: string) => {
  const from = VIEW.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  const next = VIEW.slice(from + signature.length).search(/\n {2}(\S.*)?fun /);
  return VIEW.slice(from, from + signature.length + next);
};

test('a view detached in PiP shows the app again before its helper goes', () => {
  const detach = body('override fun onDetachedFromWindow()');
  const restore = detach.indexOf('restoreAppOnDetachInPictureInPicture()');
  expect(restore).toBeGreaterThan(-1);
  expect(restore).toBeLessThan(detach.indexOf('\n    removePipHelper()'));
  expect(restore).toBeLessThan(
    detach.indexOf('VideoManager.unregisterView(this)')
  );

  const fn = body('private fun restoreAppOnDetachInPictureInPicture()');
  expect(fn).toContain(
    'rootContentViews.forEach { it.visibility = View.VISIBLE }'
  );
  expect(fn).toContain('removeView(playerView)');
  expect(fn).toContain('VideoManager.notifyPictureInPictureExited(this)');
  // The view is going away: the PlayerView is not put back into it.
  expect(fn).not.toContain('addView(playerView)');
});
