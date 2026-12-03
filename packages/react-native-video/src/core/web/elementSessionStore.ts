import type { MediaSessionStore } from './VideoStore';

const EVENTS = [
  'play',
  'pause',
  'timeupdate',
  'ratechange',
  'durationchange',
  'seeked',
];

/**
 * The part of the video.js store the Media Session needs, read from the `<video>` element. A
 * view's store goes with the view; a player that plays on without a view keeps its Media Session
 * (the browser's media controls, a phone's lock screen) through this, as on iOS and Android.
 */
export function elementSessionStore(
  video: HTMLVideoElement
): MediaSessionStore {
  return {
    get paused() {
      return video.paused;
    },
    get currentTime() {
      return video.currentTime;
    },
    get duration() {
      return video.duration;
    },
    get playbackRate() {
      return video.playbackRate;
    },
    play: () => video.play(),
    pause: () => video.pause(),
    seek: async (time: number) => {
      video.currentTime = time;
      return time;
    },
    subscribe(callback: () => void) {
      EVENTS.forEach((event) => video.addEventListener(event, callback));
      return () =>
        EVENTS.forEach((event) => video.removeEventListener(event, callback));
    },
  };
}
