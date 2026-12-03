import { test, expect, beforeEach } from 'bun:test';
import { VideoRuntimeError } from '../src/core/types/VideoError';
import { player as native, resetNativeMocks } from './helpers/nativeMocks';

const encoded = (code: string, message: string) => `{%@${code}::${message}@%}`;

const { VideoPlayer } = await import('../src/core/VideoPlayer');

beforeEach(resetNativeMocks);

test('a sync method throws the parsed error when nobody listens to onError', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  native.playThrows = new Error(
    encoded('player/not-initialized', 'init first')
  );
  try {
    player.play();
    throw new Error('expected throw');
  } catch (e) {
    expect(e).toBeInstanceOf(VideoRuntimeError);
    expect((e as VideoRuntimeError).code).toBe('player/not-initialized');
  }
});

test('a sync method delivers to onError instead of throwing when a listener exists', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));
  native.playThrows = new Error(
    encoded('player/not-initialized', 'init first')
  );
  expect(() => player.play()).not.toThrow();
  expect(seen).toEqual(['player/not-initialized']);
});

test('after the last onError listener is removed, errors throw again', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const sub = player.addEventListener('onError', () => {});
  sub.remove();
  native.playThrows = new Error(encoded('player/released', 'gone'));
  expect(() => player.play()).toThrow(VideoRuntimeError);
});

test('an unparsable native error is rethrown as-is, even with an onError listener', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  let calls = 0;
  player.addEventListener('onError', () => {
    calls++;
  });
  native.playThrows = new Error('plain');
  expect(() => player.play()).toThrow('plain');
  expect(calls).toBe(0);
});

test('a rejected native promise rejects with the parsed error when nobody listens', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  native.initializeRejects = new Error(
    encoded('source/file-does-not-exist', 'missing')
  );
  const err = await player.initialize().catch((e: unknown) => e);
  expect(err).toBeInstanceOf(VideoRuntimeError);
  expect((err as VideoRuntimeError).code).toBe('source/file-does-not-exist');
});

test('a rejected native promise notifies onError and still rejects with the error', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));
  native.initializeRejects = new Error(
    encoded('source/file-does-not-exist', 'missing')
  );
  const err = await player.initialize().catch((e: unknown) => e);
  expect(seen).toEqual(['source/file-does-not-exist']);
  expect(err).toBeInstanceOf(VideoRuntimeError);
});

test('a resolved native promise resolves', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  await expect(player.initialize()).resolves.toBeUndefined();
});

test('a second release() inside the grace window does not release the native player again', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.release();
  player.release();
  expect(native.released).toBe(1);
});

test('a load superseded by a newer load rejects with player/cancelled but is not delivered to onError', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));

  let rejectFirst!: (error: unknown) => void;
  native.initializeImpl = () =>
    new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
  const first = player.initialize().catch((e: unknown) => e);

  // A newer load from JS supersedes the first one; native then cancels it.
  native.initializeImpl = null;
  await player.replaceSourceAsync('https://x/b.mp4');
  rejectFirst(
    new Error(encoded('player/cancelled', 'Operation was cancelled'))
  );

  expect(((await first) as VideoRuntimeError).code).toBe('player/cancelled');
  expect(seen).toEqual([]);
});

test('a cancellation with no newer load (the player was released) is delivered to onError', async () => {
  // Both platforms reject every load with player/cancelled once the native player has
  // been released, e.g. by replaceSourceAsync(null). Nothing superseded that load, so the
  // app must hear about it.
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));
  await player.replaceSourceAsync(null);

  native.initializeRejects = new Error(
    encoded('player/cancelled', 'Operation was cancelled')
  );
  const err = await player.initialize().catch((e: unknown) => e);
  expect((err as VideoRuntimeError).code).toBe('player/cancelled');
  expect(seen).toEqual(['player/cancelled']);
});

test('replaceSourceAsync with an invalid source notifies onError and rejects', async () => {
  // createSource throws synchronously; it must take the same path as a native rejection.
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));
  const err = await player
    .replaceSourceAsync({ uri: '' })
    .catch((e: unknown) => e);
  expect((err as VideoRuntimeError).code).toBe('source/invalid-uri');
  expect(seen).toEqual(['source/invalid-uri']);
});

test('a rejected replaceSourceAsync rejects with the parsed error', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  native.replaceSourceRejects = new Error(encoded('source/invalid-uri', 'bad'));
  const err = await player
    .replaceSourceAsync('https://x/b.mp4')
    .catch((e: unknown) => e);
  expect(err).toBeInstanceOf(VideoRuntimeError);
  expect((err as VideoRuntimeError).code).toBe('source/invalid-uri');
});

test('replaceSourceAsync(null) resolves', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  await expect(player.replaceSourceAsync(null)).resolves.toBeUndefined();
});

test('generateThumbnails passes times and options through and resolves with the thumbnails', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const thumbnails = await player.generateThumbnails({
    times: [1, 4],
    maxWidth: 160,
  });
  expect(native.thumbnailCalls).toEqual([
    { times: [1, 4], options: { maxWidth: 160 } },
  ]);
  expect(thumbnails.map((t) => t.requestedTime)).toEqual([1, 4]);
  expect([thumbnails[0]?.width, thumbnails[0]?.height]).toEqual([160, 90]);
});

test('a failed generateThumbnails rejects with the parsed error and is not delivered to onError', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const seen: string[] = [];
  player.addEventListener('onError', (e) => seen.push(e.code));
  native.thumbnailsRejects = new Error(
    encoded('player/thumbnail-failed', 'HLS has no frames to read')
  );
  const err = await player
    .generateThumbnail({ time: 1 })
    .catch((e: unknown) => e);
  expect(err).toBeInstanceOf(VideoRuntimeError);
  expect((err as VideoRuntimeError).code).toBe('player/thumbnail-failed');
  expect(seen).toEqual([]);
});

