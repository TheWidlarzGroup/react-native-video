import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Leaving the app pauses a player without playInBackground and marks it to play again on return.
// An app that pauses it itself on leaving (an AppState listener) calls pause() after that, while the
// app is in the background, and the player must then stay paused on return. This test reads the
// native sources: on a device it needs Home and a return to the app.
const read = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

const body = (source: string, signature: string) => {
  const from = source.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  const next = source
    .slice(from + signature.length)
    .search(/\n {2}(override |internal |private |public )?(fun|func) /);
  return source.slice(
    from,
    next < 0 ? undefined : from + signature.length + next
  );
};

test('Android: pause() cancels the resume planned on leaving the app', () => {
  const player = read(
    'android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  );
  expect(body(player, 'override fun pause()')).toContain(
    'wasAutoPaused = false'
  );

  // The library's own pause sets the mark after pausing, so it is not cleared by it.
  const own = body(player, 'internal fun pauseForApp()');
  expect(own.indexOf('wasAutoPaused = true')).toBeGreaterThan(
    own.indexOf('player.pause()')
  );

  const manager = read(
    'android/src/main/java/com/twg/video/core/VideoManager.kt'
  );
  const background = body(manager, 'private fun onAppEnterBackground()');
  expect(background).toContain('player.pauseForApp()');
  expect(background).not.toContain('player.pause()');
});

test('iOS: pause() cancels the resume planned on leaving the app', () => {
  const player = read('ios/hybrids/VideoPlayer/HybridVideoPlayer.swift');
  expect(body(player, 'func pause() throws')).toContain(
    'wasAutoPaused = false'
  );

  // Set before pausing: the rate change the pause reports reads it.
  const own = body(player, 'func pauseForApp()');
  expect(own.indexOf('wasAutoPaused = true')).toBeLessThan(
    own.indexOf('player.pause()')
  );

  const manager = read('ios/core/VideoManager.swift');
  expect(manager).not.toContain('try? player.pause()');
  expect(manager.match(/player\.pauseForApp\(\)/g)?.length).toBe(2);
});
