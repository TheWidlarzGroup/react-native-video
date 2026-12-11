import type { AudioTrack } from './types/AudioTrack';
import type { IgnoreSilentSwitchMode } from './types/IgnoreSilentSwitchMode';
import type { AudioOutput } from './types/AudioOutput';
import type { MixAudioMode } from './types/MixAudioMode';
import type { TextTrack } from './types/TextTrack';
import type { VideoTrack } from './types/VideoTrack';
import type { NoAutocomplete } from './types/Utils';
import type {
  NativeVideoConfig,
  VideoConfig,
  VideoSource,
} from './types/VideoConfig';
import type { WebVideoPlayer } from './types/WebVideoPlayer';
import type { VideoPlayerSourceBase } from './types/VideoPlayerSourceBase';
import type { VideoPlayerStatus } from './types/VideoPlayerStatus';
import { VideoPlayerEvents } from './events/VideoPlayerEvents';
import { MediaSessionHandler } from './web/MediaSession';
import { videoInformation } from './web/videoInformation';
import { WebEventEmitter } from './web/WebEventEmitter';
import { WebMediaProxy } from './web/WebMediaProxy';
import {
  acceptFinite,
  acceptSeekTime,
  clampSeekTime,
  clampVolume,
  progressIntervalFor,
} from './utils/numericInput';
import type { VideoStore } from './web/VideoStore';
import { unparkVideo } from './web/parkVideo';
import { elementSessionStore } from './web/elementSessionStore';
import { createServerVideo } from './web/serverVideo';
import { trackIds } from './web/trackIds';

function setExternalSubtitles(
  video: HTMLVideoElement,
  subtitles:
    | Array<{ uri: string; language?: string; label: string }>
    | undefined
) {
  video.querySelectorAll('track').forEach((t) => t.remove());
  // On a server there is no document to make <track> elements with, and nothing to show them.
  if (typeof document === 'undefined') return;
  for (const sub of subtitles ?? []) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.src = sub.uri;
    track.srclang = sub.language ?? 'und';
    track.label = sub.label;
    video.appendChild(track);
  }
}

// HTMLMediaElement.HAVE_NOTHING and NETWORK_LOADING (the globals are not there outside a browser)
const HAVE_NOTHING = 0;
const NETWORK_LOADING = 2;

type TrackType = 'textTracks' | 'audioTracks' | 'videoTracks';

// Timed metadata (ID3, EMSG) is a text track too, but it is no subtitle: it stays out of the
// list, and turning subtitles off must not disable it, or `onTimedMetadata` stops.
const isMetadataTrack = (prop: TrackType, track: { kind?: string }) =>
  prop === 'textTracks' && track.kind === 'metadata';

/**
 * Reads tracks from HTMLVideoElement.
 * textTracks: 100% browser support. Uses .mode === "showing" for selection.
 * audioTracks/videoTracks: ~16% support (Safari only, flags in Chrome/Firefox). Uses .enabled/.selected.
 */
function getTracks(
  video: HTMLVideoElement,
  prop: TrackType
): Array<{ id: string; label: string; language?: string; selected: boolean }> {
  const tracks = (video as any)[prop];
  if (!tracks) return [];
  const ids = trackIds(tracks);
  const result = [];
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    if (isMetadataTrack(prop, t)) continue;
    const selected =
      prop === 'textTracks'
        ? t.mode === 'showing'
        : prop === 'audioTracks'
          ? t.enabled
          : t.selected;
    result.push({
      id: ids[i]!,
      label: t.label,
      language: t.language,
      selected,
    });
  }
  return result;
}

function selectTrack(
  video: HTMLVideoElement,
  prop: TrackType,
  trackId: string | null
): void {
  const tracks = (video as any)[prop];
  if (!tracks) return;
  const ids = trackIds(tracks);
  for (let i = 0; i < tracks.length; i++) {
    if (isMetadataTrack(prop, tracks[i]!)) continue;
    const id = ids[i];
    if (prop === 'textTracks') {
      tracks[i]!.mode = id === trackId ? 'showing' : 'disabled';
    } else if (prop === 'audioTracks') {
      tracks[i]!.enabled = id === trackId;
    } else {
      tracks[i]!.selected = id === trackId;
    }
  }
}

class VideoPlayer extends VideoPlayerEvents implements WebVideoPlayer {
  private _media: WebMediaProxy;
  private mediaSession: MediaSessionHandler | null = null;
  private _source: NativeVideoConfig | undefined;
  private _showNotificationControls = false;
  // A released player stays silent: nothing loads, plays or takes the Media Session again.
  private _released = false;
  // The stores of the mounted views, oldest first; the last one is used.
  private _stores: VideoStore[] = [];
  private _store: VideoStore | null = null;
  // Set by __holdPlay(): play() waits, and `wanted` is whether it was called.
  private _heldPlay: { wanted: boolean } | undefined;

