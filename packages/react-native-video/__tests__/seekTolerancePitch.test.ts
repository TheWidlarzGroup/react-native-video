import { test, expect, beforeEach } from 'bun:test';
import { player as native, resetNativeMocks } from './helpers/nativeMocks';

const { VideoPlayer } = await import('../src/core/VideoPlayer');

beforeEach(resetNativeMocks);

test('seekTolerance is forwarded to the native player and read back from it', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.seekTolerance = 'keyframe';
  expect((native.created[0] as any).seekTolerance).toBe('keyframe');
  expect(player.seekTolerance).toBe('keyframe');
  player.seekTolerance = 'exact';
  expect((native.created[0] as any).seekTolerance).toBe('exact');
});

test('seekTolerance ignores a value the native enum cannot hold', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.seekTolerance = 'keyframe';
  const g = globalThis as any;
  const dev = g.__DEV__;
  g.__DEV__ = true; // React Native defines it; the test environment does not.
  const warn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    for (const bad of ['fast', '', undefined, null, 1]) {
      player.seekTolerance = bad as any;
    }
  } finally {
    console.warn = warn;
    g.__DEV__ = dev;
  }
  expect((native.created[0] as any).seekTolerance).toBe('keyframe');
  expect(warnings.length).toBe(5);
});

test('preservesPitch is forwarded to the native player and read back from it', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.preservesPitch = false;
  expect((native.created[0] as any).preservesPitch).toBe(false);
  expect(player.preservesPitch).toBe(false);
  player.preservesPitch = true;
  expect((native.created[0] as any).preservesPitch).toBe(true);
});
