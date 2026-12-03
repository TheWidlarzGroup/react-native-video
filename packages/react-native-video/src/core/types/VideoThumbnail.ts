import type { VideoThumbnail } from '../../spec/nitro/VideoThumbnail.nitro';

/**
 * Size and precision, shared by {@link VideoPlayerBase.generateThumbnail} and
 * {@link VideoPlayerBase.generateThumbnails}. A thumbnail keeps the aspect ratio of the
 * video and is scaled down until it fits both limits; it is never scaled up. Without limits
 * a thumbnail has the video's full size: set `maxWidth` for seek-bar previews, which makes
 * them faster and smaller in memory.
 */
export interface ThumbnailSizeOptions {
  /** Largest width of a thumbnail, in pixels. */
  maxWidth?: number;
  /** Largest height of a thumbnail, in pixels. */
  maxHeight?: number;
  /**
   * `true`: the frame at the time, decoded exactly. `false`: the nearest keyframe, which is
   * much faster on long videos with keyframes far apart (`actualTime` tells which frame it
   * is), and good enough for a seek-bar preview.
   * @default true
   */
  exact?: boolean;
}

/** Options for {@link VideoPlayerBase.generateThumbnail}: one frame. */
export interface ThumbnailOptions extends ThumbnailSizeOptions {
  /**
   * The time in seconds to take the frame at. A time at or past the end gives the last
   * frame.
   * @default 0 (the first frame)
   */
  time?: number;
}

/** Options for {@link VideoPlayerBase.generateThumbnails}: many frames. */
export interface ThumbnailsOptions extends ThumbnailSizeOptions {
  /**
   * The times in seconds to take frames at. One thumbnail per time, in the same order. A
   * time at or past the end gives the last frame.
   */
  times: number[];
  /**
   * Called with each thumbnail as soon as it is ready, so a seek bar can fill while the
   * rest is still being made. Calls come in the order frames finish, which is not always
   * the order of `times`: `index` is the position in `times`. The promise still resolves
   * with the whole array.
   */
  onThumbnailReady?: (thumbnail: VideoThumbnail, index: number) => void;
}

/**
 * The options as the native players take them (`times` and the callback are passed
 * separately).
 * @internal
 */
export interface NativeThumbnailOptions {
  maxWidth?: number;
  maxHeight?: number;
  exact?: boolean;
  /**
   * On a cropped source: the times to report as `requestedTime`, one per time (the times
   * the app asked for, before `cropStart` was added).
   */
  requestedTimes?: number[];
  /** On a cropped source: seconds subtracted from `actualTime` (`cropStart`). */
  timeOffset?: number;
}

export type { VideoThumbnail } from '../../spec/nitro/VideoThumbnail.nitro';
