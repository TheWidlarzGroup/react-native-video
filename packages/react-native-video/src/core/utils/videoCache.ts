import { Image } from 'react-native';
import { NitroModules } from 'react-native-nitro-modules';
import type { VideoCacheManager } from '../../spec/nitro/VideoCacheManager.nitro';
import type { VideoConfig, VideoSource } from '../types/VideoConfig';

// Created on first use, so an app that never manages the cache never creates it.
let manager: VideoCacheManager | undefined;
const getManager = () =>
  (manager ??=
    NitroModules.createHybridObject<VideoCacheManager>('VideoCacheManager'));

/**
 * Sets the size limit of the cache used by sources with `shouldCache`, in bytes, and evicts
 * the least recently used files above it right away. Files that a player is reading or
 * downloading at that moment stay until they are free and are evicted on a later trim.
 *
 * The limit is not stored: call this when the app starts. Until then the limit is 500 MB.
 * `0` keeps nothing on disk. Calling it while players exist is fine.
 *
 * @param bytes - The new limit in bytes, a finite number of at least 0.
 * @throws {RangeError} when `bytes` is negative, `NaN` or infinite (the promise rejects).
 * @platform android, ios (a no-op on web)
 *
 * @example
 * ```ts
 * await setVideoCacheSizeAsync(200 * 1024 * 1024); // 200 MB
 * ```
 */
export const setVideoCacheSizeAsync = async (bytes: number): Promise<void> => {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError(
      `RNV: the video cache size must be a finite number of bytes, at least 0 (got ${String(bytes)}).`
    );
  }
  await getManager().setMaxSize(Math.floor(bytes));
};

/**
 * The bytes the video cache holds on disk: finished files and parts of files that were
 * played only partly. The disk is read off the JS thread.
 *
 * @returns The size in bytes. Always `0` on web.
 * @platform android, ios
 *
 * @example
 * ```ts
 * const bytes = await getVideoCacheSizeAsync();
 * console.log(`${(bytes / 1024 / 1024).toFixed(1)} MB`);
 * ```
 */
export const getVideoCacheSizeAsync = (): Promise<number> =>
  getManager().getSize();

/**
 * Removes every file from the video cache except those a player is reading or downloading
 * right now. It never fails because players exist: the files they use stay and are evicted
 * later like any other file. To empty the cache completely, release the players first.
 *
 * @platform android, ios (a no-op on web)
 */
export const clearVideoCacheAsync = (): Promise<void> => getManager().clear();

/**
 * Removes the cached file of one source, for example a video the user deleted or one whose
 * token expired. The file is found the same way playback finds it: by `uri` and `headers`.
 * A string is a `uri` without headers.
 *
 * @param source - The source as it was given to the player (`VideoConfig`), or its `uri`.
 * @returns `true` when a file was removed. `false` when nothing was cached for the source, or
 * when a player is reading or downloading it right now (the file then stays). Always `false`
 * on web.
 * @platform android, ios
 *
 * @example
 * ```ts
 * await removeFromVideoCacheAsync({
 *   uri: 'https://example.com/video.mp4',
 *   headers: { Authorization: `Bearer ${token}` },
 * });
 * ```
 */
export const removeFromVideoCacheAsync = async (
  source: VideoConfig | VideoSource
): Promise<boolean> => {
  const config = typeof source === 'object' ? source : { uri: source };
  const uri =
    typeof config?.uri === 'number'
      ? Image.resolveAssetSource(config.uri)?.uri
      : config?.uri;
  if (typeof uri !== 'string' || uri.length === 0) {
    return false;
  }
  return getManager().remove(uri, config.headers);
};
