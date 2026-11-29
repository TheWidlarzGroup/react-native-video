import { VideoError } from '../types/VideoError';
import type {
  NativeThumbnailOptions,
  VideoThumbnail,
} from '../types/VideoThumbnail';

const JPEG_QUALITY = 0.8;

const fail = (reason: string) =>
  new VideoError(
    'player/thumbnail-failed',
    `Could not generate a thumbnail: ${reason}`
  );

function waitFor(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
      resolve();
    };
    const failed = () => {
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
      reject(fail(video.error?.message || `media error ${video.error?.code}`));
    };
    video.addEventListener(event, done);
    video.addEventListener('error', failed);
  });
}

/**
 * Takes frames with a separate, hidden `<video>` element and a canvas, so the visible
 * player is not seeked. The source must be playable by the browser itself and, from
 * another origin, served with CORS headers; request headers are not sent.
 */
export async function generateWebThumbnails(
  uri: string,
  times: number[],
  options?: NativeThumbnailOptions,
  onThumbnailReady?: (thumbnail: VideoThumbnail, index: number) => void
): Promise<VideoThumbnail[]> {
  const invalid = times.find((t) => !Number.isFinite(t) || t < 0);
  if (invalid !== undefined) throw fail(`Invalid time ${invalid}`);
  if (options?.maxWidth !== undefined && options.maxWidth < 1)
    throw fail('maxWidth must be at least 1');
  if (options?.maxHeight !== undefined && options.maxHeight < 1)
    throw fail('maxHeight must be at least 1');
  if (times.length === 0) return [];
  if (!uri) throw fail('the player has no source');

  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  try {
    const loaded = waitFor(video, 'loadeddata');
    video.src = uri;
    await loaded;

    const scale = Math.min(
      1,
      (options?.maxWidth ?? Infinity) / video.videoWidth,
      (options?.maxHeight ?? Infinity) / video.videoHeight
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw fail('no 2D canvas context');

    const thumbnails: VideoThumbnail[] = [];
    for (const time of times) {
      // Past the end there is no frame; take the last one, as on iOS and Android.
      const target = Number.isFinite(video.duration)
        ? Math.min(time, Math.max(0, video.duration - 0.001))
        : time;
      const seeked = waitFor(video, 'seeked');
      video.currentTime = target;
      await seeked;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      let dataUri: string;
      try {
        dataUri = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      } catch (error) {
        // A source from another origin without CORS headers taints the canvas.
        throw fail(String(error));
      }
      const thumbnail = {
        uri: dataUri,
        width: canvas.width,
        height: canvas.height,
        requestedTime: time,
        actualTime: video.currentTime,
      };
      thumbnails.push(thumbnail);
      try {
        onThumbnailReady?.(thumbnail, thumbnails.length - 1);
      } catch (error) {
        console.error('[ReactNativeVideo] onThumbnailReady threw:', error);
      }
    }
    return thumbnails;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
