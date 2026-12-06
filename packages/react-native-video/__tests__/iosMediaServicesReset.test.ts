import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// When the media server restarts (a media services reset, also while the app is in the background),
// the audio session loses its settings and every player item dies: AVPlayerViewController then shows
// its broken-playback icon over a video that would still play (#4916). These tests read the Swift
// sources: a reset can be triggered only on a device (Settings › Developer › Reset Media Services).
const IOS = join(__dirname, '../ios');
const MANAGER = readFileSync(join(IOS, 'core/VideoManager.swift'), 'utf8');
const PLAYER = readFileSync(
  join(IOS, 'hybrids/VideoPlayer/HybridVideoPlayer.swift'),
  'utf8'
);

// The text from `start` up to the brace that closes the one opened there.
const block = (source: string, start: string) => {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  let depth = 0;
  for (let i = source.indexOf('{', from); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(from, i);
  }
  throw new Error(`not closed: ${start}`);
};

test('the manager listens for a media services reset', () => {
  expect(MANAGER).toContain(
    'AVAudioSession.mediaServicesWereResetNotification'
  );
});

test('after a reset the session is set up again before the players load again', () => {
  const reset = block(MANAGER, 'private func handleMediaServicesWereReset(');
  const session = reset.indexOf('self.updateAudioSessionConfiguration()');
  const reload = reset.indexOf('player.reloadCurrentSource()');
  expect(reset).toContain('self.isAudioSessionActive = false');
  expect(session).toBeGreaterThan(-1);
  expect(reload).toBeGreaterThan(session);
});

test('in the foreground only players that failed with a reset load again', () => {
  const foreground = block(MANAGER, 'func applicationWillEnterForeground(');
  expect(foreground).toContain('where player.failedWithMediaServicesReset');
  const failed = block(PLAYER, 'var failedWithMediaServicesReset: Bool');
  expect(failed).toContain('AVError.Code.mediaServicesWereReset.rawValue');
});

test('a reload keeps the position and plays on if it played', () => {
  const reload = block(PLAYER, 'func reloadCurrentSource()');
  expect(reload).toContain('guard playerItem != nil else { return }');
  expect(reload).toContain('setPendingSeek(position)');
  expect(reload).toContain('try await self.commitPlayerItem(loadedPlayerItem)');
  expect(reload).toContain('if wasPlaying');
});
