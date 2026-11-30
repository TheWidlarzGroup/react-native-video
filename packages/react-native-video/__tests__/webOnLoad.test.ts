import { test, expect } from 'bun:test';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webDOMEvents: string = '../src/core/web/webDOMEvents';
const { attachMediaInfoListeners } = await import(webDOMEvents);

function harness() {
  const video = new EventTarget() as any;
  Object.assign(video, {
    currentTime: 0,
    duration: NaN,
    readyState: 1,
    videoWidth: 640,
    videoHeight: 360,
    currentSrc: 'https://x/a.mp4',
  });
  const events: string[] = [];
  attachMediaInfoListeners(video, {} as any, (event: string, data: any) => {
    if (event === 'onLoad') {
      events.push(`onLoad ${data.duration} ${data.width}x${data.height}`);
    }
    if (event === 'onLoadStart') events.push('onLoadStart');
  });
  const fire = (event: string, duration?: number) => {
    if (duration !== undefined) video.duration = duration;
    video.dispatchEvent(new Event(event));
  };
  return { video, events, fire };
}

test('web: onLoad comes once for a source whose duration grows', () => {
  const { events, fire } = harness();
  fire('loadstart');
  fire('durationchange', 8);
  fire('durationchange', 12);
  fire('durationchange', 16);
  expect(events).toEqual(['onLoadStart', 'onLoad 8 640x360']);
});

test('web: a live stream with an infinite duration reports onLoad once', () => {
  const { events, fire } = harness();
  fire('loadstart');
  fire('durationchange', Infinity);
  fire('durationchange', 30);
  expect(events).toEqual(['onLoadStart', 'onLoad Infinity 640x360']);
});

test('web: an unknown duration does not report onLoad yet', () => {
  const { events, fire } = harness();
  fire('loadstart');
  fire('durationchange', NaN);
  fire('durationchange', 8);
  expect(events).toEqual(['onLoadStart', 'onLoad 8 640x360']);
});

test('web: a new source and a reload report onLoad again', () => {
  const { events, fire } = harness();
  fire('loadstart');
  fire('durationchange', 8);
  // The browser drops the old media first: the duration is unknown again.
  fire('durationchange', NaN);
  fire('loadstart');
  fire('durationchange', 8);
  expect(events).toEqual([
    'onLoadStart',
    'onLoad 8 640x360',
    'onLoadStart',
    'onLoad 8 640x360',
  ]);
});

test('web: onLoad waits for the size when the duration is known first', () => {
  const { video, events, fire } = harness();
  Object.assign(video, { readyState: 0, videoWidth: 0, videoHeight: 0 });
  fire('loadstart');
  fire('durationchange', 8);
  expect(events).toEqual(['onLoadStart']);
  Object.assign(video, { readyState: 1, videoWidth: 640, videoHeight: 360 });
  fire('loadedmetadata');
  fire('durationchange', 12);
  expect(events).toEqual(['onLoadStart', 'onLoad 8 640x360']);
});
