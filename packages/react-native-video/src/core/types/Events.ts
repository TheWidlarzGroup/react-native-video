import type { AudioTrack } from './AudioTrack';
import type { TextTrack } from './TextTrack';
import type { VideoTrack } from './VideoTrack';
import type { VideoRuntimeError } from './VideoError';
import type { VideoOrientation } from './VideoOrientation';
import type { VideoPlayerSourceBase } from './VideoPlayerSourceBase';
import type { VideoPlayerStatus } from './VideoPlayerStatus';
import type {
  AdBreakEvent,
  AdErrorEvent,
  AdInfo,
  AdProgressInfo,
  AdsResolvedEvent,
  VideoAdState,
} from './VideoAdsConfig';

export interface VideoPlayerEvents {
  /**
   * Called when the audio becomes noisy.
   * @platform Android
   */
  onAudioBecomingNoisy: () => void;
  /**
   * Called with `false` when another app or a call takes the audio, and with `true` when it
   * gives it back. On Android that is a loss of audio focus, for good or for a moment (not a
   * request to duck), and players with `mixAudioMode` `'mixWithOthers'` get no event, as they
   * take no focus. On iOS it is the start and the end of an audio session interruption.
   * Only a player that got `false` gets `true`. A player that starts playing again while the
   * other app still has the audio asks for it anew; a call usually refuses, and then `true`
   * may not come after the call.
   * @param hasAudioFocus Whether the player has the audio again.
   * @platform Android, iOS
   */
  onAudioFocusChange: (hasAudioFocus: boolean) => void;
  /**
   * Called when the bandwidth of the video changes.
   */
  onBandwidthUpdate: (data: BandwidthData) => void;
  /**
   * Called when the video is buffering.
   * @param buffering Whether the video is buffering.
   */
  onBuffer: (buffering: boolean) => void;
  /**
   * Called when the native controls of the view that shows the player appear or are gone,
   * inline and in fullscreen, also when that view goes away.
   * @param visible Whether the controls are visible.
   * @platform Android
   */
  onControlsVisibleChange: (visible: boolean) => void;
  /**
   * Called when the video ends.
   */
  onEnd: () => void;
  /**
   * Called when the external playback state changes.
   * @param externalPlaybackActive Whether the external playback is active.
   * @platform iOS
   */
  onExternalPlaybackChange: (externalPlaybackActive: boolean) => void;
  /**
   * Called when the video is loaded.
   * @note onLoadStart -> initialize the player -> onLoad
   */
  onLoad: (data: OnLoadData) => void;
  /**
   * Called when the video starts loading.
   * @note onLoadStart -> initialize the player -> onLoad
   */
  onLoadStart: (data: OnLoadStartData) => void;
  /**
   * Called when the player playback state changes.
   */
  onPlaybackStateChange: (data: OnPlaybackStateChangeData) => void;
  /**
   * Called when the player playback rate changes.
   */
  onPlaybackRateChange: (rate: number) => void;
  /**
   * Called when the player progress changes.
   */
  onProgress: (data: OnProgressData) => void;
  /**
   * Called when the first frame of the video can be shown. On Android once per source, not
   * for audio only. On iOS once per source for every `VideoView` that shows the player, not
   * for audio only. On web on `loadeddata`, also for audio only.
   */
  onReadyToDisplay: () => void;
  /**
   * Called when the player seeks.
   */
  onSeek: (seekTime: number) => void;
  /**
   * Called when player receives timed metadata.
   * @platform Android, Ios
   */
  onTimedMetadata: (metadata: TimedMetadata) => void;
  /**
   * Called when a subtitle appears on screen, with its text (one string per line or cue),
   * and with an empty array when it goes away: the cue ends or the track is turned off (on
   * Android and iOS also when the source is replaced).
   * @platform Android, Ios
   */
  onTextTrackDataChanged: (texts: string[]) => void;
  /**
   * Called when the selected text track changes.
   * @param track - The newly selected text track, or null if no track is selected
   * @platform Android, Ios
   */
  onTrackChange: (track: TextTrack | null) => void;
  /**
   * Called when the set of available video renditions changes (e.g. once the
   * source's manifest has loaded), when the selected rendition changes, or -
   * on iOS only, since selection there is a cap rather than a hard lock -
   * when the actually-playing rendition changes under adaptive bitrate.
   */
  onVideoTrackChange: (data: VideoTrackChangeData) => void;
  /**
   * Called when the set of available audio tracks changes (e.g. once the
   * source's manifest has loaded), or when the selected track changes.
   * Audio selection is exact on both platforms - there's no separate
   * "actually playing" signal to reconcile.
   */
  onAudioTrackChange: (data: AudioTrackChangeData) => void;
  /**
   * Called when the volume of the player changes.
   */
  onVolumeChange: (data: OnVolumeChangeData) => void;
  /**
   * Called when the player status changes.
   */
  onStatusChange: (status: VideoPlayerStatus) => void;
  /**
   * Called once the ad decision for the current activation has resolved -
   * i.e. once it's known whether an ad will play. This is the signal to
   * drop any app-level ad-loading UI, whether or not an ad actually plays.
   */
  onAdsResolved: (data: AdsResolvedEvent) => void;
  /**
   * Called when an ad break (pre-roll/mid-roll/post-roll) starts. Content
   * playback is gated for the duration of the break.
   */
  onAdBreakStart: (data: AdBreakEvent) => void;
  /**
   * Called when an ad break ends and content playback is allowed to resume.
   */
  onAdBreakEnd: (data: AdBreakEvent) => void;
  /**
   * Called periodically while an ad is playing.
   */
  onAdProgress: (data: AdProgressInfo) => void;
  /**
   * Called when the currently playing ad starts.
   */
  onAdStart: (data: AdInfo) => void;
  /**
   * Called when the currently playing ad completes.
   */
  onAdComplete: (data: AdInfo) => void;
  /**
   * Called when the currently playing ad is skipped by the user.
   */
  onAdSkipped: (data: AdInfo) => void;
  /**
   * Called when the user clicks/taps through an ad.
   */
  onAdClicked: () => void;
  /**
   * Called when an ad request or ad playback error occurs. If `fatal` is
   * true, the ad break has ended and content playback will resume/start.
   */
  onAdError: (data: AdErrorEvent) => void;
  /**
   * Called when all ad breaks for the current source have completed.
   */
  onAllAdsCompleted: () => void;
  /**
   * Called when the native ad/playback gate state changes.
   */
  onAdStateChange: (state: VideoAdState) => void;
}

