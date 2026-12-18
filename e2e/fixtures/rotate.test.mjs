import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROTATIONS, rotate, rotatedName } from './rotate.mjs';

const MEDIA = join(import.meta.dir, 'media');
const clip = readFileSync(join(MEDIA, 'short.mp4'));

describe('rotated fixtures', () => {
  for (const rotation of ROTATIONS) {
    test(`${rotatedName(rotation)} is what the script writes`, () => {
      const file = readFileSync(join(MEDIA, rotatedName(rotation)));
      expect(file.equals(rotate(clip, rotation))).toBe(true);
    });

    test(`${rotation} changes nothing but the matrix of the video track`, () => {
      const out = rotate(clip, rotation);
      expect(out.length).toBe(clip.length);
      const changed = [...out.keys()].filter((i) => out[i] !== clip[i]);
      expect(changed.length).toBeGreaterThan(0);
      expect(changed.at(-1) - changed[0]).toBeLessThan(36);
    });
  }

  test('a file without a video track first is refused', () => {
    expect(() => rotate(clip.subarray(0, 203598), 90)).toThrow('no moov box');
  });
});
