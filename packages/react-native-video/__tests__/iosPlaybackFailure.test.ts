import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A failure in the middle of playback on iOS (an HLS segment that answers 403, a lost connection):
// AVPlayer posts AVPlayerItemFailedToPlayToEndTime and leaves the item `.readyToPlay`. Nothing
// listened to it, so there was no onError and the status went back to readyToPlay
// (smoke-error-mid-playback). These tests read the Swift sources.
const read = (path: string) =>
  readFileSync(join(__dirname, '../ios', path), 'utf8');

const OBSERVER = read('core/VideoPlayerObserver.swift');
const EVENTS = read('hybrids/VideoPlayer/HybridVideoPlayer+Events.swift');

const body = (source: string, signature: string) => {
  const from = source.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf('\n  }\n', from));
};

test('every item is observed for a failure until it is replaced', () => {
  const start = body(OBSERVER, 'private func initializePlayerItemObservers(');
  expect(start).toMatch(
    /playbackFailedObserver = NotificationCenter\.default\.addObserver\(\s*forName: \.AVPlayerItemFailedToPlayToEndTime,\s*object: playerItem,/
  );
  expect(start).toContain('AVPlayerItemFailedToPlayToEndTimeErrorKey');
  expect(body(OBSERVER, 'func invalidatePlayerItemObservers()')).toContain(
    'NotificationCenter.default.removeObserver(playbackFailedObserver)'
  );
});

test('the failure is reported as onError with the error status', () => {
  const failed = body(EVENTS, 'func onFailedToPlayToEnd(');
  // Remembered first: the callbacks that follow read it.
  expect(failed.indexOf('itemStoppedOnFailure = playerItem')).toBeGreaterThan(
    -1
  );
  expect(failed.indexOf('itemStoppedOnFailure = playerItem')).toBeLessThan(
    failed.indexOf('reportAsyncError(')
  );
  expect(failed).not.toContain('onEnd');
});

test('the pause that follows, or a play(), does not take the status out of error', () => {
  expect(body(EVENTS, 'private var hasFailed: Bool {')).toContain(
    'hasStoppedOnFailure'
  );
  const timeControl = body(EVENTS, 'func onTimeControlStatusChanged(');
  const guard = timeControl.indexOf(
    'if hasFailedWithoutItem || hasStoppedOnFailure {'
  );
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(timeControl.indexOf('switch status {'));
});

test('no onEnd, and no loop, after a failure', () => {
  const ended = body(EVENTS, 'func onPlayedToEnd(');
  const guard = ended.indexOf('guard status != .error else { return }');
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(ended.indexOf('_eventEmitter?.onEnd()'));
  expect(guard).toBeLessThan(ended.indexOf('if loop {'));
});
