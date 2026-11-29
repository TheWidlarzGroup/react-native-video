import { expect, test } from 'bun:test';
import {
  toThumbnailTimes,
  fromSourceThumbnail,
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

test('results are reported from cropStart again, with the time that was asked for', () => {
  const crop = toThumbnailCrop(5000, 15000);
  const back = fromSourceThumbnail(
    {
      uri: 'file:///t.jpg',
      width: 160,
      height: 90,
      requestedTime: 14.999,
      actualTime: 14.966,
    },
    100,
    crop
  );
  expect(back.requestedTime).toBe(100);
  expect(+back.actualTime.toFixed(6)).toBe(9.966);
  expect(
    fromSourceThumbnail(
      { uri: 'u', width: 1, height: 1, requestedTime: 5, actualTime: 4.98 },
      0,
      crop
    ).actualTime
  ).toBe(0);
});

test('times: none is the first frame, one number a list of one, a list stays', () => {
  expect(toThumbnailTimes()).toEqual([0]);
  expect(toThumbnailTimes(4)).toEqual([4]);
  expect(toThumbnailTimes([1, 2])).toEqual([1, 2]);
  expect(toThumbnailTimes([])).toEqual([]);
});
