import type { VideoStore } from './VideoStore';

/**
 * Unified read/write access to video state.
 * Reads from video.js store when available, falls back to HTMLVideoElement.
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

  // --- Read (store preferred, video fallback) ---

  get paused() {
    return (this.store ?? this.video).paused;
  }
  get currentTime() {
    return (this.store ?? this.video).currentTime;
  }
  get duration() {
    return (this.store ?? this.video).duration;
  }
  get volume() {
    return (this.store ?? this.video).volume;
  }
  get muted() {
    return (this.store ?? this.video).muted;
  }
  get playbackRate() {
    return (this.store ?? this.video).playbackRate;
  }
  get error() {
    return (this.store ?? this.video).error;
  }

  get bufferAhead(): number {
    const store = this.store;
    let end = 0;
    if (store) {
      const ranges = store.buffered;
      if (ranges.length > 0) end = ranges[ranges.length - 1]![1];
    } else {
      const ranges = this.video.buffered;
      if (ranges.length > 0) end = ranges.end(ranges.length - 1);
    }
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

  setVolume(v: number) {
    this.store ? this.store.setVolume(v) : (this.video.volume = v);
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