/**
 * Every client-side ad event as one tagged union: `type` is the event name, `data` its payload
 * (`undefined` for the events that carry none). Delivered through the single `onAdEvent`
 * listener, so an app that follows ads adds one listener instead of eleven.
 */
export type AdEvent =
  | { type: 'adsResolved'; data: AdsResolvedEvent }
  | { type: 'adBreakStart'; data: AdBreakEvent }
  | { type: 'adBreakEnd'; data: AdBreakEvent }
  | { type: 'adProgress'; data: AdProgressInfo }
  | { type: 'adStart'; data: AdInfo }
  | { type: 'adComplete'; data: AdInfo }
  | { type: 'adSkipped'; data: AdInfo }
  | { type: 'adClicked'; data: undefined }
  | { type: 'adError'; data: AdErrorEvent }
  | { type: 'allAdsCompleted'; data: undefined }
  | { type: 'adStateChange'; data: VideoAdState };

export interface JSVideoPlayerEvents {
  onError: (error: VideoRuntimeError) => void;
  /**
   * One listener for all ad events: `{ type, data }`, e.g. `{ type: 'adStart', data }`.
   * Equivalent to subscribing to each `onAd*` event; the individual events stay available.
   */
  onAdEvent: (event: AdEvent) => void;
}

export type AllPlayerEvents = VideoPlayerEvents & JSVideoPlayerEvents;

export interface VideoViewEvents {
  /**
   * Called when the video view's picture in picture state changes.
   * @param isInPictureInPicture Whether the video view is in picture in picture mode.
   */
  onPictureInPictureChange: (isInPictureInPicture: boolean) => void;
  /**
   * Called when the video view's fullscreen state changes.
   * @param fullscreen Whether the video view is in fullscreen mode.
   */
  onFullscreenChange: (fullscreen: boolean) => void;
  /**
   * Called when the video view will enter fullscreen mode.
   */
  willEnterFullscreen: () => void;
  /**
   * Called when the video view will exit fullscreen mode.
   */
  willExitFullscreen: () => void;
  /**
   * Called when the video view will enter picture in picture mode.
   */
  willEnterPictureInPicture: () => void;
  /**
   * Called when the video view will exit picture in picture mode.
   */
  willExitPictureInPicture: () => void;
}

export interface BandwidthData {
  /**
   * The bitrate of the video in bits per second.
   */
  bitrate: number;
  /**
   * The width of the video in pixels.
   * @platform android
   */
  width?: number;
  /**
   * The height of the video in pixels.
   * @platform Android
   */
  height?: number;
}

export interface OnLoadData {
  /**
   * The current time of the video in seconds.
   */
  currentTime: number;
  /**
   * The duration of the video in seconds.
   * @note NaN if the duration is unknown.
   */
  duration: number;
  /**
   * The height of the video in pixels.
   */
  height: number;
  /**
   * The width of the video in pixels.
   */
  width: number;
  /**
   * The orientation of the video.
   */
  orientation: VideoOrientation;
}

