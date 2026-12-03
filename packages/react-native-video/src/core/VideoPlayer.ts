import { Platform } from 'react-native';
import { NitroModules } from 'react-native-nitro-modules';
import type { VideoPlayer as VideoPlayerImpl } from '../spec/nitro/VideoPlayer.nitro';
import type { VideoPlayerSource } from '../spec/nitro/VideoPlayerSource.nitro';
import type { IgnoreSilentSwitchMode } from './types/IgnoreSilentSwitchMode';
import type { AudioOutput } from './types/AudioOutput';
import type { AudioTrack } from './types/AudioTrack';
import type {
  ThumbnailOptions,
  ThumbnailsOptions,
  VideoThumbnail,
} from './types/VideoThumbnail';
import { toNativeThumbnailTimes } from './utils/thumbnailCrop';
import type { MixAudioMode } from './types/MixAudioMode';
import type { TextTrack } from './types/TextTrack';
import type { VideoTrack } from './types/VideoTrack';
import type { NoAutocomplete } from './types/Utils';
import type { VideoConfig, VideoSource } from './types/VideoConfig';
import {
  tryParseNativeVideoError,
  VideoRuntimeError,
} from './types/VideoError';
import type { VideoPlayerBase } from './types/VideoPlayerBase';
import type { VideoPlayerStatus } from './types/VideoPlayerStatus';
import { createPlayer } from './utils/playerFactory';
import { createSource } from './utils/sourceFactory';
import { VideoPlayerEvents } from './events/VideoPlayerEvents';
import {
  acceptFinite,
  acceptSeekTime,
  clampVolume,
  progressIntervalFor,
} from './utils/numericInput';

const isCancellation = (error: unknown) =>
  error instanceof VideoRuntimeError &&
  (error.code === 'player/cancelled' || error.code === 'source/cancelled');

class VideoPlayer extends VideoPlayerEvents implements VideoPlayerBase {
  private _player: VideoPlayerImpl | undefined;
  private _released = false;
  // Bumped by every load started from JS (initialize, preload, replaceSourceAsync). A load
  // that rejects with a cancellation while a newer one exists was superseded by that newer
  // load: not a failure. A cancellation with no newer load (e.g. the native player was
  // released by replaceSourceAsync(null)) is reported like any other error.
  private _loadGeneration = 0;
  private _releaseTimeout: ReturnType<typeof setTimeout> | undefined;
  // Set by __holdPlay(): play() waits, and `wanted` is whether it was called.
  private _heldPlay: { wanted: boolean } | undefined;

  protected get player(): VideoPlayerImpl {
    if (this._player === undefined) {
      throw new VideoRuntimeError(
        'player/released',
        "You can't access player after it's released"
      );
    }

    return this._player;
  }

  constructor(source: VideoSource | VideoConfig | VideoPlayerSource) {
    const hybridSource = createSource(source);
    const player = createPlayer(hybridSource);

    // Initialize events
    super(player.eventEmitter);
    this._player = player;
  }

  /**
   * Releases the player's native resources and releases native state.
   * @internal
   */
  __destroy() {
    // `_player` stays set for a grace period after release (see below), so a second
    // release inside that window must not tear the native player down again.
    if (this._player === undefined || this._released) return;
    this._released = true;

    this.clearAllEvents();

    try {
      this.player.release();
    } catch (error) {
      // Best effort cleanup: teardown must never crash app unmount.
      console.error('Failed to cleanup native player resources', error);
    }

    // We leave hybrid object to be cleaned up by garbage collector
    // So we update memory size to ensure that memory is released
    // when needed
    this.updateMemorySize();

    // We wait for 5s to let late events that were triggered before release to be processed
    if (this._releaseTimeout !== undefined) {
      clearTimeout(this._releaseTimeout);
    }

    this._releaseTimeout = setTimeout(() => {
      this._player = undefined;
      this._releaseTimeout = undefined;
    }, 5000);
  }

