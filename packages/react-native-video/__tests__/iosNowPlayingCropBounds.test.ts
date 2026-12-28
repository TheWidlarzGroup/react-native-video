import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// skipBackwardTarget already clamped seeks against cropStart, but skipForwardTarget and
// changePlaybackPositionCommand could seek past cropEnd (or below cropStart for negative
// positions). All three seek with zero tolerance so AVPlayer lands on the exact crop
// boundary instead of snapping to the nearest keyframe.
const MANAGER = readFileSync(
  join(__dirname, '../ios/core/NowPlayingInfoCenterManager.swift'),
  'utf8'
);

test('skipBackwardTarget clamps to cropStart with zero tolerance', () => {
  const start = MANAGER.indexOf('skipBackwardTarget =');
  const end = MANAGER.indexOf('skipForwardTarget =', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = MANAGER.slice(start, end);
  expect(block).toContain('CMTimeMaximum(');
  expect(block).toContain(
    'player.seek(to: newTime, toleranceBefore: .zero, toleranceAfter: .zero)'
  );
});

test('skipForwardTarget clamps to croppedDuration with zero tolerance', () => {
  const start = MANAGER.indexOf('skipForwardTarget =');
  const end = MANAGER.indexOf('playbackPositionTarget =', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = MANAGER.slice(start, end);
  expect(block).toContain('item.croppedDuration.isFinite');
  expect(block).toContain('item.cropStartSeconds + item.croppedDuration');
  expect(block).toContain('CMTimeMinimum(newTime, cropEnd)');
  expect(block).toContain(
    'player.seek(to: newTime, toleranceBefore: .zero, toleranceAfter: .zero)'
  );
});

test('playbackPositionTarget clamps positionTime with zero tolerance', () => {
  const start = MANAGER.indexOf('playbackPositionTarget =');
  const end = MANAGER.indexOf('togglePlayPauseTarget =', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = MANAGER.slice(start, end);
  expect(block).toContain('event.positionTime.isFinite');
  expect(block).toContain('max(0, event.positionTime)');
  expect(block).toContain('min(position, croppedDuration)');
  expect(block).toMatch(
    /player\.seek\(\s*to:\s*CMTime\(seconds:\s*position \+ cropStart,\s*preferredTimescale:\s*\.max\),\s*toleranceBefore:\s*\.zero,\s*toleranceAfter:\s*\.zero\s*\)/
  );
});