  /**
   * Creates a detached <video> element that works immediately.
   * VideoView later mounts it into the DOM and connects the video.js store.
   */
  constructor(source: VideoSource | VideoConfig | VideoPlayerSourceBase) {
    // A server render (static export, SSR) has no document: the player gets an inert stand-in, so
    // a screen with useVideoPlayer renders there; the browser makes its own player on hydration.
    const video =
      typeof document === 'undefined'
        ? createServerVideo()
        : document.createElement('video');
    video.playsInline = true;

    const media = new WebMediaProxy(video);
    const emitter = new WebEventEmitter(media);
    // WebEventEmitter uses generic dispatch, cast to satisfy base class
    super(emitter as any);
    this._media = media;

    this.replaceSourceAsync(source);
  }

  // --- Internal (used by VideoView) ---

  /** @internal */
  __setStore(store: VideoStore | null) {
    if (this._released) return;
    this._stores = store
      ? [...this._stores.filter((s) => s !== store), store]
      : [];
    this.useStore(store);
  }

  /**
   * @internal
   * A view that showed this player unmounts. With two views on one player (a list item and the
   * screen it opens), the one that unmounts first must not take the player's store and Media
   * Session from the one still on screen: the player goes back to the store of the newest view
   * that is still mounted.
   */
  __removeStore(store: VideoStore) {
    if (this._released) return;
    this._stores = this._stores.filter((s) => s !== store && !s.destroyed);
    const next = this._stores[this._stores.length - 1] ?? null;
    if (next !== this._store) this.useStore(next);
  }

  private useStore(store: VideoStore | null) {
    this._store = store;
    this.mediaSession?.disable();
    this.mediaSession = null;
    this._media.setStore(store);
    if (store) {
      this.mediaSession = new MediaSessionHandler(store);
      // If showNotificationControls was set before store was available,
      // mediaSession.enabled tracks that — apply it now.
      if (this._showNotificationControls) {
        this.mediaSession.enable();
        this.mediaSession.updateMediaSession(this._source?.metadata);
      }
    } else {
      // The last view went away while the video plays (it waits in the hidden holder): the
      // Media Session goes on from the element, as iOS and Android keep their controls.
      const video = this._media.video;
      if (
        this._showNotificationControls &&
        !video.paused &&
        video.isConnected
      ) {
        this.mediaSession = new MediaSessionHandler(elementSessionStore(video));
        this.mediaSession.enable();
        this.mediaSession.updateMediaSession(this._source?.metadata);
      }
    }
  }

  /** @internal */
  __destroy() {
    if (this._released) return;
    this._released = true;
    this.mediaSession?.disable();
    this.mediaSession = null;
    // The listeners go first: the app hears nothing of the stop, as on iOS and Android.
    (this.eventEmitter as unknown as WebEventEmitter).destroy();
    this.clearAllEvents();
    this._media.setStore(null);
    this._media.unload();
    // A video kept playing after its view unmounted waits in a hidden holder; a released one leaves it.
    unparkVideo(this._media.video);
  }

  /** @internal */
  __getEmitter(): WebEventEmitter {
    return this.eventEmitter as unknown as WebEventEmitter;
  }

  /** @internal */
  __getMedia(): HTMLVideoElement {
    return this._media.video;
  }

  /**
   * The underlying `<video>` element. It exists as soon as the player is
   * created, before a `VideoView` mounts it.
   */
  get nativeHtmlVideoElement(): HTMLVideoElement {
    return this._media.video;
  }

  // --- Playback state (read from store or video element) ---

  get source(): VideoPlayerSourceBase {
    return {
      uri: this._source?.uri ?? '',
      config: this._source ?? { uri: '' },
      getAssetInformationAsync: async () => videoInformation(this._media.video),
    };
  }

  get status(): VideoPlayerStatus {
    const video = this._media.video;
    if (this._media.error) return 'error';
    // HTMLMediaElement.HAVE_FUTURE_DATA and HAVE_NOTHING, as numbers: a server has no
    // HTMLMediaElement. At the end there is no future data, so a browser may report less.
    if (video.ended || video.readyState >= 3) return 'readyToPlay';
    if (video.readyState > 0) return 'loading';
    if (video.src) return 'loading';
    return 'idle';
  }

