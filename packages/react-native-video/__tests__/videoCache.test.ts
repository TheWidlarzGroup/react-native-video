import { test, expect, beforeEach } from 'bun:test';
import { assets, resetNativeMocks, videoCache } from './helpers/nativeMocks';

const {
  clearVideoCacheAsync,
  getVideoCacheSizeAsync,
  removeFromVideoCacheAsync,
  setVideoCacheSizeAsync,
} = await import('../src/index');

beforeEach(resetNativeMocks);

test('the native cache manager is created once, on first use', async () => {
  expect(videoCache.created).toBe(0);
  await getVideoCacheSizeAsync();
  await clearVideoCacheAsync();
  expect(videoCache.created).toBe(1);
});

test('getVideoCacheSizeAsync resolves the native size in bytes', async () => {
  videoCache.size = 1234;
  expect(await getVideoCacheSizeAsync()).toBe(1234);
});

test('setVideoCacheSizeAsync passes whole bytes to native', async () => {
  await setVideoCacheSizeAsync(50 * 1024 * 1024);
  await setVideoCacheSizeAsync(1000.7);
  await setVideoCacheSizeAsync(0);
  expect(videoCache.calls).toEqual([
    ['setMaxSize', 50 * 1024 * 1024],
    ['setMaxSize', 1000],
    ['setMaxSize', 0],
  ]);
});

test('setVideoCacheSizeAsync rejects a negative or non-finite size before native', async () => {
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '5' as never]) {
    const error = await setVideoCacheSizeAsync(bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RangeError);
  }
  expect(videoCache.calls).toEqual([]);
});

test('clearVideoCacheAsync calls native clear', async () => {
  await clearVideoCacheAsync();
  expect(videoCache.calls).toEqual([['clear']]);
});

test('removeFromVideoCacheAsync with a string is a uri without headers', async () => {
  expect(await removeFromVideoCacheAsync('https://x/a.mp4')).toBe(true);
  expect(videoCache.calls).toEqual([['remove', 'https://x/a.mp4', undefined]]);
});

test('removeFromVideoCacheAsync with a config passes uri and headers (the playback key)', async () => {
  const headers = { Authorization: 'Bearer t' };
  await removeFromVideoCacheAsync({
    uri: 'https://x/a.mp4',
    headers,
    shouldCache: true,
  });
  expect(videoCache.calls).toEqual([['remove', 'https://x/a.mp4', headers]]);
});

test('removeFromVideoCacheAsync resolves an asset number like playback does', async () => {
  await removeFromVideoCacheAsync(42);
  expect(videoCache.calls).toEqual([
    ['remove', 'file:///asset.mp4', undefined],
  ]);
});

test('removeFromVideoCacheAsync resolves false for a source without a uri', async () => {
  assets.resolved = null;
  expect(await removeFromVideoCacheAsync(42)).toBe(false);
  expect(await removeFromVideoCacheAsync('')).toBe(false);
  expect(videoCache.calls).toEqual([]);
});

test('removeFromVideoCacheAsync resolves what native answers', async () => {
  videoCache.removed = false;
  expect(await removeFromVideoCacheAsync('https://x/a.mp4')).toBe(false);
});

test('a native call that throws rejects the promise, it does not throw', async () => {
  videoCache.throws = new Error('no native module');
  const results = await Promise.allSettled([
    setVideoCacheSizeAsync(1),
    getVideoCacheSizeAsync(),
    clearVideoCacheAsync(),
    removeFromVideoCacheAsync('https://x/a.mp4'),
  ]);
  expect(results.map((r) => r.status)).toEqual(Array(4).fill('rejected'));
});

test('web: a bad size rejects with the same RangeError as native, the rest does nothing', async () => {
  // A path in a variable: the test tsconfig leaves the .web files out.
  const webPath = '../src/core/utils/videoCache.web';
  const web = (await import(
    webPath
  )) as typeof import('../src/core/utils/videoCache');
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const onWeb = await web
      .setVideoCacheSizeAsync(bad)
      .catch((e: unknown) => e);
    const onNative = await setVideoCacheSizeAsync(bad).catch((e: unknown) => e);
    expect(onWeb).toBeInstanceOf(RangeError);
    expect((onWeb as Error).message).toBe((onNative as Error).message);
  }
  await web.setVideoCacheSizeAsync(1000);
  await web.clearVideoCacheAsync();
  expect(await web.getVideoCacheSizeAsync()).toBe(0);
  expect(await web.removeFromVideoCacheAsync('https://x/a.mp4')).toBe(false);
  expect(videoCache.calls).toEqual([]);
});
