import type { VideoThumbnail } from '../types/VideoThumbnail';

/**
 * The cropped part of a source in seconds, read the way the native players read `cropStart`
 * and `cropEnd` (milliseconds): a start that is not a finite number counts as 0, negative
 * as 0; an end counts only when it is finite and after the start.
 */
export interface ThumbnailCrop {
  start: number;
  end?: number;
}

// How far before `cropEnd` a time past the end is placed, so the frame comes from inside
// the cropped part.
const CROP_END_MARGIN_SECONDS = 0.001;

export function toThumbnailCrop(
  cropStart?: number,
  cropEnd?: number
): ThumbnailCrop {
  const startMs =
    cropStart !== undefined && Number.isFinite(cropStart)
      ? Math.max(0, cropStart)
      : 0;
  const endMs =
    cropEnd !== undefined && Number.isFinite(cropEnd) && cropEnd > startMs
      ? cropEnd
      : undefined;
  return {
    start: startMs / 1000,
    end: endMs === undefined ? undefined : endMs / 1000,
  };
}

/**
 * A time as the app sees it (from `cropStart`, like `currentTime` and `seekTo`) to a time
 * in the file. Past `cropEnd` it gives the last moment of the cropped part. Invalid times
 * pass through unchanged, so the native side rejects them.
 */
export function toSourceTime(time: number, crop: ThumbnailCrop): number {
  if (!Number.isFinite(time) || time < 0) return time;
  const fileTime = crop.start + time;
  if (crop.end === undefined) return fileTime;
  return Math.min(
    fileTime,
    Math.max(crop.start, crop.end - CROP_END_MARGIN_SECONDS)
  );
}

/** A thumbnail with times in the file back to times from `cropStart`. */
export function fromSourceThumbnail(
  thumbnail: VideoThumbnail,
  requestedTime: number,
  crop: ThumbnailCrop
): VideoThumbnail {
  return {
    ...thumbnail,
    requestedTime,
    actualTime: Math.max(0, thumbnail.actualTime - crop.start),
  };
}

/** `times` from the options as a list: one number becomes a list of one, none is `[0]`. */
export function toThumbnailTimes(times?: number | number[]): number[] {
  if (times === undefined) return [0];
  return Array.isArray(times) ? times : [times];
}
