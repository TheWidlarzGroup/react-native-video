/**
 * @internal
 * Checks the limit passed to `setVideoCacheSizeAsync`, so every platform (web included)
 * rejects a bad value with the same `RangeError`. Returns the limit in whole bytes.
 */
export const toVideoCacheSizeBytes = (bytes: number): number => {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError(
      `RNV: the video cache size must be a finite number of bytes, at least 0 (got ${String(bytes)}).`
    );
  }
  return Math.floor(bytes);
};