  /**
   * Returns the native (hybrid) player instance.
   * Should not be used outside of the module.
   * @internal
   */
  __getNativePlayer() {
    return this.player;
  }

  /**
   * Parses a native error to VideoRuntimeError and delivers it to `onError` listeners.
   * @returns the parsed error and whether an `onError` listener handled it
   * @internal
   */
  private reportError(error: unknown): { error: unknown; handled: boolean } {
    const parsedError = tryParseNativeVideoError(error);
    const handled =
      parsedError instanceof VideoRuntimeError &&
      this.triggerJSEvent('onError', parsedError);

    return { error: parsedError, handled };
  }

  /**
   * Handles parsing native errors to VideoRuntimeError and calling onError if provided
   * @internal
   */
  private throwError(error: unknown) {
    const { error: parsedError, handled } = this.reportError(error);

    if (handled) {
      // We don't throw errors if onError is provided
      return;
    }

    throw parsedError;
  }

  /**
   * Updates the memory size of the player and its source. Should be called after any operation that changes the memory size of the player or its source.
   * @internal
   */
  private updateMemorySize() {
    NitroModules.updateMemorySize(this.player);
    NitroModules.updateMemorySize(this.player.source);
  }

  /**
   * Runs a native load (initialize, preload, replaceSourceAsync). A rejection is parsed to
   * VideoRuntimeError, delivered to `onError` listeners (like `throwError`) and re-thrown,
   * so `await` never hangs and never rejects with `undefined`. The call runs inside the
   * wrapper so that a synchronous throw (an invalid source, a released player) takes the
   * same path as a native rejection. A cancellation caused by a newer load started from JS
   * only rejects: `onError` is for failures, and a superseded load is not one.
   * @internal
   */
  private async wrapLoad<T>(run: () => Promise<T>): Promise<T> {
    const generation = ++this._loadGeneration;

    try {
      return await run();
    } catch (error) {
      const parsedError = tryParseNativeVideoError(error);
      if (isCancellation(parsedError) && generation !== this._loadGeneration) {
        throw parsedError;
      }
      throw this.reportError(parsedError).error;
    }
  }

  // Source
  get source(): VideoPlayerSource {
    return this.player.source;
  }

  // Status
  get status(): VideoPlayerStatus {
    return this.player.status;
  }

  // Duration
  get duration(): number {
    return this.player.duration;
  }

  // Volume
  get volume(): number {
    return this.player.volume;
  }

  set volume(value: number) {
    if (!acceptFinite('volume', value)) return;
    this.player.volume = clampVolume(value);
  }

  // Current Time
  get currentTime(): number {
    return this.player.currentTime;
  }

  set currentTime(value: number) {
    if (!acceptSeekTime('currentTime', value)) return;
    this.player.currentTime = value;
  }

  // Muted
  get muted(): boolean {
    return this.player.muted;
  }

  set muted(value: boolean) {
    this.player.muted = value;
  }

  // Loop
  get loop(): boolean {
    return this.player.loop;
  }

  set loop(value: boolean) {
    this.player.loop = value;
  }

  // Rate
  get rate(): number {
    return this.player.rate;
  }

  set rate(value: number) {
    if (!acceptFinite('rate', value)) return;
    this.player.rate = value;
  }

  // Mix Audio Mode
  get mixAudioMode(): MixAudioMode {
    return this.player.mixAudioMode;
  }

  set mixAudioMode(value: MixAudioMode) {
    this.player.mixAudioMode = value;
  }

  // Ignore Silent Switch Mode
  get ignoreSilentSwitchMode(): IgnoreSilentSwitchMode {
    return this.player.ignoreSilentSwitchMode;
  }

  set ignoreSilentSwitchMode(value: IgnoreSilentSwitchMode) {
    if (__DEV__ && !['ios'].includes(Platform.OS)) {
      console.warn(
        'ignoreSilentSwitchMode is not supported on this platform, it wont have any effect'
      );
    }

    this.player.ignoreSilentSwitchMode = value;
  }

