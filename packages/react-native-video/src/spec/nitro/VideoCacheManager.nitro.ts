import { Apple, Android, type HybridObject } from 'react-native-nitro-modules';

export * from '#nitro/VideoCacheManager';

/**
 * @internal
 * The disk cache behind `shouldCache`. Apps use the functions in `core/utils/videoCache`.
 * Every method does its disk work off the JS thread.
 */
@Apple({
  language: 'swift',
  implementation: { className: 'HybridVideoCacheManager' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridVideoCacheManager' },
})
export declare class VideoCacheManager extends HybridObject {
  constructor();

  /** Sets the size limit in bytes and evicts least recently used files above it right away. */
  setMaxSize(bytes: number): Promise<void>;
  /** The bytes the cache holds on disk. */
  getSize(): Promise<number>;
  /** Removes every file that no player is reading or writing right now. */
  clear(): Promise<void>;
  /**
   * Removes the file of one source (same key as playback: uri + headers).
   * Resolves `false` when nothing was cached for it or a player is using it.
   */
  remove(uri: string, headers?: Record<string, string>): Promise<boolean>;
}
