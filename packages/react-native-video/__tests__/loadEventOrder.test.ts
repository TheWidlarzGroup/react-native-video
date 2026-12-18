import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// For each source: onLoad first, then the status readyToPlay and onReadyToDisplay. Android
// reported readyToPlay just before onLoad, and iOS onReadyToDisplay before onLoad for HLS
// (smoke-status-order, smoke-hls-load-progress). These tests read the native sources.
const read = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

const ANDROID = 'android/src/main/java/com/twg/video/hybrids';
const KOTLIN = read(`${ANDROID}/videoplayer/HybridVideoPlayer.kt`);
const SWIFT = read('ios/hybrids/VideoPlayer/HybridVideoPlayer.swift');
const SWIFT_EVENTS = read(
  'ios/hybrids/VideoPlayer/HybridVideoPlayer+Events.swift'
);
const SWIFT_VIEW = read('ios/view/VideoComponentViewObserver.swift');

const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
};

const expectInOrder = (source: string, parts: string[]) => {
  const found = parts.map((part) => source.indexOf(part));
  expect(found).not.toContain(-1);
  expect(found).toEqual([...found].sort((a, b) => a - b));
};

test('Android: a ready source reports onLoad, the status, then its first frame', () => {
  const ready = between(
    KOTLIN,
    'Player.STATE_READY -> {',
    'Player.STATE_ENDED -> {'
  );
  expect(ready.split('status = VideoPlayerStatus.READYTOPLAY')).toHaveLength(2);
  expectInOrder(ready, [
    'eventEmitter.onLoad(',
    'status = VideoPlayerStatus.READYTOPLAY',
    'settlePendingLoad()',
    'reportReadyToDisplayIfDue()',
  ]);
});

test('iOS: the view does not send onReadyToDisplay past the player', () => {
  expect(SWIFT_VIEW).not.toContain('_eventEmitter');
  expect(SWIFT_VIEW).toContain('player.viewIsReadyToDisplay(viewManager)');
});

test('iOS: a frame that comes before onLoad waits for it', () => {
  const fromView = between(SWIFT, 'func viewIsReadyToDisplay(', '\n  }\n');
  expect(fromView).toContain('itemWithLoadReported === item');
  expect(fromView).toMatch(
    /if isLoadReported \{\s*_eventEmitter\?\.onReadyToDisplay\(\)/
  );
  expectInOrder(SWIFT_EVENTS, [
    '_eventEmitter?.onLoad(',
    'reportViewsReadyBeforeLoad(of: playerItem)',
  ]);
});

test('iOS: only views that still show the player report, and only for the loaded item', () => {
  const afterLoad = between(
    SWIFT,
    'func reportViewsReadyBeforeLoad(',
    '\n  }\n'
  );
  expect(afterLoad).toContain(
    'viewsReadyBeforeLoad.filter { $0.item === item }'
  );
  expect(afterLoad).toContain(
    'view.manager?.view?.player as? HybridVideoPlayer === self'
  );
});

test('iOS: a new load forgets the onLoad of the previous source before onLoadStart', () => {
  expectInOrder(between(SWIFT, 'let isLocalSource =', 'let asset: AVAsset'), [
    'forgetReportedLoad()',
    '_eventEmitter?.onLoadStart(',
  ]);
});
