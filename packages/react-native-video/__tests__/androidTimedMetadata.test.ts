import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// There are no Kotlin unit tests, so this reads the source; smoke-timed-metadata.yaml runs it.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

// Both fields are strings, so the compiler does not see them swapped: the text came as the
// identifier and the frame's name as the value.
test('onTimedMetadata names the fields it fills', () => {
  const calls = PLAYER.match(/TimedMetadataObject\(.*/g) ?? [];
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    expect(call).toContain('value = ');
    expect(call).toContain('identifier = ');
  }
});
