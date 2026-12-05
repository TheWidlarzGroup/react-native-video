import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// There are no Kotlin unit tests, so these read the sources; smoke-controls-visible.yaml runs them.
const KOTLIN = join(__dirname, '../android/src/main/java/com/twg/video');
const EMITTER =
  'hybrids/videoplayereventemitter/HybridVideoPlayerEventEmitter.kt';
const read = (path: string) => readFileSync(join(KOTLIN, path), 'utf8');

// The ad events are emitted by the opt-in IMA source set (src/ima), not src/main.
const IMA_KOTLIN = join(__dirname, '../android/src/ima/com/twg/video');
const kotlinFiles = (root: string) =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.kt') && !path.endsWith(EMITTER))
    .map((path) => readFileSync(join(root, path), 'utf8'));

const sources = [...kotlinFiles(KOTLIN), ...kotlinFiles(IMA_KOTLIN)].join('\n');

test('every player event that Android can emit is emitted somewhere', () => {
  const emitted = read(EMITTER).split('// MARK: - Event emission methods')[1]!;
  const events = Array.from(
    emitted.matchAll(/^ {2}fun (on\w+)\(/gm),
    (match) => match[1]!
  );
  expect(events).toContain('onControlsVisibleChange');
  const silent = events.filter((name) => !sources.includes(`.${name}(`));
  // AirPlay, iOS only.
  expect(silent).toEqual(['onExternalPlaybackChange']);
});

const VIEW = read('view/VideoView.kt');
const between = (from: string, to: string) => {
  const start = VIEW.indexOf(from);
  const end = VIEW.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`not found: ${from} … ${to}`);
  return VIEW.slice(start, end);
};

test('every PlayerView of a VideoView reports its controls, and a replaced one no longer does', () => {
  expect(
    between('private fun createPlayerView', 'private val layoutRunnable')
  ).toContain('setControllerVisibilityListener(');
  // surfaceType makes a new PlayerView; the old one may still hide its controls.
  const replaced = between('var surfaceType', 'var fullscreenOrientation');
  expect(
    replaced.indexOf('setControllerVisibilityListener(null')
  ).toBeGreaterThan(0);
  expect(replaced.indexOf('setControllerVisibilityListener(null')).toBeLessThan(
    replaced.indexOf('playerView.player = null')
  );
});

test('a view that goes away reports after another one could take its player', () => {
  const detached = between(
    'override fun onDetachedFromWindow',
    'override fun onAttachedToWindow'
  );
  expect(detached.indexOf('reportControlsGone(it)')).toBeGreaterThan(
    detached.indexOf('VideoManager.unregisterView(this)')
  );
  const left = between('var hybridPlayer', 'var nitroId');
  expect(left.indexOf('reportControlsGone(previous)')).toBeGreaterThan(
    left.indexOf('VideoManager.removeViewFromPlayer(this, previous)')
  );
});
