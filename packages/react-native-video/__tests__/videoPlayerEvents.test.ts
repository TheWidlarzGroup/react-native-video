import { test, expect, beforeEach } from 'bun:test';
import { VideoPlayerEvents } from '../src/core/events/VideoPlayerEvents.native';
import type { VideoPlayerEventEmitterBase } from '../src/core/types/EventEmitter';
import { VideoRuntimeError } from '../src/core/types/VideoError';
import type { PlayerErrorEvent } from '../src/spec/nitro/VideoPlayerEventEmitter.nitro';

// A native emitter stand-in: keeps the listeners passed to `addOnErrorListener`, like the
// native emitters do, so a test can report an asynchronous native failure (e.g. a 404)
// the way the player does.
const nativeErrorListeners = new Set<(error: PlayerErrorEvent) => void>();
let nativeErrorSubscriptionRemoved = false;

const fakeEmitter = new Proxy(
  {
    addOnErrorListener(listener: (error: PlayerErrorEvent) => void) {
      nativeErrorListeners.add(listener);
      return {
        remove: () => {
          nativeErrorSubscriptionRemoved = true;
          nativeErrorListeners.delete(listener);
        },
      };
    },
    clearAllListeners() {
      nativeErrorListeners.clear();
    },
  },
  {
    get: (target, prop) =>
      prop in target
        ? target[prop as keyof typeof target]
        : () => ({ remove: () => {} }),
  }
) as unknown as VideoPlayerEventEmitterBase;

const reportNativeError = (error: PlayerErrorEvent) =>
  nativeErrorListeners.forEach((listener) => listener(error));

const NOT_FOUND: PlayerErrorEvent = {
  code: 'player/playback-failed',
  message: 'NSURLErrorDomain -1100: not found',
};

beforeEach(() => {
  nativeErrorListeners.clear();
  nativeErrorSubscriptionRemoved = false;
});

test('onError receives a VideoRuntimeError when the native emitter reports an async error', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  events.addEventListener('onError', (error) => received.push(error));

  reportNativeError(NOT_FOUND);

  expect(received).toHaveLength(1);
  expect(received[0]).toBeInstanceOf(VideoRuntimeError);
  const error = received[0] as VideoRuntimeError;
  expect(error.code).toBe('player/playback-failed');
  expect(error.message).toBe('NSURLErrorDomain -1100: not found');
});

test('one native error reaches each onError listener exactly once', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const first: unknown[] = [];
  const second: unknown[] = [];
  events.addEventListener('onError', (error) => first.push(error));
  events.addEventListener('onError', (error) => second.push(error));

  reportNativeError(NOT_FOUND);

  expect(first).toHaveLength(1);
  expect(second).toHaveLength(1);
});

test('removing the onError subscription removes the native listener too', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  const subscription = events.addEventListener('onError', (error) =>
    received.push(error)
  );

  reportNativeError(NOT_FOUND);
  expect(received).toHaveLength(1);

  subscription.remove();
  reportNativeError(NOT_FOUND);

  expect(received).toHaveLength(1);
  expect(nativeErrorSubscriptionRemoved).toBe(true);
});

test('a callback added twice gets one native error once, and one remove() detaches it', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  const callback = (error: unknown) => received.push(error);
  const subscription = events.addEventListener('onError', callback);
  events.addEventListener('onError', callback);

  reportNativeError(NOT_FOUND);
  expect(received).toHaveLength(1);

  subscription.remove();
  reportNativeError(NOT_FOUND);

  expect(received).toHaveLength(1);
  expect(nativeErrorListeners.size).toBe(0);
});

test('the native listener stays while another onError listener is subscribed', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const first: unknown[] = [];
  const second: unknown[] = [];
  const subscription = events.addEventListener('onError', (error) =>
    first.push(error)
  );
  events.addEventListener('onError', (error) => second.push(error));

  subscription.remove();
  reportNativeError(NOT_FOUND);

  expect(first).toHaveLength(0);
  expect(second).toHaveLength(1);
});

test('onError listeners added after clearAllEvents get native errors again', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  events.addEventListener('onError', () => {});
  events.clearAllEvents();

  const received: unknown[] = [];
  events.addEventListener('onError', (error) => received.push(error));
  reportNativeError(NOT_FOUND);

  expect(received).toHaveLength(1);
});

test('the native message reaches onError verbatim, whatever characters it has', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  events.addEventListener('onError', (error) => received.push(error));

  // The old `{%@code::message@%}` string cut the message at the first "@%}"; a struct has no such limit.
  const message = 'NSURLErrorDomain -1100: https://user@host/a.m3u8?x=a::b@%}c';
  reportNativeError({ code: 'player/playback-failed', message });

  expect(received).toHaveLength(1);
  const error = received[0] as VideoRuntimeError;
  expect(error.code).toBe('player/playback-failed');
  expect(error.message).toBe(message);
});

test('a native error without a code is reported as playback-failed, not dropped', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  events.addEventListener('onError', (error) => received.push(error));

  reportNativeError({ code: '', message: 'Response code: 404' });

  expect(received).toHaveLength(1);
  expect(received[0]).toBeInstanceOf(VideoRuntimeError);
  const error = received[0] as VideoRuntimeError;
  expect(error.code).toBe('player/playback-failed');
  expect(error.message).toBe('Response code: 404');
});

test('a native error keeps its own code instead of becoming playback-failed', () => {
  const events = new VideoPlayerEvents(fakeEmitter);
  const received: unknown[] = [];
  events.addEventListener('onError', (error) => received.push(error));

  reportNativeError({ code: 'source/invalid-uri', message: 'Invalid URI' });

  expect(received).toHaveLength(1);
  const error = received[0] as VideoRuntimeError;
  expect(error.code).toBe('source/invalid-uri');
  expect(error.message).toBe('Invalid URI');
});
