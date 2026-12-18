import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Entering picture in picture pauses the other players. Closing the window with X leaves the app
// in the background, and those players must not start there without a screen: they play when the
// app comes back, like the ones paused on leaving it. Expanding the window resumes them at once.
// This test reads the Kotlin source: on a device it needs two players, PiP and its X button.
const MANAGER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/core/VideoManager.kt'
  ),
  'utf8'
);

const body = (signature: string) => {
  const from = MANAGER.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  const next = MANAGER.slice(from + signature.length).search(
    /\n {2}(\S.*)?fun /
  );
  return MANAGER.slice(from, from + signature.length + next);
};

test('players paused for PiP resume after X only when the app comes back', () => {
  const resume = body('private fun resumePlayersPausedForPip()');
  const check = resume.indexOf('isActivityStarted()');
  expect(check).toBeGreaterThan(-1);
  expect(resume).toContain('if (started || player.playInBackground)');
  expect(resume).toContain('player.wasAutoPaused = true');
  expect(check).toBeLessThan(resume.indexOf('player.play()'));

  expect(body('private fun isActivityStarted()')).toContain(
    'isAtLeast(Lifecycle.State.STARTED)'
  );

  // onHostResume plays what is marked.
  const foreground = body('private fun onAppEnterForeground()');
  expect(foreground).toContain('if (player.wasAutoPaused)');
});
