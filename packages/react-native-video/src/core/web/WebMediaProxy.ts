import type { VideoStore } from './VideoStore';

/**
 * Unified read/write access to video state.
 * Reads come from the HTMLVideoElement. The video.js store, which a VideoView attaches, copies the
 * element's state only when the element's events arrive, so reading it right after a write gave
 * the old value (`player.rate = 2; player.rate` was 1), and it reports a live duration as 0.
 * Writes go through the store while one is attached, except the volume (see setVolume).
 * Shared by VideoPlayer and WebEventEmitter.
 */
export class WebMediaProxy {
  private _storeRef: WeakRef<VideoStore> | null = null;

  /** Minimum time between two onProgress events, in milliseconds. */
  progressUpdateInterval = 250;

  constructor(readonly video: HTMLVideoElement) {}

  get store(): VideoStore | null {
    const store = this._storeRef?.deref() ?? null;
    return store?.destroyed ? null : store;
  }

  setStore(store: VideoStore | null) {
    this._storeRef = store ? new WeakRef(store) : null;
  }

  // --- Read (always the element; see above) ---

  get paused() {
    return this.video.paused;
  }
  get currentTime() {
    return this.video.currentTime;
  }
  get duration() {
    return this.video.duration;
  }
  get volume() {
    return this.video.volume;
  }
  get muted() {
    return this.video.muted;
  }
  get playbackRate() {
    return this.video.playbackRate;
  }
  get error() {
    return this.video.error;
  }

  get bufferAhead(): number {
    const ranges = this.video.buffered;
    const end = ranges.length > 0 ? ranges.end(ranges.length - 1) : 0;
    return Math.max(0, end - this.currentTime);
  }

  // --- Write (route to store or video) ---

  play() {
    return (this.store ?? this.video).play();
  }

  pause() {
    (this.store ?? this.video).pause();
  }

  seek(time: number) {
    this.store ? this.store.seek(time) : (this.video.currentTime = time);
  }

  // The store's setVolume() also unmutes a muted element; on iOS and Android volume and muted are
  // independent, so the volume goes to the element directly.
  setVolume(v: number) {
    this.video.volume = v;
  }

  setPlaybackRate(v: number) {
    this.store ? this.store.setPlaybackRate(v) : (this.video.playbackRate = v);
  }

  /**
   * Stops playback and drops the media. An element that no document holds (a player without
   * a VideoView) plays on until it is stopped, and an element with a source keeps loading it.
   */
  unload() {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  loadSource(src: string) {
    this.store ? this.store.loadSource(src) : (this.video.src = src);
  }
}