  get duration(): number {
    // A live stream is `Infinity` on the element: NaN, as on iOS (and as the store's 0 gave).
    const duration = this._media.duration;
    return Number.isFinite(duration) && duration > 0 ? duration : NaN;
  }
  get currentOffsetFromLive(): number {
    const v = this._media.video;
    if (v.duration !== Infinity) return NaN;
    // The same rule as iOS: wall-clock latency when the stream gives a program date (Safari),
    // otherwise the distance to the end of the seekable range.
    const timestamp = this.currentLiveTimestamp;
    if (Number.isFinite(timestamp)) {
      return Math.max(0, (Date.now() - timestamp) / 1000);
    }
    if (v.seekable.length === 0) return NaN;
    return Math.max(0, v.seekable.end(v.seekable.length - 1) - v.currentTime);
  }
  get currentLiveTimestamp(): number {
    // Only Safari exposes the program date (getStartDate) on a plain <video>.
    const start = (this._media.video as any).getStartDate?.() as
      | Date
      | undefined;
    const ms = start?.getTime();
    return ms !== undefined && Number.isFinite(ms)
      ? ms + this._media.video.currentTime * 1000
      : NaN;
  }
  get currentTime(): number {
    return this._media.currentTime;
  }
  get volume(): number {
    return this._media.volume;
  }
  get muted(): boolean {
    return this._media.muted;
  }
  get loop(): boolean {
    return this._media.video.loop;
  }
  get rate(): number {
    return this._media.playbackRate;
  }
  get isPlaying(): boolean {
    return !this._media.paused;
  }

  // --- Playback state (write through store or video element) ---

  set volume(v: number) {
    if (!acceptFinite('volume', v)) return;
    this._media.setVolume(clampVolume(v));
  }

  set currentTime(v: number) {
    this.seekTo(v);
  }

  // video.js store has toggleMuted() but no direct setter
  set muted(v: boolean) {
    this._media.video.muted = v;
  }
  set loop(v: boolean) {
    this._media.video.loop = v;
  }

  set rate(v: number) {
    if (!acceptFinite('rate', v)) return;
    this._media.setPlaybackRate(v);
  }

  // --- Unsupported on web (no-op) ---

  get mixAudioMode(): MixAudioMode {
    return 'auto';
  }
  set mixAudioMode(_: MixAudioMode) {}
  get ignoreSilentSwitchMode(): IgnoreSilentSwitchMode {
    return 'auto';
  }
  set ignoreSilentSwitchMode(_: IgnoreSilentSwitchMode) {}
  get playInBackground(): boolean {
    return true;
  }
  set playInBackground(_: boolean) {}
  get playWhenInactive(): boolean {
    return true;
  }
  set playWhenInactive(_: boolean) {}
  get progressUpdateInterval(): number {
    return this._media.progressUpdateInterval;
  }
  set progressUpdateInterval(value: number) {
    const interval = progressIntervalFor(value);
    if (interval === null) return;
    this._media.progressUpdateInterval = interval;
  }
  get disableAudioSessionManagement(): boolean {
    return false;
  }
  set disableAudioSessionManagement(_: boolean) {}
  get usesExternalPlaybackWhileExternalScreenIsActive(): boolean {
    return false;
  }
  set usesExternalPlaybackWhileExternalScreenIsActive(_: boolean) {}

  get allowsExternalPlayback(): boolean {
    return true;
  }
  set allowsExternalPlayback(_: boolean) {}
  get audioOutput(): AudioOutput {
    return 'speaker';
  }
  set audioOutput(_: AudioOutput) {}

  // --- Media Session ---

  get showNotificationControls(): boolean {
    return this._showNotificationControls;
  }

  set showNotificationControls(value: boolean) {
    this._showNotificationControls = value;
    if (!this.mediaSession) return;
    if (!value) {
      this.mediaSession.disable();
      return;
    }
    this.mediaSession.enable();
    this.mediaSession.updateMediaSession(this._source?.metadata);
  }

  // --- Playback actions ---

  async initialize(): Promise<void> {}

  async preload(): Promise<void> {
    if (this._released) return;
    const video = this._media.video;
    video.preload = 'auto';
    // load() restarts the element: back to 0 and stopped. Only a source that has not started
    // loading needs it; one that is loading or loaded keeps playing, as on iOS and Android.
    if (
      video.readyState === HAVE_NOTHING &&
      video.networkState !== NETWORK_LOADING
    ) {
      video.load();
    }
  }

  release(): void {
    this.__destroy();
  }
  /**
   * Makes play() wait for __resumeHeldPlay().
   * @internal
   */
  __holdPlay() {
    this._heldPlay = { wanted: false };
  }

  /** @internal */
  __resumeHeldPlay() {
    const wanted = this._heldPlay?.wanted;
    this._heldPlay = undefined;
    if (wanted) this.play();
  }

