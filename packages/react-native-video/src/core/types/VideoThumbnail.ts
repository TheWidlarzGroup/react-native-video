/**
 * Options for {@link VideoPlayerBase.generateThumbnails}. A thumbnail keeps the aspect ratio
 * of the video and is scaled down until it fits both limits; it is never scaled up.
 */
export interface ThumbnailOptions {
  /**
   * The time, or times, in seconds to take frames at. One thumbnail per time, in the same
   * order. A time at or past the end gives the last frame.
   * @default 0 (the first frame)
   */
  times?: number | number[];
  /** Largest width of a thumbnail, in pixels. */
  maxWidth?: number;
  /** Largest height of a thumbnail, in pixels. */
  maxHeight?: number;
}

/**
 * The size limits as the native players take them (`times` is passed separately).
 * @internal
 */
export interface NativeThumbnailOptions {
  maxWidth?: number;
  maxHeight?: number;
}

/**
 * A frame of the video, saved as a JPEG file.
 */
export interface VideoThumbnail {
  /**
   * `file://` URI of the JPEG (a `data:` URI on the web). Use it as an `Image` source.
   * The file lives in the app's cache directory and is deleted when the player is
   * released; copy it if you need it longer.
   */
  uri: string;
  /** Width of the image, in pixels. */
  width: number;
  /** Height of the image, in pixels. */
  height: number;
  /** The time that was asked for, in seconds. */
  requestedTime: number;
  /**
   * The time of the frame that was taken, in seconds. It can differ from `requestedTime`:
   * the closest frame is used, and a time past the end gives the last frame.
   */
  actualTime: number;
}
