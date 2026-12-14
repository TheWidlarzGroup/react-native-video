import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// iOS 26 rebuilds the render pipeline of a paused item once the app's window leaves the screen in
// the background, and puts the player on the nearest keyframe: 2.5 s became 2.0 s and 3.18 s
// became 4.0 s with the 2 s keyframes of the e2e clip (smoke-background-app-pause, W350). The
// library keeps the position of a player paused when the app enters the background and seeks
// back when iOS moves it before the app is active again. This test reads the Swift source: the
// move needs AVFoundation and a simulator.
const read = (path: string) =>
  readFileSync(join(__dirname, '../ios', path), 'utf8');
const PLAYER = read('hybrids/VideoPlayer/HybridVideoPlayer.swift');
const EVENTS = read('hybrids/VideoPlayer/HybridVideoPlayer+Events.swift');
const MANAGER = read('core/VideoManager.swift');
const NOW_PLAYING = read('core/NowPlayingInfoCenterManager.swift');

/** The body of the first declaration in `source` that starts with `declaration`. */
function body(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  expect(start).toBeGreaterThan(-1);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`no end for ${declaration}`);
}

test('a player paused when the app enters the background keeps its position', () => {
  const entered = body(MANAGER, '@objc func applicationDidEnterBackground(');
  const keep = entered.indexOf('player.keepPositionWhileAway()');
  expect(keep).toBeGreaterThan(entered.indexOf('player.pauseForApp()'));
  expect(entered).toMatch(
    /for player in self\.players\.allObjects where !self\.isInPictureInPicture\(player\) \{\s*player\.keepPositionWhileAway\(\)/
  );

  const kept = body(PLAYER, 'func keepPositionWhileAway()');
  expect(kept).toMatch(
    /guard player\.rate == 0, let item = player\.currentItem, item\.status == \.readyToPlay/
  );
  expect(kept).toContain('forName: AVPlayerItem.timeJumpedNotification');
  expect(kept).toContain('object: item');
  expect(kept).toContain('self?.restorePositionKeptWhileAway()');
});

test('a move is put back exactly, only while the app is not active and the player is paused', () => {
  const restore = body(PLAYER, 'func restorePositionKeptWhileAway()');
  expect(restore).toContain('UIApplication.shared.applicationState != .active');
  expect(restore).toContain('player.rate == 0');
  expect(restore).toContain('item === kept.item');
  expect(restore).toContain('guard moved > Self.keptPositionTolerance');
  expect(restore).toContain(
    'player.seek(to: kept.time, toleranceBefore: .zero, toleranceAfter: .zero)'
  );
});

test('the position is put back before a player paused on leaving plays again', () => {
  const foreground = body(
    MANAGER,
    '@objc func applicationWillEnterForeground('
  );
  const restore = foreground.indexOf('player.restorePositionKeptWhileAway()');
  expect(restore).toBeGreaterThan(-1);
  expect(restore).toBeLessThan(foreground.indexOf('try? player.play()'));
});

test('playing again while away forgets it, whatever started the player', () => {
  // Played from the lock screen, headphones or JS in the background, then paused 30 s later:
  // the return to the app must not seek 30 s back. Every start changes the rate, so it is
  // forgotten in the rate observer, not in each play path.
  const rate = body(EVENTS, 'func onRateChanged(');
  expect(rate).toMatch(
    /if rate != 0 \{[^}]*forgetPositionKeptWhileAway\(\)\s*\}/
  );
});

test('a seek, a release, the lock screen and the return to the app forget it', () => {
  expect(body(PLAYER, 'var currentTime: Double')).toMatch(
    /clearPendingSeek\(\)\s*forgetPositionKeptWhileAway\(\)/
  );
  expect(body(PLAYER, 'private func releaseOnMainThread()')).toContain(
    'forgetPositionKeptWhileAway()'
  );
  const active = body(MANAGER, '@objc func applicationDidBecomeActive(');
  expect(active.indexOf('player.forgetPositionKeptWhileAway()')).toBeLessThan(
    active.indexOf('try? player.play()')
  );
  const seeks = NOW_PLAYING.split('player.seek(').length - 1;
  const forgets =
    NOW_PLAYING.split(
      'VideoManager.shared.forgetPositionKeptWhileAway(for: player)'
    ).length - 1;
  expect(seeks).toBeGreaterThan(0);
  expect(forgets).toBe(seeks);
});
