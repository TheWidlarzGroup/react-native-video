/**
 * A stand-in for the `<video>` element while a page renders on a server (expo-router's static
 * export, Next.js), where there is no `document`. It holds no media and does nothing. The
 * browser creates its own player, with a real element, when the page hydrates.
 */
export function createServerVideo(): HTMLVideoElement {
  const events = { addEventListener() {}, removeEventListener() {} };
  const video = {
    ...events,
    paused: true,
    ended: false,
    seeking: false,
    currentTime: 0,
    duration: NaN,
    volume: 1,
    muted: false,
    playbackRate: 1,
    loop: false,
    error: null,
    readyState: 0,
    networkState: 0,
    src: '',
    currentSrc: '',
    preload: '',
    playsInline: true,
    videoWidth: 0,
    videoHeight: 0,
    style: {},
    buffered: { length: 0, start: () => 0, end: () => 0 },
    textTracks: { ...events, length: 0 },
    isConnected: false,
    parentNode: null,
    play: () => Promise.resolve(),
    pause() {},
    load() {},
    setAttribute() {},
    removeAttribute() {},
    querySelectorAll: () => [],
    appendChild() {},
    remove() {},
  };
  return video as unknown as HTMLVideoElement;
}
