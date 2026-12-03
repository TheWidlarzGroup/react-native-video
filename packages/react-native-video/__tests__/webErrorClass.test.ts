import { test, expect } from 'bun:test';
import {
  VideoError,
  VideoRuntimeError,
  type VideoRuntimeError as RuntimeErrorType,
} from '../src/core/types/VideoError';

// onError is typed `(error: VideoRuntimeError) => void`, and docs/errors.md lists `web/*` among the
// VideoRuntimeError codes. The web player sent a plain VideoError, and the VideoRuntimeError type
// had no `web/*` codes, so `error.code === 'web/network'` did not type-check in an onError
// handler. The web sources need the DOM lib, which the test tsconfig leaves out, so the paths are
// not literals.
const emitterPath: string = '../src/core/web/WebEventEmitter';
const proxyPath: string = '../src/core/web/WebMediaProxy';
const { WebEventEmitter } = await import(emitterPath);
const { WebMediaProxy } = await import(proxyPath);

function fireMediaError(code: number) {
  const video = new EventTarget() as any;
  Object.assign(video, {
    paused: true,
    readyState: 0,
    error: { code, message: 'failed' },
    buffered: { length: 0, end: () => 0 },
    textTracks: Object.assign(new EventTarget(), { length: 0 }),
  });
  const emitter = new WebEventEmitter(new WebMediaProxy(video));
  const errors: unknown[] = [];
  emitter.addListener('onError', (e: unknown) => errors.push(e));
  video.dispatchEvent(new Event('error'));
  return errors;
}

test('web: a media error reaches onError as a VideoRuntimeError (still a VideoError)', () => {
  const [error] = fireMediaError(2);
  expect(error).toBeInstanceOf(VideoRuntimeError);
  expect(error).toBeInstanceOf(VideoError);
  expect((error as VideoRuntimeError).code).toBe('web/network');
});

test('web: every media error code maps to its web/* code', () => {
  const codes = [1, 2, 3, 4, 99].map(
    (code) => (fireMediaError(code)[0] as VideoRuntimeError).code
  );
  expect(codes).toEqual([
    'web/aborted',
    'web/network',
    'web/decode',
    'web/unsupported-source',
    'unknown/unknown',
  ]);
});

test('types: an onError handler can compare the code with a web/* code', () => {
  // Compiles only if VideoRuntimeError's code union has the web/* codes (typecheck:test).
  const isNetwork = (error: RuntimeErrorType) => error.code === 'web/network';
  expect(isNetwork(new VideoRuntimeError('web/network', 'x'))).toBe(true);
});