  // Play In Background
  get playInBackground(): boolean {
    return this.player.playInBackground;
  }

  set playInBackground(value: boolean) {
    this.player.playInBackground = value;
  }

  // Play When Inactive
  get playWhenInactive(): boolean {
    return this.player.playWhenInactive;
  }

  set playWhenInactive(value: boolean) {
    this.player.playWhenInactive = value;
  }

  // Progress Update Interval
  get progressUpdateInterval(): number {
    return this.player.progressUpdateInterval;
  }

  set progressUpdateInterval(value: number) {
    const interval = progressIntervalFor(value);
    if (interval === null) return;
    this.player.progressUpdateInterval = interval;
  }

  // Disable Audio Session Management
  get disableAudioSessionManagement(): boolean {
    return this.player.disableAudioSessionManagement;
  }

  set disableAudioSessionManagement(value: boolean) {
    if (__DEV__ && !['ios'].includes(Platform.OS)) {
      console.warn(
        'disableAudioSessionManagement is not supported on this platform, it wont have any effect'
      );
    }

    this.player.disableAudioSessionManagement = value;
  }

  // Uses External Playback While External Screen Is Active
  get usesExternalPlaybackWhileExternalScreenIsActive(): boolean {
    return this.player.usesExternalPlaybackWhileExternalScreenIsActive;
  }

  set usesExternalPlaybackWhileExternalScreenIsActive(value: boolean) {
    if (__DEV__ && !['ios'].includes(Platform.OS)) {
      console.warn(
        'usesExternalPlaybackWhileExternalScreenIsActive is not supported on this platform, it wont have any effect'
      );
    }

    this.player.usesExternalPlaybackWhileExternalScreenIsActive = value;
  }

  // Allows External Playback
  get allowsExternalPlayback(): boolean {
    return this.player.allowsExternalPlayback;
  }

  set allowsExternalPlayback(value: boolean) {
    if (__DEV__ && !['ios'].includes(Platform.OS)) {
      console.warn(
        'allowsExternalPlayback is not supported on this platform, it wont have any effect'
      );
    }

    this.player.allowsExternalPlayback = value;
  }

  // Audio Output
  get audioOutput(): AudioOutput {
    return this.player.audioOutput;
  }

  set audioOutput(value: AudioOutput) {
    this.player.audioOutput = value;
  }

  // Is Playing
  get isPlaying(): boolean {
    return this.player.isPlaying;
  }

  get showNotificationControls(): boolean {
    return this.player.showNotificationControls;
  }

  set showNotificationControls(value: boolean) {
    this.player.showNotificationControls = value;
  }

  async initialize(): Promise<void> {
    await this.wrapLoad(() => this.player.initialize());

    this.updateMemorySize();
  }

  async preload(): Promise<void> {
    await this.wrapLoad(() => this.player.preload());

    this.updateMemorySize();
  }