  play(): void {
    if (this._released) return;
    if (this._heldPlay) {
      this._heldPlay.wanted = true;
      return;
    }
    this._media.play()?.catch(() => {});
  }
  pause(): void {
    if (this._heldPlay) this._heldPlay.wanted = false;
    this._media.pause();
  }

  seekTo(time: number): void {
    if (!acceptSeekTime('seekTo', time)) return;
    const target = clampSeekTime(time, this._media.duration);
    if (target !== null) this._media.seek(target);
  }

  seekBy(time: number): void {
    if (!acceptSeekTime('seekBy', time)) return;
    this.seekTo(this._media.currentTime + time);
  }

  seekToLiveEdge(): void {
    const v = this._media.video;
    if (v.duration !== Infinity || v.seekable.length === 0) return;
    this.seekTo(v.seekable.end(v.seekable.length - 1));
  }

  // --- Source management ---

  async replaceSourceAsync(
    source:
      | VideoSource
      | VideoConfig
      | NoAutocomplete<VideoPlayerSourceBase>
      | null
  ): Promise<void> {
    if (this._released) return;
    const video = this._media.video;

    if (!source) {
      video.removeAttribute('src');
      video.load();
      this._source = undefined;
      setExternalSubtitles(video, undefined);
      if (this.mediaSession?.enabled) {
        this.mediaSession.updateMediaSession(undefined);
      }
      return;
    }

    if (typeof source === 'string') {
      source = { uri: source };
    }

    if (typeof source === 'number' || typeof source.uri === 'number') {
      console.error(
        'A source uri must be a string. Numbers are only supported on native.'
      );
      return;
    }

    // A source object (`player.source` of another player) keeps its settings in `config`, as
    // the native source does; the top level has only the uri.
    const config: NativeVideoConfig =
      'config' in source &&
      typeof source.config === 'object' &&
      source.config !== null
        ? { ...source.config, uri: source.uri }
        : (source as NativeVideoConfig);

    this._source = config;
    this._media.loadSource(config.uri);

    const startPosition = config.startPosition;
    if (startPosition !== undefined && startPosition > 0) {
      // Applied when the metadata is there, before the event emitter reports onLoad, so onLoad
      // gives the start position, as on iOS and Android, instead of 0. The emitter reports it on
      // `durationchange` or `loadedmetadata`, whichever comes first with the metadata; these
      // listeners capture, and capturing listeners on the element itself run first.
      const applyStart = (event: Event) => {
        // `durationchange` can come before the metadata (HAVE_METADATA is 1).
        if (event.type === 'durationchange' && video.readyState < 1) return;
        video.removeEventListener('durationchange', applyStart, true);
        video.removeEventListener('loadedmetadata', applyStart, true);
        // Skip if the source was replaced before this one loaded
        if (this._source === config) {
          video.currentTime = startPosition / 1000;
        }
      };
      video.addEventListener('durationchange', applyStart, true);
      video.addEventListener('loadedmetadata', applyStart, true);
    }

    if (this.mediaSession?.enabled) {
      this.mediaSession.updateMediaSession(config.metadata);
    }

    setExternalSubtitles(video, config.externalSubtitles);

    if (config.initializeOnCreation) await this.preload();
  }

  // --- Tracks ---

  getAvailableTextTracks(): TextTrack[] {
    return getTracks(this._media.video, 'textTracks');
  }
  selectTextTrack(t: TextTrack | null): void {
    selectTrack(this._media.video, 'textTracks', t?.id ?? null);
  }
  get selectedTrack(): TextTrack | undefined {
    return this.getAvailableTextTracks().find((x) => x.selected);
  }

  // Audio/video tracks: ~16% browser support (Safari only, flags in Chrome/Firefox)
  getAvailableAudioTracks(): AudioTrack[] {
    return getTracks(this._media.video, 'audioTracks');
  }
  selectAudioTrack(trackId?: string): void {
    selectTrack(this._media.video, 'audioTracks', trackId ?? null);
  }
  get selectedAudioTrackId(): string | undefined {
    return this.getAvailableAudioTracks().find((x) => x.selected)?.id;
  }

  getAvailableVideoTracks(): VideoTrack[] {
    return getTracks(this._media.video, 'videoTracks');
  }
  selectVideoTrack(trackId?: string): void {
    selectTrack(this._media.video, 'videoTracks', trackId ?? null);
  }
  get selectedVideoTrackId(): string | undefined {
    return this.getAvailableVideoTracks().find((x) => x.selected)?.id;
  }
}

export { VideoPlayer };
