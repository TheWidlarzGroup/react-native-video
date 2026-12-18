import type { VideoInformation } from '../types/VideoInformation';
import type { VideoOrientation } from '../types/VideoOrientation';

/** The names iOS and Android use for a video that is not rotated. */
function orientationOf(width: number, height: number): VideoOrientation {
  if (width <= 0 || height <= 0) return 'unknown';
  if (width === height) return 'square';
  return width > height ? 'landscape-right' : 'portrait';
}

/** What the element knows about its source. The size and the duration come with the metadata. */
export function videoInformation(video: HTMLVideoElement): VideoInformation {
  return {
    bitrate: NaN,
    width: video.videoWidth,
    height: video.videoHeight,
    duration: video.duration || NaN,
    fileSize: -1n,
    isHDR: false,
    isLive: video.duration === Infinity,
    orientation: orientationOf(video.videoWidth, video.videoHeight),
  };
}
