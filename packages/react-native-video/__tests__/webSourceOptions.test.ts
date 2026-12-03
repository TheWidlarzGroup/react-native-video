import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// Source options on web as documented today (web-support.mdx, "Known limitations"):
// cropStart and cropEnd are ignored (no seek to cropStart, no clamp at cropEnd, the duration is
// the file's), while startPosition is applied. onLoadStart reports every source as 'network'.
// The web sources need the DOM lib, which the test tsconfig leaves out, so the paths are not
// literals.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  networkState = 0;
  preload = '';
  currentTime = 0;
  duration = 8;
  videoWidth = 640;
  videoHeight = 360;
  currentSrc = '';
  buffered = { length: 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  src = '';
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  querySelectorAll() {
    return [];
  }
  appendChild() {}
  pause() {}
  load() {}
}

let video: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = {
    createElement: (tag: string) =>
      tag === 'video' ? (video = new FakeVideo()) : {},
  };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('web: cropStart and cropEnd are ignored, startPosition is applied', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    cropStart: 2000,
    cropEnd: 5000,
  });
  await tick();
  video.readyState = 1;
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(0);
  expect(player.duration).toBe(8);
  player.currentTime = 7;
  expect(video.currentTime).toBe(7);

  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    cropStart: 2000,
    startPosition: 3000,
  });
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(3);
});

test('web: onLoadStart reports the source as network, also for a relative or blob uri', async () => {
  const player = new VideoPlayer('/local.mp4');
  const types: string[] = [];
  player
    .__getEmitter()
    .addListener('onLoadStart', (e: { sourceType: string }) =>
      types.push(e.sourceType)
    );
  await tick();
  video.currentSrc = '/local.mp4';
  video.dispatchEvent(new Event('loadstart'));
  await player.replaceSourceAsync({ uri: 'blob:https://x/123' });
  video.currentSrc = 'blob:https://x/123';
  video.dispatchEvent(new Event('loadstart'));
  expect(types).toEqual(['network', 'network']);
});
