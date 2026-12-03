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

const DISPOSED_MESSAGE =
  'This VideoThumbnail was disposed; its image is no longer available.';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // In chunks: String.fromCharCode takes its arguments on the stack.
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * The web's {@link VideoThumbnail}: the JPEG bytes in memory, the same shape as the native
 * HybridObject. Files cannot be written from a browser, so the save methods reject.
 */
export class WebVideoThumbnail implements VideoThumbnail {
  readonly name = 'VideoThumbnail';
  private bytes: ArrayBuffer | undefined;

  constructor(
    bytes: ArrayBuffer,
    readonly width: number,
    readonly height: number,
    readonly requestedTime: number,
    readonly actualTime: number
  ) {
    this.bytes = bytes;
  }

  private data(): ArrayBuffer {
    if (!this.bytes) throw new Error(DISPOSED_MESSAGE);
    return this.bytes;
  }

  getFileData(): ArrayBuffer {
    return this.data().slice(0);
  }

  getFileDataAsync(): Promise<ArrayBuffer> {
    try {
      return Promise.resolve(this.getFileData());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  saveToFileAsync(_path: string): Promise<void> {
    return Promise.reject(
      new Error('VideoThumbnail.saveToFileAsync is not supported on web')
    );
  }

  saveToTemporaryFileAsync(): Promise<string> {
    return Promise.reject(
      new Error(
        'VideoThumbnail.saveToTemporaryFileAsync is not supported on web'
      )
    );
  }

  toDataUri(): string {
    return `data:image/jpeg;base64,${toBase64(new Uint8Array(this.data()))}`;
  }

  dispose(): void {
    this.bytes = undefined;
  }

  equals(other: unknown): boolean {
    return other === this;
  }

  toString(): string {
    return '[VideoThumbnail]';
  }
}

function toJpeg(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(fail('Could not encode the frame as JPEG'));
            return;
          }
          blob
            .arrayBuffer()
            .then(resolve, (error) => reject(fail(String(error))));
        },
        'image/jpeg',
        JPEG_QUALITY
      );
    } catch (error) {
      // A source from another origin without CORS headers taints the canvas.
      reject(fail(String(error)));
    }
  });
}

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
 * player is not seeked, and keeps each one as JPEG bytes in memory. The source must be playable by the browser itself and, from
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
      const thumbnail = new WebVideoThumbnail(
        await toJpeg(canvas),
        canvas.width,
        canvas.height,
        time,
        video.currentTime
      );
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
