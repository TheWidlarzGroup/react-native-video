import { Image } from 'react-native';
import { NitroModules } from 'react-native-nitro-modules';
import type { VideoCacheManager } from '../../spec/nitro/VideoCacheManager.nitro';
import type { VideoConfig, VideoSource } from '../types/VideoConfig';
import { toVideoCacheSizeBytes } from './videoCacheSize';

// Created on first use, so an app that never manages the cache never creates it.
let manager: VideoCacheManager | undefined;
const getManager = () =>
  (manager ??=
    NitroModules.createHybridObject<VideoCacheManager>('VideoCacheManager'));

/**
 * Sets the size limit of the `shouldCache` cache, in bytes, and evicts the least recently
 * used files above it right away. `0` keeps nothing on disk.
 *
 * The limit is not stored, and it is 100 MB until you call this. Call it at every app start,
 * before the first player with `shouldCache` is created: the cache is trimmed to the limit of
 * the moment it is first used, so a larger limit set later finds older files already gone.
 * Calling it while players exist is fine.
 *
 * Files in use: on iOS they stay and are evicted once they are free. On Android they are
 * evicted too; playback goes on and loads what it has not read yet from the network. The
 * cache can be over the limit for a while during a download (see
 * {@link getVideoCacheSizeAsync}).
 *
 * @param bytes - The limit in bytes, a finite number of at least 0.
 * @throws {RangeError} when `bytes` is negative, `NaN` or infinite (the promise rejects), on
 * every platform.
 * @platform android, ios (does nothing on web)
 *
 * @example
 * ```ts
 * // In the entry file: no need to await, the limit applies at the call.
 * setVideoCacheSizeAsync(200 * 1024 * 1024).catch(console.warn); // 200 MB
 * ```
 */
export const setVideoCacheSizeAsync = async (bytes: number): Promise<void> => {
  await getManager().setMaxSize(toVideoCacheSizeBytes(bytes));
};

/**
 * The bytes the `shouldCache` cache takes on disk, including files that were only partly
 * played. The disk is read off the JS thread.
 *
 * A file that is downloading counts differently per platform. On iOS its bytes count as they
 * arrive, and it is not evicted until it is free, so the cache can be over the limit while it
 * downloads. On Android it is written in parts of up to 5 MiB, and a part counts (in the size
 * and against the limit) only once it is written: during a download the size can read lower
 * than what is on disk, and the cache can be over the limit by up to 5 MiB per download.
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
 * Removes every file of the `shouldCache` cache that is not in use. It never fails because
 * players exist: files in use stay and are evicted later like any other file. To empty the
 * cache completely, release the players first.
 *
 * In use means:
 * - iOS: for as long as a player holds the source (until it is released or its source is
 *   replaced), playing or not.
 * - Android: only while the file is being read or downloaded. A paused player that has
 *   buffered the whole file is not reading it, so its file is removed; playback goes on from
 *   the buffer, and a seek outside the buffer downloads the file again.
 *
 * @platform android, ios (does nothing on web)
 */
export const clearVideoCacheAsync = async (): Promise<void> =>
  getManager().clear();

/**
 * Removes the cached file of one source, for example a video the user deleted or one whose
 * token expired. The file is found the way playback finds it: by `uri` and `headers`.
 *
 * @param source - The source as you gave it to the player, or its `uri` (a string is a `uri`
 * without headers).
 * @returns `true` when a file was removed. `false` when nothing was cached for the source or
 * its file is in use (it then stays; see {@link clearVideoCacheAsync} for what in use means
 * per platform). Always `false` on web.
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
