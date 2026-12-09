import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// skipBackwardTarget already clamped seeks against cropStart, but skipForwardTarget and
// changePlaybackPositionCommand could seek past cropEnd (or below cropStart for negative
// positions). Both now clamp to [cropStart, cropStart + croppedDuration] when finite.
const MANAGER = readFileSync(
  join(__dirname, '../ios/core/NowPlayingInfoCenterManager.swift'),
  'utf8'
);

test('skipForwardTarget clamps seeks against croppedDuration', () => {
  const start = MANAGER.indexOf('skipForwardTarget =');
  const end = MANAGER.indexOf('playbackPositionTarget =', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = MANAGER.slice(start, end);
  expect(block).toContain('item.croppedDuration.isFinite');
  expect(block).toContain('item.cropStartSeconds + item.croppedDuration');
  expect(block).toContain('CMTimeMinimum(newTime, cropEnd)');
});

test('playbackPositionTarget clamps finite positionTime to [0, croppedDuration]', () => {
  const start = MANAGER.indexOf('playbackPositionTarget =');
  const end = MANAGER.indexOf('togglePlayPauseTarget =', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = MANAGER.slice(start, end);
  expect(block).toContain('event.positionTime.isFinite');
  expect(block).toContain('max(0, event.positionTime)');
  expect(block).toContain('min(position, croppedDuration)');
});