export interface VideoTrackChangeData {
  /** Every rendition currently known for this source, best first. */
  availableTracks: VideoTrack[];
  /** The id the user pinned via `selectVideoTrack`, or undefined for automatic. */
  selectedTrackId?: string;
  /**
   * The rendition actually being rendered right now. On Android this always
   * matches `selectedTrackId` (a hard lock). On iOS this is derived from the
   * player's access log and may differ from `selectedTrackId` - selection
   * there is a cap, not a guarantee - and is meaningful even under automatic
   * selection (no `selectedTrackId`).
   */
  activeTrackId?: string;
}

export interface AudioTrackChangeData {
  /** Every audio track currently known for this source. */
  availableTracks: AudioTrack[];
  /**
   * The id of the selected audio track: the one picked via `selectAudioTrack`
   * or, when none was picked, the player's default track. Undefined only while
   * no audio track is known yet. Same value as `player.selectedAudioTrackId`.
   */
  selectedTrackId?: string;
}

export type SourceType = 'local' | 'network';

export interface OnLoadStartData {
  /**
   * The type of the source.
   * @note `local` for local files, `network` for network sources.
   */
  sourceType: SourceType;
  /**
   * The source of the video.
   */
  source: VideoPlayerSourceBase;
}

export interface OnPlaybackStateChangeData {
  /**
   * Whether the video is playing.
   */
  isPlaying: boolean;
  /**
   * Whether the video is buffering.
   */
  isBuffering: boolean;
}

export interface OnProgressData {
  /**
   * The current time of the video in seconds.
   */
  currentTime: number;
  /**
   * The time that player is able to play with only buffer.
   */
  bufferDuration: number;
}

export type TimedMetadataObject = {
  value: string;
  identifier: string;
};

export interface TimedMetadata {
  /**
   * The timed metadata of the video.
   */
  metadata: Array<TimedMetadataObject>;
}

export interface OnVolumeChangeData {
  /**
   * The volume of the player (0.0 = 0%, 1.0 = 100%).
   */
  volume: number;
  /**
   * Whether the player is muted.
   */
  muted: boolean;
}

// Old names of the payload types (before 7.0.0 stable), kept so code that imports them
// still compiles.
/** @deprecated Use {@link OnLoadData}. */
export type onLoadData = OnLoadData;
/** @deprecated Use {@link OnLoadStartData}. */
export type onLoadStartData = OnLoadStartData;
/** @deprecated Use {@link OnPlaybackStateChangeData}. */
export type onPlaybackStateChangeData = OnPlaybackStateChangeData;
/** @deprecated Use {@link OnProgressData}. */
export type onProgressData = OnProgressData;
/** @deprecated Use {@link OnVolumeChangeData}. */
export type onVolumeChangeData = OnVolumeChangeData;

type CheckAllAndOnly<T, A extends readonly (keyof T)[]> =
  // Missing keys?
  Exclude<keyof T, A[number]> extends never
    ? // Extra keys?
      Exclude<A[number], keyof T> extends never
      ? A
      : ['Extra keys', Exclude<A[number], keyof T>]
    : ['Missing keys', Exclude<keyof T, A[number]>];

function allKeysOf<T>() {
  return <A extends readonly (keyof T)[]>(...arr: A): CheckAllAndOnly<T, A> => {
    return arr as CheckAllAndOnly<T, A>;
  };
}

export const ALL_PLAYER_EVENTS: (keyof AllPlayerEvents)[] =
  allKeysOf<AllPlayerEvents>()(
    'onAudioBecomingNoisy',
    'onAudioFocusChange',
    'onBandwidthUpdate',
    'onBuffer',
    'onControlsVisibleChange',
    'onEnd',
    'onError',
    'onAdEvent',
    'onExternalPlaybackChange',
    'onLoad',
    'onLoadStart',
    'onPlaybackStateChange',
    'onPlaybackRateChange',
    'onProgress',
    'onReadyToDisplay',
    'onSeek',
    'onTimedMetadata',
    'onTextTrackDataChanged',
    'onTrackChange',
    'onVideoTrackChange',
    'onAudioTrackChange',
    'onVolumeChange',
    'onStatusChange',
    'onAdsResolved',
    'onAdBreakStart',
    'onAdBreakEnd',
    'onAdProgress',
    'onAdStart',
    'onAdComplete',
    'onAdSkipped',
    'onAdClicked',
    'onAdError',
    'onAllAdsCompleted',
    'onAdStateChange'
  );

export const ALL_VIEW_EVENTS: (keyof VideoViewEvents)[] =
  allKeysOf<VideoViewEvents>()(
    'onPictureInPictureChange',
    'onFullscreenChange',
    'willEnterFullscreen',
    'willExitFullscreen',
    'willEnterPictureInPicture',
    'willExitPictureInPicture'
  );
