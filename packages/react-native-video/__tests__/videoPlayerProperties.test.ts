import { test, expect, beforeEach } from 'bun:test';
import { VideoRuntimeError } from '../src/core/types/VideoError';
import {
  player as native,
  platform,
  resetNativeMocks,
  sourceFactory,
} from './helpers/nativeMocks';

// What the VideoPlayer wrapper does with values before they reach the native player, and how the
// track methods report a native failure. The fake native player is a plain object, so a value the
// wrapper wrote is read back from it, and a value it ignored leaves the property as it was.

const encoded = (code: string, message: string) => `{%@${code}::${message}@%}`;

const { VideoPlayer } = await import('../src/core/VideoPlayer');
const { setAudioSessionManagementDisabled } =
  await import('../src/core/utils/playerFactory');

beforeEach(resetNativeMocks);

const make = () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const fake = native.created[native.created.length - 1] as unknown as Record<
    string,
    unknown
  >;
  return { player, fake };
};

test('volume outside 0–1 is clamped before it reaches native', () => {
  const { player, fake } = make();
  player.volume = 1.5;
  expect(fake.volume).toBe(1);
  player.volume = -0.2;
  expect(fake.volume).toBe(0);
  player.volume = 0.4;
  expect(fake.volume).toBe(0.4);
});

test('a non-finite volume or rate never reaches native', () => {
  const { player, fake } = make();
  player.volume = 0.5;
  player.rate = 2;
  for (const bad of [NaN, Infinity, -Infinity]) {
    player.volume = bad;
    player.rate = bad;
  }
  expect(fake.volume).toBe(0.5);
  expect(fake.rate).toBe(2);
});

test('rate 0 reaches native (it pauses there)', () => {
  const { player, fake } = make();
  player.rate = 0;
  expect(fake.rate).toBe(0);
});

test('currentTime ignores NaN but passes ±Infinity, which native clamps to the start or end', () => {
  const { player, fake } = make();
  player.currentTime = 3;
  player.currentTime = NaN;
  expect(fake.currentTime).toBe(3);
  player.currentTime = Infinity;
  expect(fake.currentTime).toBe(Infinity);
  player.currentTime = -Infinity;
  expect(fake.currentTime).toBe(-Infinity);
});

test('seekTo and seekBy ignore NaN and do not call native', () => {
  const { player, fake } = make();
  const calls: unknown[] = [];
  fake.seekTo = (t: number) => calls.push(['seekTo', t]);
  fake.seekBy = (t: number) => calls.push(['seekBy', t]);
  player.seekTo(NaN);
  player.seekBy(NaN);
  player.seekTo(2);
  player.seekBy(-1);
  expect(calls).toEqual([
    ['seekTo', 2],
    ['seekBy', -1],
  ]);
});

test('progressUpdateInterval keeps only a finite value above 0', () => {
  const { player, fake } = make();
  player.progressUpdateInterval = 500;
  for (const bad of [0, -100, NaN, Infinity]) {
    player.progressUpdateInterval = bad;
  }
  expect(fake.progressUpdateInterval).toBe(500);
});

for (const [method, call] of [
  ['getAvailableTextTracks', (p: any) => p.getAvailableTextTracks()],
  ['getAvailableVideoTracks', (p: any) => p.getAvailableVideoTracks()],
  ['getAvailableAudioTracks', (p: any) => p.getAvailableAudioTracks()],
] as const) {
  test(`${method}: a native failure goes to onError and returns [] when someone listens`, () => {
    const { player, fake } = make();
    fake[method] = () => {
      throw new Error(encoded('player/not-initialized', 'no item'));
    };
    const seen: string[] = [];
    player.addEventListener('onError', (e) => seen.push(e.code));
    expect(call(player)).toEqual([]);
    expect(seen).toEqual(['player/not-initialized']);
  });

  test(`${method}: a native failure throws the parsed error when nobody listens`, () => {
    const { player, fake } = make();
    fake[method] = () => {
      throw new Error(encoded('player/not-initialized', 'no item'));
    };
    expect(() => call(player)).toThrow(VideoRuntimeError);
  });
}

for (const [method, call] of [
  ['selectTextTrack', (p: any) => p.selectTextTrack(null)],
  ['selectVideoTrack', (p: any) => p.selectVideoTrack('v1')],
  ['selectAudioTrack', (p: any) => p.selectAudioTrack('a1')],
] as const) {
  test(`${method}: a native failure goes to onError when someone listens`, () => {
    const { player, fake } = make();
    fake[method] = () => {
      throw new Error(encoded('player/not-initialized', 'no item'));
    };
    const seen: string[] = [];
    player.addEventListener('onError', (e) => seen.push(e.code));
    expect(() => call(player)).not.toThrow();
    expect(seen).toEqual(['player/not-initialized']);
  });
}

test('a source the native factory rejects throws the parsed error from the constructor', () => {
  sourceFactory.throws = new Error(
    encoded('source/invalid-uri', 'not a video')
  );
  try {
    new VideoPlayer('nope');
    throw new Error('expected throw');
  } catch (e) {
    expect(e).toBeInstanceOf(VideoRuntimeError);
    expect((e as VideoRuntimeError).code).toBe('source/invalid-uri');
  }
});

test('setAudioSessionManagementDisabled does nothing outside iOS, and warns in development', () => {
  const g = globalThis as { __DEV__?: boolean };
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (message: string) => warnings.push(message);
  platform.OS = 'android';
  try {
    g.__DEV__ = false;
    // The fake factory has no such method: reaching native would throw.
    expect(() => setAudioSessionManagementDisabled(true)).not.toThrow();
    expect(warnings).toEqual([]);
    g.__DEV__ = true;
    setAudioSessionManagementDisabled(true);
    expect(warnings).toEqual([
      'setAudioSessionManagementDisabled is only supported on iOS',
    ]);
  } finally {
    console.warn = warn;
    g.__DEV__ = false;
  }
});
