import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// With `initializeOnCreation: false` an Android player is a placeholder until its first load, and
// the placeholder has no listener that reports events. replaceSourceAsync() on such a player loads
// the new source as initialize() does, as iOS does: it used to load and play it in the placeholder,
// and JS got no onLoadStart, onLoad, onStatusChange or onEnd. These tests read the Kotlin source;
// on a device it takes a player created with `initializeOnCreation: false` and a local file.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

// The text from `start` up to the brace that closes the one opened there.
const block = (source: string, start: string) => {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  let depth = 0;
  for (let i = source.indexOf('{', from); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(from, i + 1);
  }
  throw new Error(`not closed: ${start}`);
};

const replaceSource = block(PLAYER, 'override fun replaceSourceAsync(');
const initializePlayer = block(PLAYER, 'private fun initializePlayer(');
// What replaceSourceAsync() does for a player that has not loaded a source yet.
const firstLoad = replaceSource.replace(
  block(replaceSource, 'if (loadedWithSource)'),
  ''
);

test('initializePlayer() builds the player that reports events and announces the load', () => {
  expect(initializePlayer).toContain('player.addListener(weakPlayerListener)');
  expect(initializePlayer).toContain('loadedWithSource = true');
  expect(initializePlayer).toContain('emitLoadStart(hybridSource)');
});

test('the first source given by replaceSourceAsync() loads through initializePlayer()', () => {
  expect(firstLoad).toContain('initializePlayer()');
  // The placeholder never gets a source of its own: it has nothing to report its load with.
  expect(firstLoad).not.toContain('setMediaSource(');
  expect(firstLoad).not.toContain('emitLoadStart(');
  expect(firstLoad.indexOf('initializePlayer()')).toBeLessThan(
    firstLoad.indexOf('player.prepare()')
  );
});

test('replaceSourceAsync() settles with the load, also when it is the first one', () => {
  expect(replaceSource).toMatch(/\n\s+beginPendingLoad\(promise\)\n/);
  expect(replaceSource).not.toContain('promise.resolve(');
});

test('a play() that came before the first source still holds once it loads', () => {
  const kept = firstLoad.indexOf('val playWhenReady = player.playWhenReady');
  const rebuilt = firstLoad.indexOf('initializePlayer()');
  const restored = firstLoad.indexOf('player.playWhenReady = playWhenReady');
  expect(kept).toBeGreaterThan(-1);
  expect(kept).toBeLessThan(rebuilt);
  expect(restored).toBeGreaterThan(rebuilt);
});

test('a player created with initializeOnCreation: false stays a placeholder until a load', () => {
  const constructor = block(
    PLAYER,
    'constructor(source: HybridVideoPlayerSource)'
  );
  expect(constructor).toMatch(
    /if \(source\.config\.initializeOnCreation == true\) \{\s*initializePlayer\(\)/
  );
});
