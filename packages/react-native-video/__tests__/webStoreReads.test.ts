import { test, expect } from 'bun:test';

// With a VideoView mounted, WebMediaProxy read the video.js store, which copies the element's state
// only when the element's events arrive: right after `player.rate = 2` the player still said 1.
// The store's setVolume() also unmuted a muted player. Reads now come from the element, and the
// volume is written to it directly. The web sources need the DOM lib, which the test tsconfig
// leaves out, so the path is not a literal.
const proxyPath: string = '../src/core/web/WebMediaProxy';
const { WebMediaProxy } = await import(proxyPath);

const element = () => ({
  paused: true,
  currentTime: 0,
  duration: Infinity, // a live stream
  volume: 1,
  muted: false,
  playbackRate: 1,
  error: null,
  buffered: { length: 1, start: () => 0, end: () => 8 },
});

// A store as video.js keeps it: a copy of the element from the last event it handled.
const staleStore = (video: ReturnType<typeof element>) => ({
  destroyed: false,
  paused: true,
  currentTime: 0,
  duration: 0, // video.js stores a live duration as 0
  volume: 1,
  muted: false,
  playbackRate: 1,
  error: null,
  buffered: [] as [number, number][],
  calls: [] as unknown[][],
  setPlaybackRate(v: number) {
    this.calls.push(['setPlaybackRate', v]);
    video.playbackRate = v;
  },
  setVolume(v: number) {
    this.calls.push(['setVolume', v]);
    video.muted = false; // what video.js does for a volume above 0
    video.volume = v;
  },
});

test('web: with a store attached, a written value reads back at once', () => {
  const video = element();
  const media = new WebMediaProxy(video);
  media.setStore(staleStore(video));
  media.setPlaybackRate(2);
  video.paused = false;
  video.currentTime = 4;
  expect(media.playbackRate).toBe(2);
  expect(media.paused).toBe(false);
  expect(media.currentTime).toBe(4);
  expect(media.bufferAhead).toBe(4);
});

test('web: with a store attached, a live duration stays Infinity', () => {
  const video = element();
  const media = new WebMediaProxy(video);
  media.setStore(staleStore(video));
  expect(media.duration).toBe(Infinity);
});

test('web: with a store attached, setting the volume keeps the player muted', () => {
  const video = element();
  const store = staleStore(video);
  const media = new WebMediaProxy(video);
  media.setStore(store);
  video.muted = true;
  media.setVolume(0.8);
  expect(video.volume).toBe(0.8);
  expect(media.muted).toBe(true);
  expect(store.calls).toEqual([]);
});

test('web: the player reports a live duration as NaN, as on iOS', async () => {
  const playerPath: string = '../src/core/VideoPlayer.web';
  const { VideoPlayer } = await import(playerPath);
  const g = globalThis as any;
  const saved = { window: g.window, document: g.document };
  const video = Object.assign(new EventTarget(), {
    ...element(),
    readyState: 0,
    src: '',
    textTracks: Object.assign(new EventTarget(), { length: 0 }),
    removeAttribute() {},
    querySelectorAll: () => [],
    pause() {},
    load() {},
  });
  g.window = {};
  g.document = { createElement: () => video };
  try {
    const player = new VideoPlayer('https://x/live.m3u8');
    expect(Number.isNaN(player.duration)).toBe(true);
    video.duration = 12;
    expect(player.duration).toBe(12);
  } finally {
    g.window = saved.window;
    g.document = saved.document;
  }
});
