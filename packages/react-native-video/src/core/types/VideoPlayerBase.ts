import type { AudioOutput } from './AudioOutput';
import type { ListenerSubscription } from './EventEmitter';
import type { AllPlayerEvents } from './Events';
import type { AudioTrack } from './AudioTrack';
import type {
  ThumbnailOptions,
  ThumbnailsOptions,
  VideoThumbnail,
} from './VideoThumbnail';
import type { IgnoreSilentSwitchMode } from './IgnoreSilentSwitchMode';
import type { MixAudioMode } from './MixAudioMode';
import type { TextTrack } from './TextTrack';
import type { VideoTrack } from './VideoTrack';
import type { VideoPlayerSourceBase } from './VideoPlayerSourceBase';
import type { VideoPlayerStatus } from './VideoPlayerStatus';

import type { VideoConfig, VideoSource } from './VideoConfig';

/**
 * Every member of {@link VideoPlayerBase} that the native (Nitro) spec can express.
 * The Nitro spec extends this interface instead of {@link VideoPlayerBase}: nitrogen cannot
 * generate a method with a type parameter (`addEventListener<Event>`), and one such member
 * makes it drop the whole `VideoPlayer` HybridObject.
 */
export interface VideoPlayerSpecBase {
  /**
   * The source of the video.
   * Source is immutable. To change the source, you need to call {@link replaceSourceAsync} method.
   * see {@link VideoPlayerSourceBase}
   */
  readonly source: VideoPlayerSourceBase;

  /**
   * The status of the player.
   * @param idle - The player is idle (source is not loaded)
   * @param loading - The player is loading.
   * @param readyToPlay - The player is ready to play (source is loaded).
   * @param error - The player has an error.
   */
  readonly status: VideoPlayerStatus;

  /**
   * The duration of the video in seconds (1.0 = 1 sec).
   * Returns NaN if the duration is not available.
   */
  readonly duration: number;

  /**
   * The volume of the video (0.0 = 0%, 1.0 = 100%).
   * @note If the player is {@link muted}, the volume will be 0.0.
   * @note A value outside 0.0–1.0 is clamped. `NaN` and `±Infinity` are ignored (with a
   * warning in development).
   */
  volume: number;

  /**
   * The current time of the video in seconds (1.0 = 1 sec).
   * Before the source has loaded it is `NaN` on iOS (until the player has the media item) and `0`
   * on Android and web.
   * @note Setting it works like {@link seekTo}: out of range is clamped, `NaN` is ignored.
   */
  currentTime: number;

  /**
   * Whether the player is muted.
   */
  muted: boolean;

  /**
   * Whether the player is looped.
   */
  loop: boolean;

  /**
   * Controls the speed at which the player should play.
   * @note if rate is = 0, it will pause video.
   * @note `NaN` and `±Infinity` are ignored (with a warning in development).
   */
  rate: number;

  /**
   * Controls the audio mixing mode of the player.
   *
   * - `mixWithOthers` - Mix with other players.
   * - `doNotMix` - Do not mix with other players.
   * - `duckOthers` - Duck other players.
   * - `auto` - on iOS other audio stops (as `doNotMix`), on Android other apps lower their
   *   volume (as `duckOthers`).
   *
   * default is `auto`.
   */
  mixAudioMode: MixAudioMode;

  /**
   * Controls the silent switch mode of the player.
   * @note This is only supported on iOS.
   *
   * - `auto` - uses default behavior for player.
   * - `ignore` - ignore the silent switch.
   * - `obey` - obey the silent switch.
   */
  ignoreSilentSwitchMode: IgnoreSilentSwitchMode;

  /**
   * Whether the player should play in background.
   *
   * - `true` - play in background.
   * - `false` - pause in background (default).
   *
   * @note this can override {@link playWhenInactive}.
   */
  playInBackground: boolean;

  /**
   * Whether the player should play when the app is inactive (user opened control center).
   *
   * - `true` - play when the app is inactive.
   * - `false` - pause when the app is inactive (default).
   *
   * @note this can be overridden by {@link playInBackground}.
   * @note This is only supported on iOS.
   */
  playWhenInactive: boolean;

  /**
   * The interval, in milliseconds, between two `onProgress` events while the
   * video is playing.
   *
   * Values that are not a finite number greater than 0 are ignored, and a value
   * above 1e12 counts as 1e12.
   *
   * Reading it returns the interval in effect, so before anything is set it
   * reports the platform default.
   *
   * @note on web the browser decides how often `timeupdate` fires (about 4
   * times per second), so an interval below ~250 ms cannot be reached there.
   *
   * @default 250 on Android and web, 500 on iOS
   */
  progressUpdateInterval: number;

  /**
   * Disables the internal audio session management for this player.
   * When disabled, react-native-video will not configure or activate the AVAudioSession,
   * allowing other libraries (like audio recording libraries) to manage it.
   *
   * @default false
   * @platform iOS
   */
  disableAudioSessionManagement: boolean;

