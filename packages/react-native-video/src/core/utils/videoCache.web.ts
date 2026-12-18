import type { VideoConfig, VideoSource } from '../types/VideoConfig';
import { toVideoCacheSizeBytes } from './videoCacheSize';

// The web player has no cache of its own (`shouldCache` is ignored, the browser's HTTP cache
// applies), so there is nothing to size, clear or remove.

/**
 * Nothing to limit on web. A negative, `NaN` or infinite value still rejects with the same
 * `RangeError` as on Android and iOS, so a bug shows on every platform.
 */
export const setVideoCacheSizeAsync = async (bytes: number): Promise<void> => {
  toVideoCacheSizeBytes(bytes);
};

/** Always `0` on web. */
export const getVideoCacheSizeAsync = async (): Promise<number> => 0;

/** No-op on web. */
export const clearVideoCacheAsync = async (): Promise<void> => {};

/** Always `false` on web. */
export const removeFromVideoCacheAsync = async (
  _source: VideoConfig | VideoSource
): Promise<boolean> => false;
