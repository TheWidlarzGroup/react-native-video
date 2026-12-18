import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// enterFullscreen() commits its fragment asynchronously. An exitFullscreen() that comes right after
// it (an effect that enters on mount and exits in its cleanup, a quick double tap) has to find that
// fragment, or the fragment shows up afterwards over the app with the view already out of fullscreen.
// This test reads the Kotlin source: on a device it needs the two calls one after another.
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

test('the fullscreen fragment is looked up after pending transactions run', () => {
  const find = body('private fun findFullscreenFragment(');
  const run = find.indexOf('executePendingTransactions()');
  expect(run).toBeGreaterThan(-1);
  expect(run).toBeLessThan(find.indexOf('findFragmentByTag(tag)'));
  // Inside a fragment callback the manager is busy and refuses: that must not crash the app.
  expect(find).toContain('catch (err: IllegalStateException)');

  for (const signature of [
    'fun exitFullscreen()',
    'private fun removeFullscreenFragment()',
  ]) {
    const fn = body(signature);
    expect(fn).toContain('findFullscreenFragment(activity, tag)');
    expect(fn).not.toContain('findFragmentByTag');
  }
});