test('generateThumbnails on a cropped source asks for file times and reports times from cropStart', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    cropStart: 2000,
    cropEnd: 5000,
  });
  const thumbnails = await player.generateThumbnails({ times: [0, 1, 10] });
  expect(native.thumbnailCalls[0]?.times.map((t) => +t.toFixed(3))).toEqual([
    2, 3, 4.999,
  ]);
  // The native thumbnails report the asked times and actualTime from cropStart.
  expect(native.thumbnailCalls[0]?.options).toEqual({
    requestedTimes: [0, 1, 10],
    timeOffset: 2,
  });
  expect(thumbnails.map((t) => t.requestedTime)).toEqual([0, 1, 10]);
  expect(thumbnails.map((t) => +t.actualTime.toFixed(3))).toEqual([
    0, 1, 2.999,
  ]);
});

test('usesExternalPlaybackWhileExternalScreenIsActive is passed to the native player', () => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  const player = new VideoPlayer('https://x/a.mp4');
  const nativePlayer = native.created.at(-1) as unknown as Record<
    string,
    unknown
  >;
  player.usesExternalPlaybackWhileExternalScreenIsActive = true;
  expect(nativePlayer.usesExternalPlaybackWhileExternalScreenIsActive).toBe(
    true
  );
  expect(player.usesExternalPlaybackWhileExternalScreenIsActive).toBe(true);
  player.usesExternalPlaybackWhileExternalScreenIsActive = false;
  expect(nativePlayer.usesExternalPlaybackWhileExternalScreenIsActive).toBe(
    false
  );
});

test('generateThumbnail() with no options takes the first frame and resolves one thumbnail', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const thumbnail = await player.generateThumbnail();
  expect(native.thumbnailCalls).toEqual([{ times: [0], options: {} }]);
  expect(Array.isArray(thumbnail)).toBe(false);
  expect(thumbnail.requestedTime).toBe(0);
});

test('generateThumbnail({ time }) sends one time with the size options', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    cropStart: 2000,
  });
  const thumbnail = await player.generateThumbnail({
    time: 3,
    maxHeight: 90,
    exact: false,
  });
  expect(native.thumbnailCalls).toEqual([
    {
      times: [5],
      options: {
        maxHeight: 90,
        exact: false,
        requestedTimes: [3],
        timeOffset: 2,
      },
    },
  ]);
  expect([thumbnail.requestedTime, thumbnail.actualTime]).toEqual([3, 3]);
});

test('generateThumbnails with one time still resolves an array', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const thumbnails = await player.generateThumbnails({ times: [3] });
  expect(thumbnails.map((t) => t.requestedTime)).toEqual([3]);
});

// Type checks (run by `tsc -p tsconfig.test.json`): the result follows the method.
async function typeChecks(player: InstanceType<typeof VideoPlayer>) {
  const one: { toDataUri(): string; dispose(): void } =
    await player.generateThumbnail();
  const many: { getFileDataAsync(): Promise<ArrayBuffer> }[] =
    await player.generateThumbnails({
      times: [1],
    });
  // @ts-expect-error a thumbnail has no uri: it is held in memory
  const noUri: string = one.uri;
  // @ts-expect-error generateThumbnail resolves one thumbnail, not an array
  const notMany: unknown[] = await player.generateThumbnail({ time: 1 });
  // @ts-expect-error generateThumbnails needs times
  await player.generateThumbnails({});
  // @ts-expect-error times is a list
  await player.generateThumbnails({ times: 1 });
  // @ts-expect-error onThumbnailReady belongs to generateThumbnails only
  await player.generateThumbnail({ onThumbnailReady: () => {} });
  return [one, many, notMany, noUri];
}
void typeChecks;

test('a failed generateThumbnails does not touch the player: no onError, no status change', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const errors: string[] = [];
  const statuses: string[] = [];
  player.addEventListener('onError', (e) => errors.push(e.code));
  player.addEventListener('onStatusChange', (s) => statuses.push(s));
  native.thumbnailsRejects = new Error(
    encoded('player/thumbnail-failed', 'no frame')
  );
  await player.generateThumbnails({ times: [1, 2] }).catch(() => {});
  await player.generateThumbnail().catch(() => {});
  expect(errors).toEqual([]);
  expect(statuses).toEqual([]);
});

test('onThumbnailReady gets every thumbnail with its index in times, crop applied; exact passes through', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    cropStart: 2000,
    cropEnd: 5000,
  });
  const seen: [number, number, number][] = [];
  const all = await player.generateThumbnails({
    times: [0, 1, 2],
    exact: false,
    onThumbnailReady: (t, index) =>
      seen.push([index, t.requestedTime, +t.actualTime.toFixed(3)]),
  });
  expect(native.thumbnailCalls[0]?.options).toEqual({
    exact: false,
    requestedTimes: [0, 1, 2],
    timeOffset: 2,
  });
  expect(seen.sort((a, b) => a[0] - b[0])).toEqual([
    [0, 0, 0],
    [1, 1, 1],
    [2, 2, 2],
  ]);
  expect(all.length).toBe(3);
});

test('a throwing onThumbnailReady does not fail the promise', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const original = console.error;
  console.error = () => {};
  try {
    const all = await player.generateThumbnails({
      times: [1, 2],
      onThumbnailReady: () => {
        throw new Error('app bug');
      },
    });
    expect(all.length).toBe(2);
  } finally {
    console.error = original;
  }
});