  /**
   * Releases the player's native resources and releases native state.
   * After calling this method, the player is no longer usable.
   * Accessing any properties or methods of the player after calling this method will throw an error.
   * `replaceSourceAsync(null)` releases the native player the same way on iOS and Android;
   * to play another video, call `replaceSourceAsync(newSource)` on a live player or create a new one.
   */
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
    if (this._heldPlay) {
      this._heldPlay.wanted = true;
      return;
    }
    try {
      this.player.play();
    } catch (error) {
      this.throwError(error);
    }
  }

  pause(): void {
    if (this._heldPlay) this._heldPlay.wanted = false;
    try {
      this.player.pause();
    } catch (error) {
      this.throwError(error);
    }
  }

  seekBy(time: number): void {
    if (!acceptSeekTime('seekBy', time)) return;
    try {
      this.player.seekBy(time);
    } catch (error) {
      this.throwError(error);
    }
  }

  seekTo(time: number): void {
    if (!acceptSeekTime('seekTo', time)) return;
    try {
      this.player.seekTo(time);
    } catch (error) {
      this.throwError(error);
    }
  }

  async replaceSourceAsync(
    source: VideoSource | VideoConfig | NoAutocomplete<VideoPlayerSource> | null
  ): Promise<void> {
    this.updateMemorySize();

    await this.wrapLoad(() =>
      this.player.replaceSourceAsync(
        source === null ? null : createSource(source)
      )
    );

    this.updateMemorySize();
  }

  // Text Track Management
  getAvailableTextTracks(): TextTrack[] {
    try {
      return this.player.getAvailableTextTracks();
    } catch (error) {
      this.throwError(error);
      return [];
    }
  }

  selectTextTrack(textTrack: TextTrack | null): void {
    try {
      this.player.selectTextTrack(textTrack);
    } catch (error) {
      this.throwError(error);
    }
  }

  // Selected Text Track
  get selectedTrack(): TextTrack | undefined {
    return this.player.selectedTrack;
  }

  // Video Track (Quality) Management
  getAvailableVideoTracks(): VideoTrack[] {
    try {
      return this.player.getAvailableVideoTracks();
    } catch (error) {
      this.throwError(error);
      return [];
    }
  }

  selectVideoTrack(trackId?: string): void {
    try {
      this.player.selectVideoTrack(trackId);
    } catch (error) {
      this.throwError(error);
    }
  }

  // Selected Video Track
  get selectedVideoTrackId(): string | undefined {
    return this.player.selectedVideoTrackId;
  }

  // Audio Track Management
  getAvailableAudioTracks(): AudioTrack[] {
    try {
      return this.player.getAvailableAudioTracks();
    } catch (error) {
      this.throwError(error);
      return [];
    }
  }

  selectAudioTrack(trackId?: string): void {
    try {
      this.player.selectAudioTrack(trackId);
    } catch (error) {
      this.throwError(error);
    }
  }

  // Selected Audio Track
  get selectedAudioTrackId(): string | undefined {
    return this.player.selectedAudioTrackId;
  }

  /**
   * One frame as an in-memory JPEG. See {@link VideoPlayerBase.generateThumbnail}: the same
   * path as {@link generateThumbnails} with one time.
   */
  async generateThumbnail(
    options: ThumbnailOptions = {}
  ): Promise<VideoThumbnail> {
    const { time = 0, ...size } = options;
    const [thumbnail] = await this.generateThumbnails({
      ...size,
      times: [time],
    });
    if (!thumbnail) {
      throw new VideoRuntimeError(
        'player/thumbnail-failed',
        'Could not generate a thumbnail: no frame was returned'
      );
    }
    return thumbnail;
  }

  /**
   * Frames as in-memory JPEGs, one per time. See {@link VideoPlayerBase.generateThumbnails}.
   * A failure rejects the promise and is not reported to `onError`: playback is not affected.
   */
  async generateThumbnails(
    options: ThumbnailsOptions
  ): Promise<VideoThumbnail[]> {
    const { times, onThumbnailReady, ...sizeOptions } = options;
    const { cropStart, cropEnd } = this.player.source.config;
    // On a cropped source the native side reads file times and reports them back from
    // cropStart, with the times that were asked for.
    const native = toNativeThumbnailTimes(times, cropStart, cropEnd);
    try {
      return await this.player.generateThumbnails(
        native.times,
        { ...sizeOptions, ...native.options },
        onThumbnailReady
          ? (thumbnail, index) => {
              try {
                onThumbnailReady(thumbnail, index);
              } catch (error) {
                // A throwing callback must not fail the native work or the promise.
                console.error(
                  '[ReactNativeVideo] onThumbnailReady threw:',
                  error
                );
              }
            }
          : undefined
      );
    } catch (error) {
      throw tryParseNativeVideoError(error);
    }
  }
}

export { VideoPlayer };
