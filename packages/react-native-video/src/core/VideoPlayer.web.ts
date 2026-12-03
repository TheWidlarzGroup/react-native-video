import type { AudioTrack } from './types/AudioTrack';
import type {
  ThumbnailOptions,
  ThumbnailsOptions,
  VideoThumbnail,
} from './types/VideoThumbnail';
import { generateWebThumbnails } from './web/thumbnails';
import { VideoError } from './types/VideoError';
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

function setExternalSubtitles(
  video: HTMLVideoElement,
  subtitles:
    | Array<{ uri: string; language?: string; label: string }>
    | undefined
) {
  video.querySelectorAll('track').forEach((t) => t.remove());
  for (const sub of subtitles ?? []) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.src = sub.uri;
    track.srclang = sub.language ?? 'und';
    track.label = sub.label;
    video.appendChild(track);
  }
}

type TrackType = 'textTracks' | 'audioTracks' | 'videoTracks';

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
  const result = [];
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    const selected =
      prop === 'textTracks'
        ? t.mode === 'showing'
        : prop === 'audioTracks'
          ? t.enabled
          : t.selected;
    result.push({
      id: t.id || t.label,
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
  for (let i = 0; i < tracks.length; i++) {
    const id = tracks[i]!.id || tracks[i]!.label;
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
  // Set by __holdPlay(): play() waits, and `wanted` is whether it was called.
  private _heldPlay: { wanted: boolean } | undefined;

  /**
   * Creates a detached <video> element that works immediately.
   * VideoView later mounts it into the DOM and connects the video.js store.
   */
  constructor(source: VideoSource | VideoConfig | VideoPlayerSourceBase) {
    if (typeof window === 'undefined') {
      throw new Error(
        '[react-native-video] VideoPlayer cannot be created in SSR environment.'
      );
    }

    const video = document.createElement('video');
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
      this.mediaSession?.disable();
      this.mediaSession = null;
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
      getAssetInformationAsync: async () => ({
        bitrate: NaN,
        width: this._media.video.videoWidth,
        height: this._media.video.videoHeight,
        duration: this._media.duration || NaN,
        fileSize: -1n,
        isHDR: false,
        isLive: false,
        orientation: 'landscape' as const,
      }),
    };
  }

  get status(): VideoPlayerStatus {
    const video = this._media.video;
    if (this._media.error) return 'error';
    if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
      return 'readyToPlay';
    if (video.readyState > HTMLMediaElement.HAVE_NOTHING) return 'loading';
    if (video.src) return 'loading';
    return 'idle';
  }

  get duration(): number {
    return this._media.duration || NaN;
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
    this._media.video.preload = 'auto';
    this._media.video.load();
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

    this._source = source as NativeVideoConfig;
    this._media.loadSource(source.uri);

    const startPosition = source.startPosition;
    if (startPosition !== undefined && startPosition > 0) {
      video.addEventListener(
        'loadedmetadata',
        () => {
          // Skip if the source was replaced before this one loaded
          if (this._source === source) {
            video.currentTime = startPosition / 1000;
          }
        },
        { once: true }
      );
    }

    if (this.mediaSession?.enabled) {
      this.mediaSession.updateMediaSession(source.metadata);
    }

    setExternalSubtitles(video, source.externalSubtitles);

    if (source.initializeOnCreation) await this.preload();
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

  /**
   * Takes frames with a hidden `<video>` and a canvas and keeps them as JPEG bytes in
   * memory. The source must play in the browser and, from another origin, be served with
   * CORS headers. Saving to a file is not supported on the web.
   */
  generateThumbnails(options: ThumbnailsOptions): Promise<VideoThumbnail[]> {
    const { times, onThumbnailReady, ...nativeOptions } = options;
    return generateWebThumbnails(
      this._source?.uri ?? '',
      times,
      nativeOptions,
      onThumbnailReady
    );
  }

  /** One frame; the same path as {@link generateThumbnails} with one time. */
  async generateThumbnail(
    options: ThumbnailOptions = {}
  ): Promise<VideoThumbnail> {
    const { time = 0, ...size } = options;
    const [thumbnail] = await this.generateThumbnails({
      ...size,
      times: [time],
    });
    if (!thumbnail) {
      throw new VideoError(
        'player/thumbnail-failed',
        'Could not generate a thumbnail: no frame was returned'
      );
    }
    return thumbnail;
  }
}

export { VideoPlayer };
