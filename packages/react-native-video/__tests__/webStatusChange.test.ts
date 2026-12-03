import { test, expect } from 'bun:test';

// On web onStatusChange went out on every `canplay` and `waiting`, so each seek repeated
// `readyToPlay`, and a new load had no `loading`. iOS and Android report a status only when it
// changes, and `loading` when a load starts. The web sources need the DOM lib, which the test
// tsconfig leaves out, so the paths are not literals.
const emitterPath: string = '../src/core/web/WebEventEmitter';
const proxyPath: string = '../src/core/web/WebMediaProxy';
const { WebEventEmitter } = await import(emitterPath);
const { WebMediaProxy } = await import(proxyPath);

function harness() {
  const video = new EventTarget() as any;
  Object.assign(video, {
    paused: true,
    currentTime: 0,
    duration: 8,
    readyState: 4,
    HAVE_FUTURE_DATA: 3,
    videoWidth: 640,
    videoHeight: 360,
    currentSrc: 'https://x/a.mp4',
    buffered: { length: 0, end: () => 0 },
    textTracks: Object.assign(new EventTarget(), { length: 0 }),
  });
  const emitter = new WebEventEmitter(new WebMediaProxy(video));
  const statuses: string[] = [];
  const buffers: boolean[] = [];
  emitter.addListener('onStatusChange', (s: string) => statuses.push(s));
  emitter.addListener('onBuffer', (b: boolean) => buffers.push(b));
  const fire = (...events: string[]) =>
    events.forEach((e) => video.dispatchEvent(new Event(e)));
  return { statuses, buffers, fire };
}

test('web: a load reports loading, then readyToPlay once; seeks repeat nothing', () => {
  const { statuses, fire } = harness();
  fire('loadstart', 'canplay');
  // Three seeks on a paused player: the element fires canplay after each one.
  fire('seeking', 'seeked', 'canplay', 'seeking', 'seeked', 'canplay');
  expect(statuses).toEqual(['loading', 'readyToPlay']);
});

test('web: a stall and a new load each report loading again', () => {
  const { statuses, fire } = harness();
  fire('loadstart', 'canplay', 'waiting', 'canplay', 'loadstart', 'canplay');
  expect(statuses).toEqual([
    'loading',
    'readyToPlay',
    'loading',
    'readyToPlay',
    'loading',
    'readyToPlay',
  ]);
});

test('web: onBuffer is left as it was (only the status is deduplicated)', () => {
  const { buffers, fire } = harness();
  fire('canplay', 'canplay');
  expect(buffers).toEqual([false, false]);
});

test('web: loading comes right after onLoadStart, as on iOS and Android', () => {
  const video = new EventTarget() as any;
  Object.assign(video, {
    paused: true,
    readyState: 0,
    currentSrc: 'https://x/a.mp4',
    buffered: { length: 0, end: () => 0 },
    textTracks: Object.assign(new EventTarget(), { length: 0 }),
  });
  const emitter = new WebEventEmitter(new WebMediaProxy(video));
  const order: string[] = [];
  emitter.addListener('onLoadStart', () => order.push('onLoadStart'));
  emitter.addListener('onStatusChange', (s: string) => order.push(s));
  video.dispatchEvent(new Event('loadstart'));
  expect(order).toEqual(['onLoadStart', 'loading']);
});

test('web: unloading the source (replaceSourceAsync(null)) reports idle, as iOS and Android do', () => {
  const video = new EventTarget() as any;
  Object.assign(video, {
    paused: true,
    readyState: 4,
    src: 'https://x/a.mp4',
    currentSrc: 'https://x/a.mp4',
    buffered: { length: 0, end: () => 0 },
    textTracks: Object.assign(new EventTarget(), { length: 0 }),
  });
  const emitter = new WebEventEmitter(new WebMediaProxy(video));
  const statuses: string[] = [];
  emitter.addListener('onStatusChange', (s: string) => statuses.push(s));
  const fire = (e: string) => video.dispatchEvent(new Event(e));
  fire('loadstart');
  fire('canplay');
  // A new source: the element empties with the new src already set, then loads it.
  video.src = 'https://x/b.mp4';
  fire('emptied');
  fire('loadstart');
  fire('canplay');
  // Unloading: no src, emptied, no loadstart.
  video.src = '';
  fire('emptied');
  fire('emptied');
  expect(statuses).toEqual([
    'loading',
    'readyToPlay',
    'loading',
    'readyToPlay',
    'idle',
  ]);
});
