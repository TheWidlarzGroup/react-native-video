// Writes copies of short.mp4 that a player has to turn, as phones record portrait video: the
// frames stay 640x360 and the display matrix of the video track (tkhd) says how to show them.
// Only that matrix changes, so it needs no ffmpeg: `node e2e/fixtures/rotate.mjs`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROTATIONS = [90, 180];

// The matrix {a, b, u, c, d, v, x, y, w}: a turn clockwise, moved back so that the picture starts
// at 0,0. a to d, x and y are 16.16, u, v and w are 2.30.
function matrixFor(rotation, width, height) {
  const ONE = 0x10000;
  const [a, b, c, d, x, y] = {
    90: [0, ONE, -ONE, 0, height, 0],
    180: [-ONE, 0, 0, -ONE, width, height],
  }[rotation];
  return [a, b, 0, c, d, 0, x, y, 0x40000000];
}

// The offset of the first box with this name between `start` and `end`: [its payload, its end].
function findBox(file, name, start, end) {
  for (let at = start; at < end; at += file.readUInt32BE(at)) {
    if (file.toString('latin1', at + 4, at + 8) === name) {
      return [at + 8, at + file.readUInt32BE(at)];
    }
  }
  throw new Error(`no ${name} box`);
}

/** A copy of `mp4` (its video track first, as ffmpeg writes it) that is shown turned. */
export function rotate(mp4, rotation) {
  const out = Buffer.from(mp4);
  const [moov, moovEnd] = findBox(out, 'moov', 0, out.length);
  const [trak, trakEnd] = findBox(out, 'trak', moov, moovEnd);
  const [tkhd] = findBox(out, 'tkhd', trak, trakEnd);
  if (out[tkhd] !== 0) throw new Error('tkhd version 1 is not supported');
  const matrix = tkhd + 40;
  const width = out.readInt32BE(matrix + 36);
  const height = out.readInt32BE(matrix + 40);
  if (width === 0) throw new Error('the first track is not a video track');
  matrixFor(rotation, width, height).forEach((value, i) =>
    out.writeInt32BE(value, matrix + i * 4)
  );
  return out;
}

export function rotatedName(rotation) {
  return `rotated-${rotation}.mp4`;
}

if (import.meta.main) {
  const media = join(import.meta.dirname, 'media');
  const clip = readFileSync(join(media, 'short.mp4'));
  for (const rotation of ROTATIONS) {
    writeFileSync(join(media, rotatedName(rotation)), rotate(clip, rotation));
  }
}
