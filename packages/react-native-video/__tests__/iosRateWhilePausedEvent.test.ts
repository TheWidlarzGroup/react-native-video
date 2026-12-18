import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A rate set while the player is paused, or after it has ended, does not start it (#4507), and it
// is still reported through onPlaybackRateChange, as on Android: there the setter changes the
// speed whatever the player does, and ExoPlayer reports every new speed. On iOS AVPlayer only
// keeps such a rate for play() and reports nothing, so the library does. This test reads the
// native sources: on a device it needs a paused or ended player and a rate change.
const read = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

const section = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf(to, start + from.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

test('iOS: a rate only kept for play() is reported once, when it changes', () => {
  const player = read('ios/hybrids/VideoPlayer/HybridVideoPlayer.swift');
  const setter = section(player, '  var rate: Double {', '    get {');
  const kept = setter.indexOf('} else if value != hybridPlayer.rateForPlay {');
  expect(kept).toBeGreaterThan(
    setter.indexOf('hybridPlayer.player.rate = value')
  );
  expect(setter.indexOf('onPlaybackRateChange(Double(value))')).toBeGreaterThan(
    kept
  );
  // Remembered for both branches, so a rate the player played at is not reported again.
  expect(
    setter.lastIndexOf('hybridPlayer.rateForPlay = value')
  ).toBeGreaterThan(setter.indexOf('onPlaybackRateChange(Double(value))'));
});

test('Android: a new speed is reported whether or not the player plays', () => {
  const player = read(
    'android/src/main/java/com/twg/video/hybrids/videoplayer/HybridVideoPlayer.kt'
  );
  const setter = section(
    player,
    '  override var rate: Double',
    '  private fun'
  );
  expect(setter).toContain('player.applyPlaybackSpeed(speed)');
  expect(setter).not.toContain('isPlaying');
  expect(
    section(
      player,
      'override fun onPlaybackParametersChanged(',
      'override fun onVolumeChanged('
    )
  ).toContain('eventEmitter.onPlaybackRateChange(');
});
