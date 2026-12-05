import type { HybridObject } from 'react-native-nitro-modules';
import type {
  AudioTrackChangeData,
  BandwidthData,
  OnLoadData,
  OnPlaybackStateChangeData,
  OnProgressData,
  OnVolumeChangeData,
  SourceType,
  TimedMetadata,
  VideoTrackChangeData,
} from '../../core/types/Events';
import type { TextTrack } from '../../core/types/TextTrack';
import type { VideoPlayerStatus } from '../../core/types/VideoPlayerStatus';
import type {
  AdBreakEvent,
  AdErrorEvent,
  AdInfo,
  AdProgressInfo,
  AdsResolvedEvent,
  VideoAdState,
} from '../../core/types/VideoAdsConfig';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { VideoPlayerEvents } from '../../core/types/Events';

import type { VideoPlayerSource } from './VideoPlayerSource.nitro';

// Nitrogen names the generated structs (and their files, `onLoadData.hpp`, `JonLoadData.hpp`)
// after the interface. The public types are PascalCase (`OnLoadData`); these keep the
// native names, so the generated code and the native code that uses it stay as they are.
export interface onLoadData extends OnLoadData {}
export interface onPlaybackStateChangeData extends OnPlaybackStateChangeData {}
export interface onProgressData extends OnProgressData {}
export interface onVolumeChangeData extends OnVolumeChangeData {}

/**
 * Native payload of `onLoadStart`. Same shape as the public `OnLoadStartData`, but `source`
 * is the hybrid `VideoPlayerSource`, which is what the native side passes. The public type
 * declares `VideoPlayerSourceBase`, and nitrogen would generate a plain struct for it.
 */
export interface onLoadStartData {
  sourceType: SourceType;
  source: VideoPlayerSource;
}

// Not `ListenerSubscription`: Nitrogen names the generated header after the type, and with
// `use_frameworks!` a second Nitro library with a `ListenerSubscription.hpp` (VisionCamera v5)
// makes one of the two headers unreachable, so the app does not build.
export interface VideoListenerSubscription {
  remove(): void;
}

/**
 * An asynchronous native error, as the native player reports it to `onError` listeners.
 * The JS player turns it into a `VideoRuntimeError`.
 */
export interface PlayerErrorEvent {
  /** The error code, e.g. `player/playback-failed`. */
  code: string;
  /** What went wrong, as the native player describes it. */
  message: string;
}

