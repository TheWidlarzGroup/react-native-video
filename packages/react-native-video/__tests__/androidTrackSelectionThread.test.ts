import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// selectAudioTrack()/selectVideoTrack() come from the JS thread. Their state (the pick, a switch on its
// way, the last event's signature) is read by onTracksChanged on the main thread, so it has to change
// there too: written on the JS thread, a callback in between could report the switch twice. This test
// reads the Kotlin source: the race needs a callback in a window of microseconds.
const PLAYER = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  ),
  'utf8'
);

for (const name of ['selectVideoTrack', 'selectAudioTrack']) {
  test(`${name} changes its state on the main thread`, () => {
    expect(PLAYER).toMatch(
      new RegExp(
        `override fun ${name}\\(trackId: String\\?\\) =\\s*runOnMainThreadSync \\{ ${name}OnMainThread\\(trackId\\) \\}`
      )
    );
    expect(PLAYER).toMatch(
      new RegExp(
        `@MainThread\\s*private fun ${name}OnMainThread\\(trackId: String\\?\\)`
      )
    );
  });
}
