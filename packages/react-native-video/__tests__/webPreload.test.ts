import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// preload() on web set `preload = 'auto'` and called video.load(), which restarts the element: the
// position goes back to 0 and playback stops. On iOS and Android preload() resolves at once when
// the source is already loading or loaded, so a playing video kept playing. The web sources need
// the DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  calls: string[] = [];
  paused = true;
  readyState = 0;
  networkState = 0;
  preload = '';
  currentTime = 0;
  buffered = { length: 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  src = '';
  removeAttribute() {}
  querySelectorAll() {
    return [];
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  load() {
    this.calls.push('load');
  }
}

let video: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = { createElement: () => (video = new FakeVideo()) };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

test('web: preload() on a playing video does not restart it', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.readyState = 4; // HAVE_ENOUGH_DATA
  video.networkState = 1; // NETWORK_IDLE
  video.paused = false;
  video.currentTime = 5;
  video.calls = [];
  await player.preload();
  expect(video.calls).toEqual([]);
  expect(video.preload).toBe('auto');
});

test('web: preload() while the source is loading leaves the load alone', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.readyState = 0;
  video.networkState = 2; // NETWORK_LOADING
  video.calls = [];
  await player.preload();
  expect(video.calls).toEqual([]);
});

test('web: preload() starts the load of a source that has not started loading', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.readyState = 0;
  video.networkState = 1; // NETWORK_IDLE, e.g. preload="none"
  video.calls = [];
  await player.preload();
  expect(video.calls).toEqual(['load']);
  expect(video.preload).toBe('auto');
});
