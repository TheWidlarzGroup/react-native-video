import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// One source object in two players (useVideoPlayer(other.source)): the second getAsset()
// started a load of its own, and SourceLoader.begin cancelled the first player's load in flight,
// so the first initialize() ended with source/cancelled (smoke-swap-players on iOS).
// This test reads the Swift source.
const SOURCE = readFileSync(
  join(
    __dirname,
    '../ios/hybrids/VideoPlayerSource/HybridVideoPlayerSource.swift'
  ),
  'utf8'
);

const body = (signature: string) => {
  const from = SOURCE.indexOf(signature);
  expect(from).toBeGreaterThan(-1);
  return SOURCE.slice(from, SOURCE.indexOf('\n  }\n', from));
};

test('getAsset waits for a load in flight instead of starting its own', () => {
  const getAsset = body(
    'func getAsset(isCurrent: @escaping () -> Bool) async throws -> AVAsset {'
  );
  // begin() is refused while another load runs, so it cannot cancel that load.
  expect(getAsset).toContain('return existingAsset == nil && !loadInFlight');
  expect(getAsset).toContain('await waitForAssetLoad()');
});

test('every load wakes the players waiting for it, also when it fails', () => {
  const loadAsset = body('private func loadAsset(');
  expect(loadAsset).toContain('defer { finishAssetLoad() }');
});
