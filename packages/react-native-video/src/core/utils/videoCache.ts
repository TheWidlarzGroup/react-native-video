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
 * the least recently used files above it right away. On iOS files in use stay until they are
 * free. On Android they are evicted too: what plays goes on, and what it has not read yet
 * comes from the network.
 *
 * The cache can go over the limit for a while during downloads. On Android the bytes being
 * downloaded are counted only once a part of the file is written (up to 5 MiB per download);
 * on iOS a file that is still downloading is not evicted until it is free.
 *
 * The limit is not stored: call this when the app starts. Until then the limit is 500 MB.
 * `0` keeps nothing on disk. Calling it while players exist is fine, but a limit above the
 * default has to be set before the first player with `shouldCache` is created: the cache is
 * trimmed to the limit of that moment.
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
 * On Android a file that is downloading right now is counted in parts of up to 5 MiB, each
 * once it is written, so during a download the size can be lower than what is on disk (a
 * 6.7 MB file can read as 0 for the first seconds). On iOS the bytes count as they arrive.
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
export const getVideoCacheSizeAsync = async (): Promise<number> =>
  getManager().getSize();

/**
 * Removes every file from the video cache except the files in use. It never fails because
 * players exist: files in use stay and are evicted later like any other file. To empty the
 * cache completely, release the players first.
 *
 * In use means:
 * - iOS: for as long as a player holds the source (until it is released or its source is
 *   replaced), whether it plays or not.
 * - Android: only while the file is being read or downloaded. A paused player that has
 *   buffered the whole file is not reading it, so its file is removed; playback goes on from
 *   the buffer, and a seek outside the buffer downloads the file again.
 *
 * @platform android, ios (a no-op on web)
 */
export const clearVideoCacheAsync = async (): Promise<void> =>
  getManager().clear();

/**
 * Removes the cached file of one source, for example a video the user deleted or one whose
 * token expired. The file is found the same way playback finds it: by `uri` and `headers`.
 * A string is a `uri` without headers.
 *
 * @param source - The source as it was given to the player (`VideoConfig`), or its `uri`.
 * @returns `true` when a file was removed. `false` when nothing was cached for the source, or
 * when the file is in use (the file then stays; see {@link clearVideoCacheAsync} for what
 * that means per platform). Always `false` on web.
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
