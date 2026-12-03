import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A VideoView that leaves the window in fullscreen (a screen pushed over it, an unmount) ends
// fullscreen through its fragment, whose onDestroy reports onFullscreenChange(false). The event that
// comes before it on every other way out of fullscreen has to be sent here. This test reads the
// Kotlin source: on a device it needs a screen change while fullscreen is open.
const VIEW = readFileSync(
  join(__dirname, '../android/src/main/java/com/twg/video/view/VideoView.kt'),
  'utf8'
);

test('a view detached in fullscreen sends willExitFullscreen before its fragment goes', () => {
  const from = VIEW.indexOf('override fun onDetachedFromWindow(');
  const detach = VIEW.slice(from, VIEW.indexOf('override fun', from + 1));
  const willExit = detach.indexOf('willExitFullscreen()');
  expect(willExit).toBeGreaterThan(-1);
  expect(willExit).toBeLessThan(detach.indexOf('removeFullscreenFragment()'));
  expect(detach).toContain('if (isInFullscreen)');
});
