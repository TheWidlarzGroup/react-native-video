import { test, expect, beforeEach, afterEach } from 'bun:test';
import { player as native, resetNativeMocks } from './helpers/nativeMocks';

const { VideoPlayer } = await import('../src/core/VideoPlayer');
const { clampSeekTime } = await import('../src/core/utils/numericInput');

const g = globalThis as { __DEV__?: boolean };
let warnings: string[] = [];
const realWarn = console.warn;

beforeEach(() => {
  resetNativeMocks();
  warnings = [];
  console.warn = (message: string) => warnings.push(message);
});
afterEach(() => {
  console.warn = realWarn;
  g.__DEV__ = false;
});

function setup() {
  const player = new VideoPlayer('https://x/a.mp4');
  const fake = native.created[0] as any;
  const seeks: string[] = [];
  fake.seekTo = (t: number) => seeks.push(`to ${t}`);
  fake.seekBy = (t: number) => seeks.push(`by ${t}`);
  return { player, fake, seeks };
}

test('rate: NaN and ±Infinity never reach the native player', () => {
  const { player, fake } = setup();
  player.rate = 1.5;
  for (const bad of [NaN, Infinity, -Infinity]) player.rate = bad;
  expect(fake.rate).toBe(1.5);
});

test('rate: 0 still reaches the native player (it pauses)', () => {
  const { player, fake } = setup();
  player.rate = 0;
  expect(fake.rate).toBe(0);
});

test('volume: non-finite values are ignored, finite ones clamped to 0-1', () => {
  const { player, fake } = setup();
  player.volume = 0.4;
  for (const bad of [NaN, Infinity, -Infinity]) player.volume = bad;
  expect(fake.volume).toBe(0.4);
  player.volume = 2;
  expect(fake.volume).toBe(1);
  player.volume = -0.5;
  expect(fake.volume).toBe(0);
});

test('currentTime: NaN is ignored, ±Infinity reach native to be clamped there', () => {
  const { player, fake } = setup();
  player.currentTime = 3;
  player.currentTime = NaN;
  expect(fake.currentTime).toBe(3);
  player.currentTime = Infinity;
  expect(fake.currentTime).toBe(Infinity);
  player.currentTime = -Infinity;
  expect(fake.currentTime).toBe(-Infinity);
});

test('seekTo and seekBy: NaN is ignored, other values are forwarded', () => {
  const { player, seeks } = setup();
  player.seekTo(NaN);
  player.seekBy(NaN);
  player.seekTo(2);
  player.seekBy(-1);
  player.seekTo(Infinity);
  expect(seeks).toEqual(['to 2', 'by -1', 'to Infinity']);
});

test('an ignored value warns in development only', () => {
  const { player } = setup();
  g.__DEV__ = false;
  player.rate = NaN;
  expect(warnings).toEqual([]);
  g.__DEV__ = true;
  player.rate = NaN;
  player.seekTo(NaN);
  expect(warnings.length).toBe(2);
  expect(warnings[0]).toContain('rate = NaN was ignored');
  expect(warnings[1]).toContain(
    'seekTo = NaN was ignored, a time must be a number'
  );
});

test('web seek clamp: within 0..duration, no position for +Infinity with no duration', () => {
  expect(clampSeekTime(5, 8)).toBe(5);
  expect(clampSeekTime(100, 8)).toBe(8);
  expect(clampSeekTime(-3, 8)).toBe(0);
  expect(clampSeekTime(Infinity, 8)).toBe(8);
  expect(clampSeekTime(-Infinity, 8)).toBe(0);
  expect(clampSeekTime(100, NaN)).toBe(100);
  expect(clampSeekTime(Infinity, NaN)).toBeNull();
});

test('web seek clamp: duration 0 (no metadata yet) is no end, so the seek is kept', () => {
  expect(clampSeekTime(5, 0)).toBe(5);
  expect(clampSeekTime(-1, 0)).toBe(0);
  expect(clampSeekTime(Infinity, 0)).toBeNull();
});

test('web seek clamp: live (duration Infinity) clamps only the start', () => {
  expect(clampSeekTime(1.5, Infinity)).toBe(1.5);
  expect(clampSeekTime(42 + 2, Infinity)).toBe(44); // seekBy(2) from 42 s
  expect(clampSeekTime(-3, Infinity)).toBe(0);
  expect(clampSeekTime(Infinity, Infinity)).toBeNull();
});
