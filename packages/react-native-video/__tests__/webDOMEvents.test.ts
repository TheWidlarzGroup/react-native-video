import { test, expect } from 'bun:test';

// How the web player turns <video> DOM events into the library's events (webDOMEvents.ts), on a
// fake element. The web sources need the DOM lib, which the test tsconfig leaves out, so the paths
// are not literals and the modules are not type-checked from here.
const emitterPath: string = '../src/core/web/WebEventEmitter';
const proxyPath: string = '../src/core/web/WebMediaProxy';
const { WebEventEmitter } = await import(emitterPath);
const { WebMediaProxy } = await import(proxyPath);

class FakeVideo extends EventTarget {
  HAVE_FUTURE_DATA = 3;
  readyState = 0;
  paused = true;
  currentTime = 0;
  duration = NaN;
  videoWidth = 0;
  videoHeight = 0;
  volume = 1;
  muted = false;
  playbackRate = 1;
  src = '';
  currentSrc = '';
  error: { code: number; message: string } | null = null;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

function setup() {
  const video = new FakeVideo();
  const media = new WebMediaProxy(video);
  const emitter = new WebEventEmitter(media);
  const events: [string, unknown][] = [];
  for (const name of [
    'onLoad',
    'onLoadStart',
    'onError',
    'onStatusChange',
    'onVolumeChange',
    'onProgress',
    'onSeek',
    'onEnd',
  ]) {
    emitter.addListener(name, (arg: unknown) => events.push([name, arg]));
  }
  return { video, media, emitter, events };
}

const names = (events: [string, unknown][]) => events.map(([n]) => n);

test('web: onLoad comes once per load, when the metadata and a duration are known', () => {
  const { video, events } = setup();
  video.fire('loadstart');
  video.readyState = 1;
  video.fire('loadedmetadata'); // no duration yet: not loaded
  video.duration = 8;
  video.videoWidth = 640;
  video.videoHeight = 360;
  video.fire('durationchange');
  video.fire('loadedmetadata');
  video.fire('durationchange'); // a live duration that grows: not a second load
  const loads = events.filter(([n]) => n === 'onLoad');
  expect(loads).toHaveLength(1);
  const load = loads[0]![1] as {
    duration: number;
    width: number;
    height: number;
  };
  expect([load.duration, load.width, load.height]).toEqual([8, 640, 360]);

  // A new source starts a new load
  video.fire('loadstart');
  video.fire('durationchange');
  expect(events.filter(([n]) => n === 'onLoad')).toHaveLength(2);
});

for (const [code, expected] of [
  [1, 'web/aborted'],
  [2, 'web/network'],
  [3, 'web/decode'],
  [4, 'web/unsupported-source'],
  [99, 'unknown/unknown'],
] as const) {
  test(`web: a media error ${code} is reported as ${expected}, after the error status`, () => {
    const { video, events } = setup();
    video.error = { code, message: 'boom' };
    video.fire('error');
    expect(names(events)).toEqual(['onStatusChange', 'onError']);
    expect(events[0]![1]).toBe('error');
    expect((events[1]![1] as { code: string }).code).toBe(expected);
  });
}

test('web: an error event without media error sets the status only', () => {
  const { video, events } = setup();
  const log = console.error;
  console.error = () => {};
  try {
    video.fire('error');
  } finally {
    console.error = log;
  }
  expect(names(events)).toEqual(['onStatusChange']);
});

test('web: onVolumeChange carries the element volume and muted', () => {
  const { video, events } = setup();
  video.volume = 0.3;
  video.muted = true;
  video.fire('volumechange');
  expect(events).toEqual([['onVolumeChange', { volume: 0.3, muted: true }]]);
});

test('web: onProgress is thinned to progressUpdateInterval while playing, and always sent when paused', () => {
  const { video, media, events } = setup();
  media.progressUpdateInterval = 10_000;
  video.paused = false;
  video.fire('timeupdate');
  video.fire('timeupdate'); // within the interval: dropped
  expect(events.filter(([n]) => n === 'onProgress')).toHaveLength(1);
  video.paused = true; // a paused element fires timeupdate after a seek only
  video.fire('timeupdate');
  expect(events.filter(([n]) => n === 'onProgress')).toHaveLength(2);
});

test('web: onSeek reports where the element landed', () => {
  const { video, events } = setup();
  video.currentTime = 4.5;
  video.fire('seeked');
  expect(events).toEqual([['onSeek', 4.5]]);
});

test('web: nothing is reported after destroy()', () => {
  const { video, emitter, events } = setup();
  emitter.destroy();
  video.fire('loadstart');
  video.fire('seeked');
  video.fire('volumechange');
  expect(events).toEqual([]);
});

test('web: onLoadStart carries the element source, and onReadyToDisplay comes with each first frame', () => {
  const { video, emitter, events } = setup();
  let ready = 0;
  emitter.addListener('onReadyToDisplay', () => ready++);
  video.src = 'https://x/a.mp4';
  video.currentSrc = 'https://x/a.mp4';
  video.fire('loadstart');
  const start = events.find(([n]) => n === 'onLoadStart')![1] as any;
  expect(start.sourceType).toBe('network');
  expect(start.source.uri).toBe('https://x/a.mp4');
  video.fire('loadeddata');
  video.fire('loadstart'); // a new source
  video.fire('loadeddata');
  expect(ready).toBe(2);
});

test('web: a live stream (infinite duration) still reports onLoad', () => {
  const { video, events } = setup();
  video.fire('loadstart');
  video.readyState = 1;
  video.duration = Infinity;
  video.fire('loadedmetadata');
  const load = events.find(([n]) => n === 'onLoad')?.[1] as any;
  expect(load?.duration).toBe(Infinity);
});
