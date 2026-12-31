import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The lowest bitrate estimate in Media3's DefaultBandwidthMeter (2G in the slowest group of
// countries), and the part of it that AdaptiveTrackSelection uses.
const LOWEST_ESTIMATE = 290_000;
const BANDWIDTH_FRACTION = 0.7;

test('every rendition of hls-quality-low fits the lowest estimate Android starts with', () => {
  const playlist = readFileSync(
    join(import.meta.dir, 'media/hls-quality-low/index.m3u8'),
    'utf8'
  );
  const renditions = [
    ...playlist.matchAll(/:BANDWIDTH=(\d+),.*RESOLUTION=\d+x(\d+)/g),
  ].map(([, bandwidth, height]) => ({
    height: Number(height),
    bandwidth: Number(bandwidth),
  }));
  expect(renditions.map(({ height }) => height)).toEqual([360, 180, 90]);
  for (const { bandwidth } of renditions) {
    expect(bandwidth).toBeLessThan(LOWEST_ESTIMATE * BANDWIDTH_FRACTION);
  }
});
