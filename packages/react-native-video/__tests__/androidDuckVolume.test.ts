import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// When another app asks to duck, the player plays at half volume until the focus comes back. The
// duck used to write the player's volume, and onVolumeChanged then took that half as the volume the
// app asked for (userVolume): the focus gain "restored" the half, and a second duck halved it again.
// These tests read the Kotlin sources: a duck needs another app on a device (a navigation prompt).
const KOTLIN = join(__dirname, '../android/src/main/java/com/twg/video');
const PLAYER = readFileSync(
  join(KOTLIN, 'hybrids/videoplayer/HybridVideoPlayer.kt'),
  'utf8'
);
const FOCUS = readFileSync(join(KOTLIN, 'core/AudioFocusManager.kt'), 'utf8');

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

test('a duck does not change the volume the app asked for', () => {
  expect(block(PLAYER, 'override fun onVolumeChanged(')).toContain(
    'if (!muted && !isDucked)'
  );
});

test('the duck and the focus gain go through isDucked, not the raw volume', () => {
  const duck = block(FOCUS, 'private fun duckActivePlayers()');
  expect(duck).toContain('isDucked = true');
  expect(duck).not.toContain('* 0.5f');
  expect(block(FOCUS, 'private fun unDuckActivePlayers()')).toContain(
    'isDucked = false'
  );
});

// A property up to the next member of the class (its getter and setter are two lambdas).
const property = (start: string) => {
  const from = PLAYER.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  const end = PLAYER.indexOf('\n  override ', from + start.length);
  return PLAYER.slice(from, end < 0 ? undefined : end);
};

test('volume and unmute set while ducked stay ducked', () => {
  expect(property('override var volume: Double')).toContain(
    'player.volume = audibleVolume()'
  );
  const muted = property('override var muted: Boolean');
  expect(muted).toContain('if (!isDucked) userVolume = volume');
  expect(muted).toContain('player.volume = audibleVolume()');
});