  /**
   * Whether the video switches to external playback while the screen is mirrored
   * (AirPlay screen mirroring or a cable to a TV), so it plays full screen on the external
   * display instead of inside the mirrored app. Maps to AVPlayer's
   * `usesExternalPlaybackWhileExternalScreenIsActive`.
   *
   * @note Has no effect while {@link allowsExternalPlayback} is `false`.
   * @default false
   * @platform iOS
   */
  usesExternalPlaybackWhileExternalScreenIsActive: boolean;
  /**
   * Whether the player may switch to external playback, such as AirPlay video.
   *
   * - `true` - the video can be sent to an AirPlay device (default).
   * - `false` - the video stays on the device. AirPlay can still carry the audio.
   *
   * @default true
   * @platform iOS
   */
  allowsExternalPlayback: boolean;

  /**
   * Where the audio plays on a phone.
   *
   * - `speaker` - the loudspeaker, or the connected headphones (default).
   * - `earpiece` - the receiver at the top of the phone, as in a phone call.
   *
   * @note On iOS `earpiece` is ignored while any `VideoView` has `pictureInPicture` on (also
   * before Picture in Picture starts) and while any player uses {@link playInBackground} or
   * {@link showNotificationControls}, because those need the playback audio session.
   * @note On Android the app's audio mode is set to communication, as in a call, as long as
   * any player has `earpiece`, also a paused one. That needs the `MODIFY_AUDIO_SETTINGS`
   * permission.
   *
   * @default 'speaker'
   * @platform iOS, Android
   */
  audioOutput: AudioOutput;

  /**
   * Whether the player is playing.
   * @note This is a read-only property.
   * @note To pause/resume the player, you need to use {@link play} and {@link pause} methods.
   */
  readonly isPlaying: boolean;

  /**
   * Manually initialize the player. You don't need to call this method manually, unless you set `initializeOnCreation` to false in {@link VideoConfig}
   * @note A load that a newer `initialize()`, `preload()` or `replaceSourceAsync()` call replaces
   * before it has finished rejects with `player/cancelled`, which is not reported to `onError`.
   * iOS resolves once the new item is set up on the player, Android once the source has loaded
   * (`onLoad`).
   */
  initialize(): Promise<void>;

  /**
   * Preload the video.
   * This is useful to avoid delay when the user plays the video.
   * Preloading too many videos can lead to memory issues or performance issues.
   * Resolves at once when the source is already loading or loaded.
   * @note A load that a newer `initialize()`, `preload()` or `replaceSourceAsync()` call replaces
   * before it has finished rejects with `player/cancelled`, which is not reported to `onError`.
   * iOS resolves once the new item is set up on the player, Android once the source has loaded
   * (`onLoad`).
   */
  preload(): Promise<void>;

  /**
   * Start playback of player.
   */
  play(): void;

  /**
   * Pause playback of player.
   */
  pause(): void;

  /**
   * Seek by given time.
   * If the time is negative, it will seek backward.
   * time will be clamped if it is out of range (0 ~ {@link duration}).
   * `NaN` is ignored (with a warning in development).
   * @param time - The time to seek from current time in seconds.
   */
  seekBy(time: number): void;

  /**
   * Seek to a specific time in the video.
   * @param time - The time to seek to in seconds.
   * @note This have same effect as {@link currentTime} setter.
   * @note time will be clamped if it is out of range (0 ~ {@link duration}), `±Infinity`
   * included; `+Infinity` with no known end (a live stream) is ignored. `NaN` is ignored (with a
   * warning in development).
   */
  seekTo(time: number): void;

  /**
   * Replace the current source of the player.
   * @param source - The new source of the video.
   * @note Passing null unloads the source. On iOS and Android this releases the native player
   * like {@link release}: a later load rejects with `player/cancelled` (also reported to `onError`)
   * and no native events are delivered. On web the player can load a new source afterwards.
   * @note A load that a newer `initialize()`, `preload()` or `replaceSourceAsync()` call replaces
   * before it has finished rejects with `player/cancelled`, which is not reported to `onError`.
   * iOS resolves once the new item is set up on the player, Android once the source has loaded
   * (`onLoad`).
   * see {@link VideoPlayerSourceBase}
   */
  replaceSourceAsync(
    source: VideoSource | VideoConfig | VideoPlayerSourceBase | null
  ): Promise<void>;

  /**
   * Get all available text tracks for the current source.
   * @returns Array of available text tracks
   */
  getAvailableTextTracks(): TextTrack[];

  /**
   * Select a text track to display.
   * @param textTrack - Text track to select, or null to unselect current track
   */
  selectTextTrack(textTrack: TextTrack | null): void;

  /**
   * Get the currently selected text track.
   * @returns The currently selected text track, or undefined if none is selected
   */
  readonly selectedTrack?: TextTrack | undefined;

  /**
   * All video renditions available for the current source, best first.
   * Empty until the source's manifest has loaded - subscribe to
   * `onVideoTrackChange` to know when this becomes populated (or changes,
   * e.g. after a source replacement).
   */
  getAvailableVideoTracks(): VideoTrack[];

