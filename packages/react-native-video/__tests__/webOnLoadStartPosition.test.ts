import { test, expect, beforeEach, afterEach } from 'bun:test';

// With startPosition, iOS and Android report onLoad at the start position (the item is seeked
// before it is ready). On web onLoad said 0: the event emitter's `loadedmetadata` listener ran
// before the player's own, which applies the start. The web sources need the DOM lib, which the
// test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  networkState = 0;
  HAVE_FUTURE_DATA = 3;
  preload = '';
  currentTime = 0;
  duration = NaN;
  videoWidth = 640;
  videoHeight = 360;
  currentSrc = '';
  buffered = { length: 0, end: () => 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  src = '';
  removeAttribute() {}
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

const metadata = (event: 'durationchange' | 'loadedmetadata') => {
  video.readyState = 1;
  video.duration = 8;
  video.dispatchEvent(new Event(event));
};

for (const first of ['loadedmetadata', 'durationchange'] as const) {
  test(`web: onLoad reports the startPosition (metadata first seen on ${first})`, async () => {
    const player = new VideoPlayer({
      uri: 'https://x/a.mp4',
      startPosition: 3000,
    });
    const loads: number[] = [];
    player
      .__getEmitter()
      .addListener('onLoad', (e: { currentTime: number }) =>
        loads.push(e.currentTime)
      );
    await new Promise((resolve) => setTimeout(resolve, 0));
    metadata(first);
    expect(loads).toEqual([3]);
    expect(video.currentTime).toBe(3);
  });
}

test('web: without startPosition onLoad reports 0', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const loads: number[] = [];
  player
    .__getEmitter()
    .addListener('onLoad', (e: { currentTime: number }) =>
      loads.push(e.currentTime)
    );
  await new Promise((resolve) => setTimeout(resolve, 0));
  metadata('loadedmetadata');
  expect(loads).toEqual([0]);
});
