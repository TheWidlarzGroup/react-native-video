import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// With `loop` every pass ends with one onEnd and starts again without an onSeek, on Android and
// iOS. These tests read the native sources; smoke-loop-toggle.yaml and smoke-crop.yaml run it.
const read = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

/** The body of the function whose declaration starts with `declaration`. */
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

const IOS_PLAYER = read('ios/hybrids/VideoPlayer/HybridVideoPlayer.swift');
const IOS_EVENTS = read(
  'ios/hybrids/VideoPlayer/HybridVideoPlayer+Events.swift'
);

test('Android: the jump back of a repeated source is an onEnd, before its onProgress', () => {
  const discontinuity = body(
    read(
      'android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
    ),
    'override fun onPositionDiscontinuity('
  );
  // Only backwards: ExoPlayer also reports the next period of a DASH stream this way.
  expect(discontinuity).toMatch(
    /if \(reason == Player\.DISCONTINUITY_REASON_AUTO_TRANSITION &&\s*player\.repeatMode == Player\.REPEAT_MODE_ONE &&\s*newPosition\.contentPositionMs < oldPosition\.contentPositionMs\s*\) \{\s*eventEmitter\.onEnd\(\)\s*\}/
  );
  expect(discontinuity.indexOf('eventEmitter.onEnd()')).toBeLessThan(
    discontinuity.indexOf('eventEmitter.onProgress(')
  );
});

test('iOS: the jump back does not go through currentTime, which reports onSeek', () => {
  const ended = body(IOS_EVENTS, 'func onPlayedToEnd(player: AVPlayer)');
  expect(ended).toContain('_eventEmitter?.onEnd()');
  expect(ended).toContain('startNextLoopPass()');

  const next = body(IOS_PLAYER, 'func startNextLoopPass()');
  expect(ended + next).not.toMatch(/currentTime = /);
  expect(next).toContain('cropStartSeconds');
  // The one report is for a seek of the app that the jump cancelled.
  expect(next.match(/reportSeekPosition\(\)/g)).toHaveLength(1);
  expect(next).toContain('guard finished, appSeek != nil else { return }');
});

test('iOS: a seek the app makes as the pass ends is not cancelled by the jump back', () => {
  const next = body(IOS_PLAYER, 'func startNextLoopPass()');
  expect(next.indexOf('if !appSeekLeavesEnd {')).toBeGreaterThan(-1);
  expect(next.indexOf('if !appSeekLeavesEnd {')).toBeLessThan(
    next.indexOf('player.seek(')
  );
  // Known from the call until AVPlayer is done with it, also when it was cancelled: a seek that
  // stayed on record would keep the next pass from starting.
  const setter = body(IOS_PLAYER, 'var currentTime: Double');
  expect(setter).toMatch(/let seek = beginSeek\(to: target\)\s*player\.seek\(/);
  expect(setter).toMatch(
    /finished in\s*self\?\.endSeek\(seek\)\s*guard finished/
  );
});
