import { expect, test } from 'bun:test';
import {
  toNativeThumbnailTimes,
  toSourceTime,
  toThumbnailCrop,
} from '../src/core/utils/thumbnailCrop';

test('no crop: times are file times', () => {
  const crop = toThumbnailCrop(undefined, undefined);
  expect(crop).toEqual({ start: 0, end: undefined });
  expect([0, 4, 20].map((t) => toSourceTime(t, crop))).toEqual([0, 4, 20]);
});

test('crop values are read like the native players read them', () => {
  expect(toThumbnailCrop(-100, undefined)).toEqual({
    start: 0,
    end: undefined,
  });
  expect(toThumbnailCrop(NaN, Infinity)).toEqual({ start: 0, end: undefined });
  // An end at or before the start makes no range: no end.
  expect(toThumbnailCrop(5000, 5000)).toEqual({ start: 5, end: undefined });
  expect(toThumbnailCrop(5000, 15000)).toEqual({ start: 5, end: 15 });
});

test('times count from cropStart and stop just before cropEnd', () => {
  const crop = toThumbnailCrop(5000, 15000);
  expect(toSourceTime(0, crop)).toBe(5);
  expect(toSourceTime(4, crop)).toBe(9);
  expect(+toSourceTime(10, crop).toFixed(6)).toBe(14.999);
  expect(+toSourceTime(100, crop).toFixed(6)).toBe(14.999);
  // Invalid times pass through, so the native side rejects them.
  expect(toSourceTime(-1, crop)).toBe(-1);
});

test('the native side gets file times, the asked times and the crop start to report them back', () => {
  const native = toNativeThumbnailTimes([0, 4, 100], 5000, 15000);
  expect(native.times.map((t) => +t.toFixed(6))).toEqual([5, 9, 14.999]);
  expect(native.options).toEqual({
    requestedTimes: [0, 4, 100],
    timeOffset: 5,
  });
});

test('without a crop the times go as they are, with no extra options', () => {
  const times = [0, 4, 20];
  expect(toNativeThumbnailTimes(times, undefined, undefined)).toEqual({
    times,
    options: {},
  });
  expect(toNativeThumbnailTimes(times, -100, NaN)).toEqual({
    times,
    options: {},
  });
});
