export interface LivePlaybackParams {
  /**
   * Minimum playback speed for catching up to target live offset.
   * @platform android
   */
  minPlaybackSpeed?: number;
  /**
   * Maximum playback speed for catching up to target live offset.
   * @platform android
   */
  maxPlaybackSpeed?: number;
  /**
   * Maximum allowed live offset. The player won’t exceed this limit.
   * @platform android
   */
  maxOffsetMs?: number;
  /**
   * Minimum allowed live offset. The player won’t go below this limit.
   * @platform android
   */
  minOffsetMs?: number;
  /**
   * Target live offset. The player will try to maintain this offset.
   * @platform android, ios, visionOS, tvOS
   */
  targetOffsetMs?: number;
}

interface Resolution {
  width: number;
  height: number;
}

export type BufferingStrategy =
  | 'default'
  | 'disableBuffering'
  | 'dependingOnMemory';

export interface BufferConfig {
  /**
   * Configuration for live playback.
   */
  livePlayback?: LivePlaybackParams;

  // -------- Android specific options --------
  // A duration that is left out follows the ones that are set: its default moves where Media3
  // needs `bufferForPlayback…` <= `minBufferMs` <= `maxBufferMs`.

  /**
   * Minimum duration (ms) the player will attempt to keep buffered.
   * @default 5000
   * @platform android
   */
  minBufferMs?: number;
  /**
   * Maximum duration (ms) the player will attempt to keep buffered.
   * @default 10000
   * @platform android
   */
  maxBufferMs?: number;
  /**
   * Duration (ms) of media that must be buffered for playback to start or resume following a user action such as a seek.
   * @default 1000
   * @platform android
   */
  bufferForPlaybackMs?: number;
  /**
   * Duration (ms) of media that must be buffered for playback to resume after a rebuffer.
   * @default 2000
   * @platform android
   */
  bufferForPlaybackAfterRebufferMs?: number;
  /**
   * Duration (ms) of media that must be buffered before it can be played from the back buffer.
   * @platform android
   */
  backBufferDurationMs?: number;
  /**
   * How the player decides whether to keep loading ahead.
   * - `default`: load until the buffer durations above are reached.
   * - `disableBuffering`: load only what playback needs to start or resume (the
   *   `bufferForPlayback…` durations) and nothing ahead of that. Expect more rebuffering.
   * - `dependingOnMemory`: like `default`, but loading pauses while the app is short on
   *   memory (see `maxHeapAllocationPercent` and `minBufferMemoryReservePercent`).
   * @default 'default'
   * @platform android
   */
  bufferingStrategy?: BufferingStrategy;
  /**
   * With `bufferingStrategy: 'dependingOnMemory'`: the share (0 to 1) of the app's heap
   * the buffer may take before loading pauses.
   * @default 1
   * @platform android
   */
  maxHeapAllocationPercent?: number;
  /**
   * With `bufferingStrategy: 'dependingOnMemory'`: the share (0 to 1) of the app's heap
   * to keep free. Loading pauses when less is free and more than 2 seconds are buffered.
   * @default 0
   * @platform android
   */
  minBufferMemoryReservePercent?: number;

  // -------- iOS specific options --------

  /**
   * The preferred duration (ms) of media that the player will attempt to retain in the buffer.
   * @platform ios, visionOS, tvOS
   */
  preferredForwardBufferDurationMs?: number;
  /**
   * The desired limit, in bits per second, of network bandwidth used for loading the current item. `0` is no limit.
   *
   * You can use {@linkcode preferredPeakBitRateForExpensiveNetworks} to set a different bit rate when on an expensive network (e.g. cellular).
   *
   * On Android this is applied as `TrackSelectionParameters.maxVideoBitrate`.
   * @platform android, ios, visionOS, tvOS
   */
  preferredPeakBitRate?: number;
  /**
   * The preferred maximum resolution of the video. A width and height of `0` is no limit.
   *
   * You can use {@linkcode preferredMaximumResolutionForExpensiveNetworks} to set a different resolution when on an expensive network (e.g. cellular).
   *
   * On Android this is applied as `TrackSelectionParameters.maxVideoSize`.
   * @platform android, ios, visionOS, tvOS
   */
  preferredMaximumResolution?: Resolution;
  /**
   * The desired limit, in bits per second, of network bandwidth used for loading the current item when on an expensive network (e.g. cellular).
   * @platform ios, visionOS, tvOS
   */
  preferredPeakBitRateForExpensiveNetworks?: number;
  /**
   * The preferred maximum resolution of the video when on an expensive network (e.g. cellular).
   * @platform ios, visionOS, tvOS
   */
  preferredMaximumResolutionForExpensiveNetworks?: Resolution;

  /**
   * Whether the player may delay playback to avoid stalling. With `false`, playback starts
   * as soon as `play()` is called and may stall while the buffer fills, which helps
   * low-latency streams and playback kept in sync with other devices.
   * @default true
   * @platform ios
   */
  automaticallyWaitsToMinimizeStalling?: boolean;
}
