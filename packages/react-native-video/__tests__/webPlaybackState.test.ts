import { afterEach, beforeEach, expect, test } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the paths are not
// literals and the modules are not type-checked from here.
const webMediaProxy: string = '../src/core/web/WebMediaProxy';
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { WebMediaProxy } = await import(webMediaProxy);
const { VideoPlayer } = await import(webVideoPlayer);

const ranges = (...list: [start: number, end: number][]) => ({
  length: list.length,
  start: (i: number) => list[i]![0],
  end: (i: number) => list[i]![1],
});

const ahead = (
  currentTime: number,
  buffered: ReturnType<typeof ranges>,
  store?: unknown
) => {
  const media = new WebMediaProxy({ currentTime, buffered });
  if (store) media.setStore(store);
  return media.bufferAhead;
};

test('web: bufferDuration is what follows the position in its own range', () => {
  const afterSeeks = ranges([0, 3], [60, 70]);
  expect(ahead(1, afterSeeks)).toBe(2); // used to be 69
  expect(ahead(64, afterSeeks)).toBe(6);
  expect(ahead(30, afterSeeks)).toBe(0); // in the gap
  expect(ahead(3, afterSeeks)).toBe(0);
  expect(ahead(80, afterSeeks)).toBe(0);
  expect(ahead(0, ranges())).toBe(0);
});

test('web: media that starts a little after 0 is buffered at 0', () => {
  expect(ahead(0, ranges([0.08, 4]))).toBe(4);
});

test('web: bufferDuration does not mix a stale store with the element', () => {
  const store = { destroyed: false, currentTime: 64, buffered: [[60, 70]] };
  expect(ahead(1, ranges([0, 3], [60, 70]), store)).toBe(2);
});

const g = globalThis as any;
const saved = {
  window: g.window,
  document: g.document,
  HTMLMediaElement: g.HTMLMediaElement,
};

class FakeVideo extends EventTarget {
  HAVE_FUTURE_DATA = 3;
  readyState = 4;
  ended = false;
  paused = false;
  src = '';
  currentTime = 0;
  duration = 8;
  videoWidth = 0;
  videoHeight = 0;
  error = null;
  buffered = ranges();
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  querySelectorAll() {
    return [];
  }
  load() {}
  async play() {}
  pause() {}
  removeAttribute() {}
}

beforeEach(() => {
  g.window = {};
  g.document = { createElement: () => new FakeVideo() };
  g.HTMLMediaElement = { HAVE_NOTHING: 0, HAVE_FUTURE_DATA: 3 };
});

afterEach(() => {
  Object.assign(g, saved);
});

test('web: the end of the video is not a status change', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const { video } = player._media;
  const events: string[] = [];
  const emitter = player.__getEmitter();
  emitter.addListener('onStatusChange', (s: string) => events.push(s));
  emitter.addListener('onEnd', () => events.push('end'));
  // Chrome keeps readyState 4 at the end, the specification allows 2.
  for (const readyState of [4, 2]) {
    Object.assign(video, { ended: true, readyState });
    video.dispatchEvent(new Event('ended'));
    expect(player.status).toBe('readyToPlay');
  }
  expect(events).toEqual(['end', 'end']);
});
