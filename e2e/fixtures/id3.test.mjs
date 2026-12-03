import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addId3, id3Files, id3Tag } from './id3.mjs';

const media = join(import.meta.dir, 'media');

describe('id3', () => {
  test('a tag holds its frames in UTF-8', () => {
    expect(id3Tag([['TXXX', 'a']]).toString('latin1')).toBe(
      'ID3\x04\x00\x00\x00\x00\x00\x10TXXX\x00\x00\x00\x06\x00\x00\x03e2e\x00a'
    );
  });

  test('the committed segments are what the script writes', () => {
    for (const [name, content] of id3Files(media)) {
      expect(content.equals(readFileSync(join(media, 'hls-id3', name)))).toBe(true);
    }
  });

  test('only adds packets: video and audio stay as they are', () => {
    const source = readFileSync(join(media, 'hls/seg_000.ts'));
    const result = addId3(source, [{ at: 1, frames: [['TXXX', 'a']] }], 0);
    expect(result.length).toBe(source.length + 188);
    const pid = (data, at) => ((data[at + 1] & 0x1f) << 8) | data[at + 2];
    const other = (data) => {
      const packets = [];
      for (let at = 0; at < data.length; at += 188) {
        if (![0x1000, 0x102].includes(pid(data, at))) packets.push(data.subarray(at, at + 188));
      }
      return Buffer.concat(packets);
    };
    expect(other(result).equals(other(source))).toBe(true);
  });

  test('a tag comes at its time, after the first audio or video of the segment', () => {
    for (const [name, content] of id3Files(media)) {
      if (!name.endsWith('.ts')) continue;
      let before = 0;
      let tags = 0;
      for (let at = 0; at < content.length; at += 188) {
        const pid = ((content[at + 1] & 0x1f) << 8) | content[at + 2];
        if (pid === 0x102) {
          tags += 1;
          expect(before).toBeGreaterThan(10);
        } else if (content[at + 1] & 0x40 && [0x100, 0x101].includes(pid)) before += 1;
      }
      expect(tags).toBe(name === 'seg_003.ts' ? 0 : 1);
    }
  });

  test('a tag outside its segment is refused', () => {
    const source = readFileSync(join(media, 'hls/seg_000.ts'));
    expect(() => addId3(source, [{ at: 7, frames: [['TXXX', 'a']] }], 0)).toThrow('inside');
  });

  test('a tag that needs a second packet is refused', () => {
    const source = readFileSync(join(media, 'hls/seg_000.ts'));
    expect(() => addId3(source, [{ at: 1, frames: [['TXXX', 'a'.repeat(200)]] }], 0)).toThrow('fit');
  });
});
