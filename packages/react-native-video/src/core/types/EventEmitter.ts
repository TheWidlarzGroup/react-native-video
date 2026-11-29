import type {
  AudioTrackChangeData,
  BandwidthData,
  OnLoadData,
  OnLoadStartData,
  OnPlaybackStateChangeData,
  OnProgressData,
  OnVolumeChangeData,
  TimedMetadata,
  VideoTrackChangeData,
} from './Events';
import type { PlayerErrorEvent } from '../../spec/nitro/VideoPlayerEventEmitter.nitro';
import type { TextTrack } from './TextTrack';
import type { VideoPlayerStatus } from './VideoPlayerStatus';
import type {
  AdBreakEvent,
  AdErrorEvent,
  AdInfo,
  AdProgressInfo,
  AdsResolvedEvent,
  VideoAdState,
} from './VideoAdsConfig';

/**
 * A subscription that can be used to remove a listener.
 */
export interface ListenerSubscription {
  remove(): void;
}

/**
 * Base interface for the video player event emitter.
 * Both native (Nitro) and web implementations must conform to this interface.
 */
export interface VideoPlayerEventEmitterBase {
  addOnAudioBecomingNoisyListener(listener: () => void): ListenerSubscription;
  addOnAudioFocusChangeListener(
    listener: (hasAudioFocus: boolean) => void
  ): ListenerSubscription;
  addOnBandwidthUpdateListener(
    listener: (data: BandwidthData) => void
  ): ListenerSubscription;
  addOnBufferListener(
    listener: (buffering: boolean) => void
  ): ListenerSubscription;
  addOnControlsVisibleChangeListener(
    listener: (visible: boolean) => void
  ): ListenerSubscription;
  addOnEndListener(listener: () => void): ListenerSubscription;
  addOnErrorListener(
    listener: (error: PlayerErrorEvent) => void
  ): ListenerSubscription;
  addOnExternalPlaybackChangeListener(
    listener: (externalPlaybackActive: boolean) => void
  ): ListenerSubscription;
  addOnLoadListener(listener: (data: OnLoadData) => void): ListenerSubscription;
  addOnLoadStartListener(
    listener: (data: OnLoadStartData) => void
  ): ListenerSubscription;
  addOnPlaybackStateChangeListener(
    listener: (data: OnPlaybackStateChangeData) => void
  ): ListenerSubscription;
  addOnPlaybackRateChangeListener(
    listener: (rate: number) => void
  ): ListenerSubscription;
  addOnProgressListener(
    listener: (data: OnProgressData) => void
  ): ListenerSubscription;
  addOnReadyToDisplayListener(listener: () => void): ListenerSubscription;
  addOnSeekListener(listener: (position: number) => void): ListenerSubscription;
  addOnStatusChangeListener(
    listener: (status: VideoPlayerStatus) => void
  ): ListenerSubscription;
  addOnTimedMetadataListener(
    listener: (data: TimedMetadata) => void
  ): ListenerSubscription;
  addOnTextTrackDataChangedListener(
    listener: (data: string[]) => void
  ): ListenerSubscription;
  addOnTrackChangeListener(
    listener: (track: TextTrack | null) => void
  ): ListenerSubscription;
  addOnVideoTrackChangeListener(
    listener: (data: VideoTrackChangeData) => void
  ): ListenerSubscription;
  addOnAudioTrackChangeListener(
    listener: (data: AudioTrackChangeData) => void
  ): ListenerSubscription;
  addOnVolumeChangeListener(
    listener: (data: OnVolumeChangeData) => void
  ): ListenerSubscription;
  addOnAdsResolvedListener(
    listener: (data: AdsResolvedEvent) => void
  ): ListenerSubscription;
  addOnAdBreakStartListener(
    listener: (data: AdBreakEvent) => void
  ): ListenerSubscription;
  addOnAdBreakEndListener(
    listener: (data: AdBreakEvent) => void
  ): ListenerSubscription;
  addOnAdProgressListener(
    listener: (data: AdProgressInfo) => void
  ): ListenerSubscription;
  addOnAdStartListener(listener: (data: AdInfo) => void): ListenerSubscription;
  addOnAdCompleteListener(
    listener: (data: AdInfo) => void
  ): ListenerSubscription;
  addOnAdSkippedListener(
    listener: (data: AdInfo) => void
  ): ListenerSubscription;
  addOnAdClickedListener(listener: () => void): ListenerSubscription;
  addOnAdErrorListener(
    listener: (data: AdErrorEvent) => void
  ): ListenerSubscription;
  addOnAllAdsCompletedListener(listener: () => void): ListenerSubscription;
  addOnAdStateChangeListener(
    listener: (state: VideoAdState) => void
  ): ListenerSubscription;
  clearAllListeners(): void;
}
