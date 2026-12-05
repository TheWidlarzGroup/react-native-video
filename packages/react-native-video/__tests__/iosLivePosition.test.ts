import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// For VOD the offset from the live edge is NaN. Read off the main thread it went through
// max(0, …), and Swift's max(0, NaN) is 0, so a VOD looked live (smoke-hls-load-progress,
// evt-vod-not-live). This test reads the Swift source.
const PLAYER = readFileSync(
  join(__dirname, '../ios/hybrids/VideoPlayer/HybridVideoPlayer.swift'),
  'utf8'
);

test('the off-main offset from live stays NaN when the copy is NaN', () => {
  const from = PLAYER.indexOf('var currentOffsetFromLive: Double {');
  expect(from).toBeGreaterThan(-1);
  const body = PLAYER.slice(
    from,
    PLAYER.indexOf('return offsetFromLiveOnMain', from)
  );
  const guardAt = body.indexOf('guard !copy.offsetFromLive.isNaN');
  expect(guardAt).toBeGreaterThan(-1);
  expect(guardAt).toBeLessThan(body.indexOf('return max(0,'));
});

// seekToLiveEdge() is a seek like any other: Android reports it with onSeek
// (DISCONTINUITY_REASON_SEEK from seekToDefaultPosition), so iOS reports it too, once the
// seek finishes, and drops an older pending seek first.
test('seekToLiveEdge reports onSeek and drops a pending seek', () => {
  const from = PLAYER.indexOf('func seekToLiveEdge() {');
  expect(from).toBeGreaterThan(-1);
  const body = PLAYER.slice(from, PLAYER.indexOf('\n  }\n', from));
  const clearAt = body.indexOf('clearPendingSeek()');
  const seekAt = body.indexOf('player.seek(to: .positiveInfinity)');
  expect(clearAt).toBeGreaterThan(-1);
  expect(clearAt).toBeLessThan(seekAt);
  expect(body.slice(seekAt)).toContain('self.reportSeekPosition()');
});