export interface VideoPlayerEventEmitter extends HybridObject<{
  ios: 'swift';
  android: 'kotlin';
}> {
  /**
   * Adds a listener for the `onAudioBecomingNoisy` event.
   * @see {@link VideoPlayerEvents.onAudioBecomingNoisy}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAudioBecomingNoisyListener(
    listener: () => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAudioFocusChange` event.
   * @see {@link VideoPlayerEvents.onAudioFocusChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAudioFocusChangeListener(
    listener: (hasAudioFocus: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onBandwidthUpdate` event.
   * @see {@link VideoPlayerEvents.onBandwidthUpdate}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnBandwidthUpdateListener(
    listener: (data: BandwidthData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onBuffer` event.
   * @see {@link VideoPlayerEvents.onBuffer}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnBufferListener(
    listener: (buffering: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onControlsVisibleChange` event.
   * @see {@link VideoPlayerEvents.onControlsVisibleChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnControlsVisibleChangeListener(
    listener: (visible: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onEnd` event.
   * @see {@link VideoPlayerEvents.onEnd}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnEndListener(listener: () => void): VideoListenerSubscription;

  /**
   * Adds a listener for asynchronous native errors (e.g. a source that fails to load,
   * or playback that fails later). Delivered to JS as the `onError` event.
   * @see {@link VideoPlayerEvents.onError}
   * @param listener - The listener to add. It receives the error's code and message as
   * separate fields (errors thrown by native methods still carry them encoded in the message).
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnErrorListener(
    listener: (error: PlayerErrorEvent) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onExternalPlaybackChange` event.
   * @see {@link VideoPlayerEvents.onExternalPlaybackChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnExternalPlaybackChangeListener(
    listener: (externalPlaybackActive: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onLoad` event.
   * @see {@link VideoPlayerEvents.onLoad}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnLoadListener(
    listener: (data: onLoadData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onLoadStart` event.
   * @see {@link VideoPlayerEvents.onLoadStart}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnLoadStartListener(
    listener: (data: onLoadStartData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onPlaybackStateChange` event.
   * @see {@link VideoPlayerEvents.onPlaybackStateChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnPlaybackStateChangeListener(
    listener: (data: onPlaybackStateChangeData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onPlaybackRateChange` event.
   * @see {@link VideoPlayerEvents.onPlaybackRateChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnPlaybackRateChangeListener(
    listener: (rate: number) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onProgress` event.
   * @see {@link VideoPlayerEvents.onProgress}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnProgressListener(
    listener: (data: onProgressData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onReadyToDisplay` event.
   * @see {@link VideoPlayerEvents.onReadyToDisplay}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnReadyToDisplayListener(listener: () => void): VideoListenerSubscription;

  /**
   * Adds a listener for the `onSeek` event.
   * @see {@link VideoPlayerEvents.onSeek}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnSeekListener(
    listener: (position: number) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onStatusChange` event.
   * @see {@link VideoPlayerEvents.onStatusChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnStatusChangeListener(
    listener: (status: VideoPlayerStatus) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onTimedMetadata` event.
   * @see {@link VideoPlayerEvents.onTimedMetadata}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnTimedMetadataListener(
    listener: (data: TimedMetadata) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onTextTrackDataChanged` event.
   * @see {@link VideoPlayerEvents.onTextTrackDataChanged}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnTextTrackDataChangedListener(
    listener: (data: string[]) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onTrackChange` event.
   * @see {@link VideoPlayerEvents.onTrackChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnTrackChangeListener(
    listener: (track: TextTrack | null) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onVideoTrackChange` event.
   * @see {@link VideoPlayerEvents.onVideoTrackChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnVideoTrackChangeListener(
    listener: (data: VideoTrackChangeData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAudioTrackChange` event.
   * @see {@link VideoPlayerEvents.onAudioTrackChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAudioTrackChangeListener(
    listener: (data: AudioTrackChangeData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onVolumeChange` event.
   * @see {@link VideoPlayerEvents.onVolumeChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnVolumeChangeListener(
    listener: (data: onVolumeChangeData) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdsResolved` event.
   * @see {@link VideoPlayerEvents.onAdsResolved}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdsResolvedListener(
    listener: (data: AdsResolvedEvent) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdBreakStart` event.
   * @see {@link VideoPlayerEvents.onAdBreakStart}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdBreakStartListener(
    listener: (data: AdBreakEvent) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdBreakEnd` event.
   * @see {@link VideoPlayerEvents.onAdBreakEnd}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdBreakEndListener(
    listener: (data: AdBreakEvent) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdProgress` event.
   * @see {@link VideoPlayerEvents.onAdProgress}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdProgressListener(
    listener: (data: AdProgressInfo) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdStart` event.
   * @see {@link VideoPlayerEvents.onAdStart}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdStartListener(
    listener: (data: AdInfo) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdComplete` event.
   * @see {@link VideoPlayerEvents.onAdComplete}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdCompleteListener(
    listener: (data: AdInfo) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdSkipped` event.
   * @see {@link VideoPlayerEvents.onAdSkipped}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdSkippedListener(
    listener: (data: AdInfo) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdClicked` event.
   * @see {@link VideoPlayerEvents.onAdClicked}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdClickedListener(listener: () => void): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdError` event.
   * @see {@link VideoPlayerEvents.onAdError}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdErrorListener(
    listener: (data: AdErrorEvent) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAllAdsCompleted` event.
   * @see {@link VideoPlayerEvents.onAllAdsCompleted}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAllAdsCompletedListener(listener: () => void): VideoListenerSubscription;

  /**
   * Adds a listener for the `onAdStateChange` event.
   * @see {@link VideoPlayerEvents.onAdStateChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnAdStateChangeListener(
    listener: (state: VideoAdState) => void
  ): VideoListenerSubscription;

  /**
   * Clears all listeners from the event emitter.
   */
  clearAllListeners(): void;
}