  /**
   * Pin playback to a specific video rendition, or pass `undefined` for
   * automatic (adaptive) selection.
   *
   * @param trackId - id from {@link getAvailableVideoTracks}, or `undefined` for auto.
   * @note Android enforces this as a hard track-selection override - the chosen
   *       rendition plays, full stop. iOS has no rendition-selection API in
   *       AVFoundation, so it is enforced as a resolution/peak-bitrate cap on
   *       the player item: the chosen rendition becomes the highest eligible
   *       one, but AVPlayer may still adapt downwards under bandwidth
   *       pressure. Use `onVideoTrackChange`'s `activeTrackId` to see what is
   *       actually playing, which may differ from `selectedVideoTrackId` on iOS.
   * @note Safe to call before the source is loaded; the selection is latched
   *       and applied once renditions are known.
   */
  selectVideoTrack(trackId?: string): void;

  /**
   * The id passed to the last {@link selectVideoTrack} call, or undefined
   * when automatic (adaptive) selection is active.
   */
  readonly selectedVideoTrackId?: string | undefined;

  /**
   * All alternate audio tracks available for the current source (e.g.
   * different languages or commentary tracks). Empty until the source's
   * manifest has loaded - subscribe to `onAudioTrackChange` to know when
   * this becomes populated.
   */
  getAvailableAudioTracks(): AudioTrack[];

  /**
   * Select an audio track, or pass `undefined` for the default track.
   *
   * @param trackId - id from {@link getAvailableAudioTracks}, or `undefined` for default.
   * @note Unlike {@link selectVideoTrack}, this is a real, exact selection on
   *       both platforms - not an approximation - since alternate audio tracks
   *       have a genuine native selection API (AVFoundation media selection
   *       groups on iOS, Media3 track overrides on Android), the same
   *       mechanism {@link selectTextTrack} already uses.
   * @note Safe to call before the source is loaded; the selection is latched
   *       and applied once tracks are known.
   */
  selectAudioTrack(trackId?: string): void;

  /**
   * The id of the audio track that is selected right now: the one passed to
   * the last {@link selectAudioTrack} call or, when none was picked (or after
   * `selectAudioTrack()` with no id), the track the player chose by default.
   * `undefined` only while no audio track is known yet, e.g. before the
   * source has loaded.
   */
  readonly selectedAudioTrackId?: string | undefined;

  /**
   * Whether to show notification controls (lock screen / control center).
   */
  showNotificationControls: boolean;

  /**
   * Releases the player's resources. After calling this, the player is no longer usable.
   */
  release(): void;
}

export interface VideoPlayerBase extends VideoPlayerSpecBase {
  addEventListener<Event extends keyof AllPlayerEvents>(
    event: Event,
    callback: AllPlayerEvents[Event]
  ): ListenerSubscription;

  /**
   * Takes one frame from the current source and keeps it in memory as a JPEG: a cover, a
   * poster or a chapter image. Works without playing or initializing the player; the
   * source's headers are used. For many frames (a seek-bar preview) use
   * {@link VideoPlayerBase.generateThumbnails}, which decodes them in one pass.
   *
   * ```tsx
   * const cover = await player.generateThumbnail(); // the first frame, full size
   * const atTen = await player.generateThumbnail({ time: 10, maxWidth: 320 });
   * <Image source={{ uri: atTen.toDataUri() }} style={{ width: 160, height: 90 }} />
   * ```
   *
   * @param options - `time` (seconds, default `0`), `maxWidth`, `maxHeight` (no limit by
   * default: the video's full size), `exact` (default `true`; `false` takes the nearest
   * keyframe). On a source with `cropStart`/`cropEnd`, the time counts from `cropStart`,
   * like `currentTime`.
   * @returns A {@link VideoThumbnail}: the JPEG in memory, with `toDataUri()`,
   * `getFileData()` and `saveToTemporaryFileAsync()`. It stays usable after the player is
   * released; call `dispose()` to free its memory early.
   * @throws `player/thumbnail-failed` when the frame cannot be taken, for example from an
   * HLS or DASH stream on iOS and Android, or a DRM-protected source. The promise rejects;
   * it is not reported to `onError`, and playback is not affected.
   */
  generateThumbnail(options?: ThumbnailOptions): Promise<VideoThumbnail>;

  /**
   * Takes one frame per time from the current source and keeps them in memory as JPEGs, in
   * one pass: the way to build a seek-bar preview. For a single frame use
   * {@link VideoPlayerBase.generateThumbnail}. Set `maxWidth` for previews: full-size frames
   * are slower to make and take more memory.
   *
   * ```ts
   * const strip = await player.generateThumbnails({ times: [1, 5, 10], maxWidth: 160 });
   * ```
   *
   * @param options - `times` (seconds, required), `maxWidth`, `maxHeight`, `exact` (default
   * `true`; `false` takes the nearest keyframe, fast enough for a seek-bar preview) and
   * `onThumbnailReady` (each thumbnail as soon as it is ready, with its index in `times`).
   * On a source with `cropStart`/`cropEnd`, times count from `cropStart`.
   * @returns One {@link VideoThumbnail} per time, in the order of `times`.
   * @throws `player/thumbnail-failed`, as {@link VideoPlayerBase.generateThumbnail}.
   */
  generateThumbnails(options: ThumbnailsOptions): Promise<VideoThumbnail[]>;
}
