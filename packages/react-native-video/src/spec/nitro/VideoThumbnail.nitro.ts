import type { HybridObject } from 'react-native-nitro-modules';

/**
 * A frame of the video, held in memory as an encoded JPEG. Made by
 * `player.generateThumbnail()` and `player.generateThumbnails()`.
 *
 * Nothing is written to disk unless you ask for it with {@link saveToFileAsync} or
 * {@link saveToTemporaryFileAsync}. A thumbnail does not depend on the player: it stays
 * usable after the player is released.
 *
 * The memory is freed when the thumbnail is garbage-collected. When you make many or large
 * thumbnails, call `dispose()` on the ones you no longer need to free it at once; any method
 * called after that throws.
 *
 * ```tsx
 * const thumbnail = await player.generateThumbnail({ time: 10, maxWidth: 320 });
 * <Image source={{ uri: thumbnail.toDataUri() }} style={{ width: 160, height: 90 }} />
 * ```
 */
export interface VideoThumbnail extends HybridObject<{
  ios: 'swift';
  android: 'kotlin';
}> {
  /** Width of the image, in pixels. */
  readonly width: number;
  /** Height of the image, in pixels. */
  readonly height: number;
  /** The time that was asked for, in seconds. */
  readonly requestedTime: number;
  /**
   * The time of the frame that was taken, in seconds. It can differ from `requestedTime`:
   * the closest frame is used (the nearest keyframe with `exact: false`), and a time past
   * the end gives the last frame.
   */
  readonly actualTime: number;

  /**
   * The JPEG file's bytes. On Android the buffer shares the thumbnail's memory (no copy);
   * on iOS and the web it is a copy.
   */
  getFileData(): ArrayBuffer;
  /** {@link getFileData}, off the JS thread. */
  getFileDataAsync(): Promise<ArrayBuffer>;
  /**
   * Writes the JPEG to `path`: a filesystem path (not a `file://` URL) to a file that
   * does not exist yet, in a directory that does. Not supported on the web.
   */
  saveToFileAsync(path: string): Promise<void>;
  /**
   * Writes the JPEG to a new file in the app's temporary directory and resolves with its
   * filesystem path (not a `file://` URL). The system can delete temporary files at any
   * time; move the file if you need to keep it. Not supported on the web.
   */
  saveToTemporaryFileAsync(): Promise<string>;
  /**
   * The JPEG as a `data:image/jpeg;base64,…` URI, ready for `<Image source={{ uri }}>`.
   * The string is about a third larger than the JPEG: prefer `maxWidth` for many thumbnails.
   */
  toDataUri(): string;
}
