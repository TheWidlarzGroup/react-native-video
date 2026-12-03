import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// An audio pick made before the tracks were known has only an id. It used to be recognised by
// `label == id`, which a real track without a NAME in its manifest also has (its label falls
// back to the id), so such a track was matched by id alone after a source change. The player now
// says so itself. There are no Kotlin unit tests, so this reads the source.
const KOTLIN = join(__dirname, '../android/src/main/java/com/twg/video');
const read = (path: string) => readFileSync(join(KOTLIN, path), 'utf8');
const utils = read('core/utils/AudioTrackUtils.kt');
const player = read('hybrids/videoplayer/HybridVideoPlayer.kt');

test('the id-only case is passed in, not guessed from the label', () => {
  expect(utils).not.toContain('desired.label == desired.id');
  expect(utils).toContain('onlyIdKnown: Boolean = false');
  expect(player).toContain(
    'AudioTrackUtils.findEquivalent(available, desired, requestedAudioTrackIdOnly)'
  );
});

test('only the placeholder made from an unknown id sets it, and a match clears it', () => {
  expect(player).toContain('.also { requestedAudioTrackIdOnly = true }');
  // Reset on every new pick and after a match (the declaration is not counted).
  expect(player.match(/^\s+requestedAudioTrackIdOnly = false$/gm)).toHaveLength(
    2
  );
});
