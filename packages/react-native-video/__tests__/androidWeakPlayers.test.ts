import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Android holds its players weakly (a player that JS drops must be collected). These tests read the
// Kotlin sources: neither mistake shows on the emulator unless the collector runs at the right time.
const KOTLIN = join(__dirname, '../android/src/main/java/com');
const read = (path: string) => readFileSync(join(KOTLIN, path), 'utf8');

const PLAYER = read('twg/video/hybrids/videoplayer/HybridVideoPlayer.kt');
const LISTENERS = read('twg/video/core/player/WeakPlayerListeners.kt');

// The text from `start` up to the brace that closes the one opened there.
const block = (source: string, start: string) => {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  let depth = 0;
  for (let i = source.indexOf('{', from); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(from, i);
  }
  throw new Error(`not closed: ${start}`);
};
const overrides = (source: string) =>
  Array.from(
    source.matchAll(/override fun (on\w+)/g),
    (match) => match[1]!
  ).sort();

// ExoPlayer gets a listener that forwards to the player's own. An event that is missing in it never
// reaches the player.
for (const [name, own, weak] of [
  [
    'Player.Listener',
    'val playerListener: Player.Listener = object',
    'class WeakPlayerListener(',
  ],
  [
    'AnalyticsListener',
    'val analyticsListener: AnalyticsListener = object',
    'class WeakAnalyticsListener(',
  ],
] as const) {
  test(`the weak ${name} forwards every event of the player`, () => {
    const events = overrides(block(PLAYER, own));
    expect(events.length).toBeGreaterThan(0);
    expect(overrides(block(LISTENERS, weak))).toEqual(events);
  });
}

// A dropped player never comes through unregisterPlayer(): what VideoManager gives back after the last
// player has to go when the player is collected, too.
test('the noisy receiver goes with the last player, also a dropped one', () => {
  const manager = read('twg/video/core/VideoManager.kt');
  const cleaner = read('twg/video/core/player/DroppedPlayerCleaner.kt');
  for (const end of ['fun unregisterPlayer(', 'fun onPlayerDropped(']) {
    expect(block(manager, end)).toContain(
      'audioBecomingNoisyReceiver.unregister()'
    );
  }
  expect(block(manager, 'fun onPlayerDropped(')).toContain(
    'audioFocusManager.onPlayerDropped()'
  );
  expect(block(cleaner, 'private fun release(')).toContain(
    'VideoManager.onPlayerDropped()'
  );
});

// ExoPlayer keeps its listeners and its playback thread keeps ExoPlayer, also the placeholder player of
// a source that is not initialized yet. So none of them may hold the player: the two weak ones don't,
// and the getters' copy of the state knows no player.
test('ExoPlayer gets no listener that holds the player', () => {
  const listeners = Array.from(
    PLAYER.matchAll(/\badd(?:Analytics)?Listener\(\s*(\w+)/g),
    (match) => match[1]!
  );
  expect([...new Set(listeners)].sort()).toEqual([
    'state',
    'weakAnalyticsListener',
    'weakPlayerListener',
  ]);
  expect(
    read('twg/video/hybrids/videoplayer/PlayerStateCache.kt')
  ).not.toContain('HybridVideoPlayer');
});

// toList() of a collection with one element takes it with iterator().next(), and size() of a weak
// collection also counts a player that the collector has cleared but not removed yet: that throws
// NoSuchElementException.
for (const file of ['VideoManager.kt', 'AudioFocusManager.kt']) {
  test(`weak collections in ${file} are not copied with toList()`, () => {
    const source = read(`twg/video/core/${file}`);
    const weak = Array.from(
      source.matchAll(/val (\w+)[^\n=]*=[^\n]*WeakHashMap/g),
      (match) => match[1]!
    );
    expect(weak.length).toBeGreaterThan(0);
    const copies = weak.flatMap((name) =>
      Array.from(
        source.matchAll(
          new RegExp(
            `\\b${name}(\\.(keys|values|entries))?\\.(toList|toSet|first|single|last)\\(`,
            'g'
          )
        ),
        (match) => match[0]
      )
    );
    expect(copies).toEqual([]);
  });
}
