import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// A server render (expo-router's static export, Next.js) has no window, document or
// HTMLMediaElement. The web player threw "cannot be created in SSR environment", so any screen
// with useVideoPlayer broke the render. It now gets an inert stand-in for the <video> element.
// The web sources need the DOM lib, which the test tsconfig leaves out, so the path is not a
// literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = {
  window: g.window,
  document: g.document,
  HTMLMediaElement: g.HTMLMediaElement,
};
beforeEach(() => {
  delete g.window;
  delete g.document;
  delete g.HTMLMediaElement;
});
afterEach(() => {
  Object.assign(g, saved);
});

test('web: a player can be made and read without a document', () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Clip' },
    externalSubtitles: [
      { uri: 'https://x/a.vtt', label: 'English', type: 'vtt' },
    ],
  });
  expect(player.source.uri).toBe('https://x/a.mp4');
  expect(player.status).toBe('loading');
  expect(player.isPlaying).toBe(false);
  expect(player.currentTime).toBe(0);
  expect(Number.isNaN(player.duration)).toBe(true);
  expect(player.getAvailableTextTracks()).toEqual([]);
  expect(player.getAvailableAudioTracks()).toEqual([]);
});

test('web: what a screen does with its player during a server render does not throw', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.volume = 0.5;
  player.muted = true;
  player.loop = true;
  player.rate = 1.5;
  player.showNotificationControls = true;
  player.seekTo(3);
  player.play();
  player.pause();
  player.__getEmitter().addListener('onLoad', () => {});
  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    externalSubtitles: [
      { uri: 'https://x/b.vtt', label: 'English', type: 'vtt' },
    ],
  });
  await player.preload();
  await player.replaceSourceAsync(null);
  player.release();
  expect(player.source.uri).toBe('');
});
