package com.margelo.nitro.video

import android.app.ActivityManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.MainThread
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.Tracks
import androidx.media3.datasource.HttpDataSource
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import java.io.IOException
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.common.ParserException
import androidx.media3.exoplayer.upstream.DefaultAllocator
import androidx.media3.extractor.metadata.emsg.EventMessage
import androidx.media3.extractor.metadata.id3.Id3Frame
import androidx.media3.extractor.metadata.id3.TextInformationFrame
import androidx.media3.ui.PlayerView
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.twg.video.core.LibraryError
import com.twg.video.core.PlayerError
import com.twg.video.core.VideoManager
import com.twg.video.core.extensions.updateService
import com.twg.video.core.player.BufferDurations
import com.twg.video.core.player.BufferingStrategyLoadControl
import com.twg.video.core.player.DroppedPlayerCleaner
import com.twg.video.core.player.WeakAnalyticsListener
import com.twg.video.core.player.WeakPlayerListener
import com.twg.video.core.recivers.AudioBecomingNoisyReceiver
import com.twg.video.core.services.playback.VideoPlaybackService
import com.twg.video.core.services.playback.VideoPlaybackServiceConnection
import com.twg.video.core.utils.AudioTrackUtils
import com.twg.video.core.utils.TextTrackUtils
import com.twg.video.core.utils.Threading.runOnMainThread
import com.twg.video.core.utils.Threading.runOnMainThreadSync
import com.twg.video.core.utils.VideoOrientationUtils
import com.twg.video.core.utils.VideoTrackUtils
import com.twg.video.view.VideoView
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

// Values from JS, checked before they reach ExoPlayer. JS already ignores NaN and ±Infinity;
// these also guard callers that bypass it. Each setter checks first, before anything else.

/**
 * The speed for a rate, or null to ignore it. PlaybackParameters throws (on the main thread)
 * for a speed that is not a finite float above 0, so the check is on the float: a double too
 * large for a float is ignored, and 0, a negative rate or one too small for a float (1e-50
 * becomes 0f) give 0f, which pauses, as rate 0 always did.
 */
internal fun playbackSpeedFor(rate: Double): Float? {
  val speed = rate.toFloat()
  if (!speed.isFinite()) return null
  return if (speed <= 0f) 0f else speed
}

/** The volume for a value, or null to ignore it: clamped to 0-1, as documented. */
internal fun volumeFor(value: Double): Double? =
  if (value.isFinite()) value.coerceIn(0.0, 1.0) else null

/**
 * The position in ms for a seek time, or null to ignore it. NaN is no position. With a known
 * duration the time is clamped to it, as on iOS (±Infinity included); with none, +Infinity
 * is ignored and any other time is kept from 0.
 */
internal fun seekPositionMsFor(seconds: Double, durationSeconds: Double): Long? {
  if (seconds.isNaN()) return null
  val end = if (durationSeconds.isFinite() && durationSeconds > 0) durationSeconds else Double.POSITIVE_INFINITY
  val target = seconds.coerceIn(0.0, end)
  if (!target.isFinite()) return null
  return (target * 1000).toLong()
}

// Not setPlaybackSpeed: Player has a member with that name, and a member wins over an extension.
// That one passes 0 on to PlaybackParameters, which throws for it.
internal fun Player.applyPlaybackSpeed(speed: Float) {
  if (speed <= 0f) {
    pause()
    return
  }

  playbackParameters = playbackParameters.withSpeed(speed)
}

@UnstableApi
@DoNotStrip
class HybridVideoPlayer() : HybridVideoPlayerSpec(), AutoCloseable {
  override lateinit var source: HybridVideoPlayerSourceSpec
  override var eventEmitter = HybridVideoPlayerEventEmitter()
    set(value) {
      if (field != value) {
        audioBecomingNoisyReceiver.setEventEmitter(value)
      }
      field = value
    }

  private var allocator: DefaultAllocator? = null
  private var context = NitroModules.applicationContext
    ?: run {
    throw LibraryError.ApplicationContextNotFound
  }

  // What the getters called from JS read (see PlayerStateCache), so they don't wait for the
  // main thread. Published by the main thread after every change to the player.
  private val state = PlayerStateCache()

  var player: ExoPlayer = runOnMainThreadSync {
    // Build Temporary player that will be replaced when source is loaded
    return@runOnMainThreadSync ExoPlayer.Builder(context).build().apply {
      // replaceSourceAsync() before initialize() loads the source into this player, which has no
      // playerListener. The copy itself listens: a listener that captures this object would keep
      // a player that JS dropped without release() alive.
      addListener(state)
    }
  }

  // Releases the native player if this object is dropped without release().
  private val trackedPlayer = DroppedPlayerCleaner.track(this, player)

  var loadedWithSource = false
  private val releaseStarted = AtomicBoolean(false)
  internal val isReleaseStarted: Boolean
    get() = releaseStarted.get()

  /**
   * The promise of the load in flight (`initialize()`, `preload()`, `replaceSourceAsync()`),
   * main thread only. It resolves once that source has loaded (`onLoad`), and also when it ends,
   * fails or is stopped first: a failure is reported once, through `onError`, as before. A newer load or
   * `release()` that comes first rejects it with `player/cancelled`, as on iOS, so a superseded
   * load does not report success.
   */
  private var pendingLoad: Promise<Unit>? = null

  @MainThread
  private fun beginPendingLoad(promise: Promise<Unit>) {
    pendingLoad?.reject(PlayerError.Cancelled)
    pendingLoad = promise
  }

  @MainThread
  private fun settlePendingLoad() {
    val promise = pendingLoad ?: return
    pendingLoad = null
    promise.resolve(Unit)
  }

  @MainThread
  private fun cancelPendingLoad() {
    val promise = pendingLoad ?: return
    pendingLoad = null
    promise.reject(PlayerError.Cancelled)
  }

  /**
   * Runs the main-thread part of a load and returns its promise. The part is posted, not run
   * through `Promise.async`: posts from the JS thread keep their order, so a
   * `replaceSourceAsync()` called right after `initialize()` always finds that load in flight.
   */
  private fun startLoad(body: (Promise<Unit>) -> Unit): Promise<Unit> {
    val promise = Promise<Unit>()
    runOnMainThread {
      try {
        body(promise)
      } catch (error: Throwable) {
        if (pendingLoad === promise) pendingLoad = null
        promise.reject(error)
      }
    }
    return promise
  }
  private var currentPlayerView: WeakReference<PlayerView>? = null

  var wasAutoPaused = false

  // Buffer Config
  private var bufferConfig: BufferConfig? = null
    get() = source.config.bufferConfig

  // Time updates
  private val progressHandler = Handler(Looper.getMainLooper())
  private var progressRunnable: Runnable? = null

  /**
   * Whether `onLoad` was already emitted for the source the player currently holds. The player
   * returns to `STATE_READY` after every rebuffer and every seek, and `onLoad` must not follow
   * it there: it is a once-per-source event, as on iOS and in v6.
   */
  private var loadReportedForSource = false

  /**
   * Whether `onReadyToDisplay` was already emitted for the current source. It describes the
   * first frame of a source, so it comes once, and not again after a seek, a rebuffer or a new
   * surface (fullscreen, picture-in-picture).
   */
  private var readyToDisplayReportedForSource = false

  /**
   * Whether the video renderer has drawn a frame of the current source. Media3 can draw it
   * before `STATE_READY`, so it is kept until `onLoad` has gone out.
   */
  private var firstFrameRenderedForSource = false

  /**
   * Emits `onReadyToDisplay` once the source is loaded and its first frame is on screen. A
   * source without video never draws a frame and never gets it, as on iOS, so a poster can
   * stay up as artwork.
   */
  private fun reportReadyToDisplayIfDue() {
    if (readyToDisplayReportedForSource || !loadReportedForSource || !firstFrameRenderedForSource) {
      return
    }
    readyToDisplayReportedForSource = true
    eventEmitter.onReadyToDisplay()
  }

  // Listeners
  private val audioBecomingNoisyReceiver = AudioBecomingNoisyReceiver()

  // Service Connection
  private val videoPlaybackServiceConnection = VideoPlaybackServiceConnection(WeakReference(this), context)

  // Text track selection state
  private var selectedExternalTrackIndex: Int? = null
  // The text track last reported by onTrackChange, null for none.
  private var emittedTextTrackId: String? = null
  // Whether the last onTextTrackDataChanged reported text (a `[]` is due when it goes away).
  private var isTextTrackDataShown = false

  // Video track (quality) selection state. The whole VideoTrack is kept, not just its id, so the
  // pick can be resolved again by resolution/bitrate after the track set changes and ids shift.
  private var requestedVideoTrack: VideoTrack? = null
  private var lastVideoTrackChangeSignature: String? = null

  // Audio track selection state. The whole AudioTrack is kept, not just its id, so the pick can be
  // resolved again by language/label/channels after the track set changes and ids shift.
  private var requestedAudioTrack: AudioTrack? = null
  private var lastAudioTrackChangeSignature: String? = null
  // A pick that switches tracks lands asynchronously: ExoPlayer re-runs selection and reports the
  // result through onTracksChanged. While a switch is on its way, audioSwitchFromId is the track
  // that was playing when it was asked for, so the event goes out once, with the new track.
  private var audioSwitchPending = false
  private var audioSwitchFromId: String? = null
  // The track ExoPlayer picks on its own for this source, seen while no pick is in force.
  private var defaultAudioTrackId: String? = null
  // Fallback for a pick that is cleared while the default isn't known (see selectAudioTrack): if
  // the selection turns out not to change, no onTracksChanged follows, so acknowledge it here.
  private val audioSwitchAckRunnable = Runnable {
    if (!audioSwitchPending || releaseStarted.get()) return@Runnable
    audioSwitchPending = false
    audioSwitchFromId = null
    emitAudioTrackChange(force = true)
  }

  private companion object {
    const val DEFAULT_PROGRESS_UPDATE_INTERVAL_MS = 250L
    // As in JS (numericInput.ts) and on iOS
    const val MAX_PROGRESS_UPDATE_INTERVAL_MS = 1_000_000_000_000L
    const val AUDIO_SWITCH_ACK_TIMEOUT_MS = 300L
    private const val TAG = "HybridVideoPlayer"
  }

  override var status: VideoPlayerStatus = VideoPlayerStatus.IDLE
    set(value) {
      if (field != value) {
        eventEmitter.onStatusChange(value)
      }
      field = value
    }

  // Written on the main thread, read from any thread.
  @Volatile
  override var showNotificationControls: Boolean = false
    get() = field
    set(value) {
      runOnMainThreadSync {
        field = value
        VideoPlaybackService.updateService(videoPlaybackServiceConnection)
      }
    }

  // Player Properties. Read from JS, they return the copy in [state] and never wait for the main
  // thread (#4820); read on the main thread, they ask the player itself. Writes from JS set the
  // copy at once and are applied to the player on the main thread. A value that the player would
  // ignore is checked first, so it does not reach the copy.
  override var currentTime: Double
    get() = if (isMainThread()) player.currentPosition.toDouble() / 1000.0 else state.currentTimeSeconds
    set(value) {
      if (value.isNaN()) return
      // The copy is clamped to the duration it knows, the seek itself on the main thread, to the
      // source the player has then: replaceSourceAsync() may be on its way when JS seeks. Before
      // the duration is known the seek waits for it (see seekToSeconds).
      writeOnMain(
        PlayerStateCache.Field.POSITION,
        { requestPosition(seekPositionMsFor(value, durationSeconds)) }
      ) {
        seekToSeconds(value)
      }
    }

  // A seek requested before the duration is known (before onLoad); the latest one wins. It runs
  // as soon as the timeline gives the duration, clamped to it, as iOS does at readyToPlay.
  private var pendingSeekSeconds: Double? = null

  // Seeks to `seconds`, clamped to [0, duration]. Before the duration is known the seek waits.
  private fun seekToSeconds(seconds: Double) {
    if (seconds.isNaN()) return
    val durationMs = player.duration
    if (durationMs == C.TIME_UNSET) {
      // Without a known end, an infinite target means nothing.
      if (seconds.isInfinite() && seconds > 0) return
      val target = seconds.coerceAtLeast(0.0)
      // A source that is ready and still has no duration (a progressive live stream, a file
      // without a length) never gets one: seek there unclamped, as before, instead of waiting.
      if (player.playbackState == Player.STATE_READY) {
        pendingSeekSeconds = null
        player.seekTo((target * 1000).toLong())
        return
      }
      pendingSeekSeconds = target
      return
    }
    pendingSeekSeconds = null
    val targetMs = seekPositionMsFor(seconds, durationMs / 1000.0) ?: return
    player.seekTo(targetMs)
  }

  // Clamped once the duration is known; unclamped once the player is ready without one.
  private fun runPendingSeek() {
    val pending = pendingSeekSeconds ?: return
    if (player.duration == C.TIME_UNSET && player.playbackState != Player.STATE_READY) return
    seekToSeconds(pending)
  }

  // volume defined by user. Written on the main thread, read from any thread.
  @Volatile
  var userVolume: Double = 1.0

  // Last onPlaybackStateChange sent. ExoPlayer reports the same state through both
  // onPlaybackStateChanged and onIsPlayingChanged (e.g. at the end of a clip); send changes only.
  private var lastPlaybackState: Pair<Boolean, Boolean>? = null

  private fun emitPlaybackStateIfChanged(isPlaying: Boolean, isBuffering: Boolean) {
    val state = isPlaying to isBuffering
    if (state == lastPlaybackState) return
    lastPlaybackState = state
    eventEmitter.onPlaybackStateChange(onPlaybackStateChangeData(isPlaying = isPlaying, isBuffering = isBuffering))
  }

  // What the last onVolumeChange carried. A write is reported by the setter (the player that
  // initialize() replaces has no listener) and by onVolumeChanged; send changes only.
  private var reportedVolume: Pair<Double, Boolean> = 1.0 to false

  // Runs on the main thread, where volume and muted read the player and not the getters' copy.
  @MainThread
  private fun emitVolumeChangeIfChanged() {
    val current = volume to muted
    if (current == reportedVolume) return
    reportedVolume = current
    eventEmitter.onVolumeChange(onVolumeChangeData(volume = current.first, muted = current.second))
  }

  // What the last onControlsVisibleChange carried; a new player has no controls.
  private var reportedControlsVisible = false

  /** Called by the view that draws this player, and with false when it stops drawing it. */
  @MainThread
  internal fun emitControlsVisibleIfChanged(visible: Boolean) {
    if (isReleaseStarted || visible == reportedControlsVisible) return
    reportedControlsVisible = visible
    eventEmitter.onControlsVisibleChange(visible)
  }

  override var volume: Double
    get() = if (isMainThread()) player.volume.toDouble() else state.playerVolume.toDouble()
    set(value) {
      val volume = volumeFor(value) ?: return
      // Set here too, so an unmute right after this write asks for this volume.
      userVolume = volume
      writeOnMain(PlayerStateCache.Field.VOLUME, { requestVolume(volume.toFloat()) }) {
        userVolume = volume
        player.volume = volume.toFloat()
        emitVolumeChangeIfChanged()
      }
    }

  override val duration: Double
    get() {
      if (!isMainThread()) return state.durationSeconds
      val duration = player.duration
      return if (duration == C.TIME_UNSET) Double.NaN else duration.toDouble() / 1000.0
    }

  override var loop: Boolean
    get() = if (isMainThread()) player.repeatMode == Player.REPEAT_MODE_ONE else state.isRepeatOne
    set(value) {
      writeOnMain(PlayerStateCache.Field.REPEAT, { requestRepeat(value) }) {
        player.repeatMode = if (value) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
      }
    }

  override var muted: Boolean
    get() = if (isMainThread()) player.volume == 0f else state.playerVolume == 0f
    set(value) {
      // Unmuting asks for the user's volume; a write that changes nothing keeps the copy.
      val requested = when {
        value == (state.playerVolume == 0f) -> null
        value -> 0f
        else -> userVolume.toFloat()
      }
      writeOnMain(PlayerStateCache.Field.VOLUME, { requestVolume(requested) }) {
        if (value == muted) return@writeOnMain

        if (value) {
          userVolume = volume
          player.volume = 0f
        } else {
          player.volume = userVolume.toFloat()
        }
        emitVolumeChangeIfChanged()
      }
    }

  override var rate: Double
    get() = if (isMainThread()) player.playbackParameters.speed.toDouble() else state.playbackSpeed.toDouble()
    set(value) {
      val speed = playbackSpeedFor(value) ?: return
      // A rate of 0 or less pauses and leaves the speed as it is (see applyPlaybackSpeed).
      if (speed <= 0f) {
        pause()
        return
      }
      writeOnMain(PlayerStateCache.Field.SPEED, { requestSpeed(speed) }) {
        player.applyPlaybackSpeed(speed)
      }
    }

  private fun isMainThread() = Looper.myLooper() == Looper.getMainLooper()

  /**
   * A write to the player. On the main thread it is applied at once. From JS, [request] sets the
   * value in [state] first, so the getters return it right away, and [apply] runs on the main
   * thread, after which [state] is published again from the player.
   */
  private inline fun writeOnMain(
    field: PlayerStateCache.Field,
    request: PlayerStateCache.() -> Unit,
    crossinline apply: () -> Unit
  ) {
    if (isMainThread()) {
      apply()
      state.publish(player)
      return
    }
    state.request()
    runOnMainThread {
      try {
        apply()
      } finally {
        state.applied(field, player)
      }
    }
  }

  override var mixAudioMode: MixAudioMode = MixAudioMode.AUTO
    set(value) {
      field = value
      VideoManager.audioFocusManager.requestAudioFocusUpdate()
    }

  // iOS only property
  override var ignoreSilentSwitchMode: IgnoreSilentSwitchMode = IgnoreSilentSwitchMode.AUTO

  // iOS only property - no-op on Android
  override var disableAudioSessionManagement: Boolean = false

  // iOS only property - no-op on Android
  override var usesExternalPlaybackWhileExternalScreenIsActive: Boolean = false

  override var allowsExternalPlayback: Boolean = true

  override var audioOutput: AudioOutput = AudioOutput.SPEAKER
    set(value) {
      field = value
      runOnMainThread {
        applyAudioOutput()
        VideoManager.audioFocusManager.requestAudioOutputUpdate()
      }
    }

  /**
   * Routes this player's audio like a call (earpiece) or like media (speaker). The player is
   * rebuilt in [initializePlayer], so this runs again there.
   */
  @MainThread
  private fun applyAudioOutput() {
    val attributes = if (audioOutput == AudioOutput.EARPIECE) {
      AudioAttributes.Builder()
        .setUsage(C.USAGE_VOICE_COMMUNICATION)
        .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
        .build()
    } else {
      AudioAttributes.DEFAULT
    }
    player.setAudioAttributes(attributes, false)
  }

  // Written on the main thread, read from any thread.
  @Volatile
  override var playInBackground: Boolean = false
    get() = field
    set(value) {
      runOnMainThreadSync {
        field = value
        VideoPlaybackService.updateService(videoPlaybackServiceConnection)
      }
    }

  override var playWhenInactive: Boolean = false

  // Read on the main thread by the progress runnable, written from JS.
  @Volatile
  private var progressUpdateIntervalMs: Long = DEFAULT_PROGRESS_UPDATE_INTERVAL_MS

  override var progressUpdateInterval: Double
    get() = progressUpdateIntervalMs.toDouble()
    set(value) {
      if (value.isNaN() || value.isInfinite() || value < 1.0) return
      // Added to uptimeMillis() by the handler, which must not overflow.
      progressUpdateIntervalMs = value.toLong().coerceAtMost(MAX_PROGRESS_UPDATE_INTERVAL_MS)
    }

  override val isPlaying: Boolean
    get() = if (isMainThread()) player.isPlaying else state.isPlaying

  private fun initializePlayer() {
    if (NitroModules.applicationContext == null) {
      throw LibraryError.ApplicationContextNotFound
    }

    val hybridSource = source as? HybridVideoPlayerSource ?: throw PlayerError.InvalidSource

    // Initialize the allocator
    allocator = DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE)

    // Create a LoadControl with the allocator
    val (
      minBufferMs,
      maxBufferMs,
      bufferForPlaybackMs,
      bufferForPlaybackAfterRebufferMs,
      backBufferDurationMs
    ) = BufferDurations.from(bufferConfig)
    val bufferingStrategy = bufferConfig?.bufferingStrategy ?: BufferingStrategy.DEFAULT

    val loadControl: LoadControl = if (bufferingStrategy == BufferingStrategy.DEFAULT) {
      DefaultLoadControl.Builder()
        .setAllocator(allocator!!)
        .setBufferDurationsMs(
          minBufferMs,
          maxBufferMs,
          bufferForPlaybackMs,
          bufferForPlaybackAfterRebufferMs
        )
        .setBackBuffer(
          backBufferDurationMs,
          false // retainBackBufferFromKeyframe
        )
        .build()
    } else {
      val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      BufferingStrategyLoadControl(
        bufferAllocator = allocator!!,
        minBufferMs = minBufferMs,
        maxBufferMs = maxBufferMs,
        bufferForPlaybackMs = bufferForPlaybackMs,
        bufferForPlaybackAfterRebufferMs = bufferForPlaybackAfterRebufferMs,
        backBufferDurationMs = backBufferDurationMs,
        strategy = bufferingStrategy,
        maxHeapAllocationPercent = bufferConfig?.maxHeapAllocationPercent
          ?: BufferingStrategyLoadControl.DEFAULT_MAX_HEAP_ALLOCATION_PERCENT,
        minBufferMemoryReservePercent = bufferConfig?.minBufferMemoryReservePercent
          ?: BufferingStrategyLoadControl.DEFAULT_MIN_BUFFER_MEMORY_RESERVE_PERCENT,
        memoryClassMb = activityManager.memoryClass
      )
    }

    val renderersFactory = DefaultRenderersFactory(context)
      .forceEnableMediaCodecAsynchronousQueueing()
      .setEnableDecoderFallback(true)

    // Build the player with the LoadControl
    val previousPlayer = player
    player = ExoPlayer.Builder(context)
      .setLoadControl(loadControl)
      .setLooper(Looper.getMainLooper())
      .setRenderersFactory(renderersFactory)
      .build()
    // loop, volume and rate set before initialize() live on the previous player
    player.repeatMode = previousPlayer.repeatMode
    player.volume = previousPlayer.volume
    player.playbackParameters = previousPlayer.playbackParameters
    trackedPlayer.exoPlayer = player
    // Release the previous player (the placeholder, or an earlier one if initialize() runs again)
    // so it doesn't leak. Remove the listeners first, like completeRelease(), so a release timeout
    // doesn't report an error on this player.
    // The view gets the new player only while it still shows this one, as in completeRelease().
    currentPlayerView?.get()?.let { view ->
      if (view.player === previousPlayer) view.player = player
    }
    previousPlayer.removeListener(weakPlayerListener)
    previousPlayer.removeAnalyticsListener(weakAnalyticsListener)
    previousPlayer.release()
    // A media session created before initialize() still holds the previous player
    VideoPlaybackService.updateService(videoPlaybackServiceConnection)

    loadedWithSource = true

    applyVideoQualityConstraints()
    applyAudioOutput()

    player.addListener(weakPlayerListener)
    player.addAnalyticsListener(weakAnalyticsListener)
    setMediaSource(hybridSource)
    ensureNotReleased()

    state.publish(player)
    // The volume was copied above, before the listener was added: send it if it was not reported yet.
    emitVolumeChangeIfChanged()

    emitLoadStart(hybridSource)
    ensureNotReleased()
    startProgressUpdates()
  }

  // A new source starts loading: reported the same way for the first source and for one set
  // by replaceSourceAsync().
  private fun emitLoadStart(hybridSource: HybridVideoPlayerSource) {
    val sourceType = if (hybridSource.uri.startsWith("http")) SourceType.NETWORK else SourceType.LOCAL
    eventEmitter.onLoadStart(onLoadStartData(sourceType = sourceType, source = hybridSource))
    ensureNotReleased()
    status = VideoPlayerStatus.LOADING
  }

  /**
   * Applies `bufferConfig.preferredMaximumResolution` and
   * `preferredPeakBitRate` to the player's track selection.
   *
   * Both options were previously iOS-only in practice: they are applied to the
   * `AVPlayerItem` in `AVPlayerItem+setBufferConfig.swift`, while Android read
   * only the buffering fields off the same config and silently ignored these
   * two. ExoPlayer expresses the same constraints through
   * `TrackSelectionParameters`, which this file's sibling `TextTrackUtils`
   * already uses for text-track selection.
   *
   * The limits belong to the source: without one, what the source before it set is cleared.
   *
   * Called from `initializePlayer` and `replaceSourceAsync`, which run on the main thread:
   * `trackSelectionParameters` must be set on the player's application thread.
   */
  private fun applyVideoQualityConstraints() {
    // 0 is no limit, as for AVPlayer. NaN and negative values count as left out.
    val maxResolution = bufferConfig?.preferredMaximumResolution?.takeIf { it.width > 0 && it.height > 0 }
    val maxBitRate = bufferConfig?.preferredPeakBitRate?.takeIf { it > 0 }

    player.trackSelectionParameters = player.trackSelectionParameters
      .buildUpon()
      .setMaxVideoSize(
        maxResolution?.width?.toInt() ?: Int.MAX_VALUE,
        maxResolution?.height?.toInt() ?: Int.MAX_VALUE
      )
      .setMaxVideoBitrate(maxBitRate?.toInt() ?: Int.MAX_VALUE)
      .build()
  }

  // Sets the source on the player, starting at `startPosition` (milliseconds) when it is given
  private fun setMediaSource(hybridSource: HybridVideoPlayerSource) {
    // Files skipped during an earlier use of this source object are tried again.
    hybridSource.resetSkippedSubtitles()
    val startPositionMs = hybridSource.config.startPosition?.toLong() ?: 0L

    val mediaSource = hybridSource.mediaSourceForPlayer()
    if (startPositionMs > 0) {
      player.setMediaSource(mediaSource, startPositionMs)
    } else {
      player.setMediaSource(mediaSource)
    }
  }

  private fun ensureNotReleased() {
    if (releaseStarted.get()) {
      throw PlayerError.Cancelled
    }
  }

  override fun initialize(): Promise<Unit> = startLoad { promise ->
    ensureNotReleased()
    // Before the player is rebuilt: the load in flight belongs to the player that goes away,
    // which reports nothing more, also when building the new one throws.
    beginPendingLoad(promise)
    initializePlayer()
    player.prepare()
    ensureNotReleased()
  }

  constructor(source: HybridVideoPlayerSource) : this() {
    this.source = source

    runOnMainThreadSync {
      try {
        if (source.config.initializeOnCreation == true) {
          initializePlayer()
          player.prepare()
        }
        VideoManager.registerPlayer(this)
      } catch (_: PlayerError.Cancelled) {
        // Initialization was cancelled by release.
      }
    }
  }

  override fun play() {
    writeOnMain(PlayerStateCache.Field.PLAYING, { requestPlaying(true) }) {
      player.play()
    }
  }

  override fun pause() {
    writeOnMain(PlayerStateCache.Field.PLAYING, { requestPlaying(false) }) {
      // A pause the app asks for cancels the resume the library planned when it paused the player
      // on leaving the app: an AppState listener that pauses runs after that, in the background.
      wasAutoPaused = false
      player.pause()
    }
  }

  /**
   * An external subtitle file that cannot be loaded (404, unreachable host) fails the whole
   * playback in Media3. Leave that file out and load the source again at the same position, so
   * the video plays and only that track is missing (decision 6b, the same as iOS in #5330).
   * Returns true when the error was about such a file and has been handled.
   */
  private fun skipFailedSubtitleFile(error: PlaybackException): Boolean {
    val hybridSource = source as? HybridVideoPlayerSource ?: return false
    if (hybridSource.config.externalSubtitles.isNullOrEmpty()) return false
    val causes = generateSequence<Throwable>(error) { it.cause }.toList()
    val httpFailureUri = causes
      .filterIsInstance<HttpDataSource.HttpDataSourceException>()
      .firstOrNull()
      ?.dataSpec?.uri?.toString()
    // A file that loaded but is not valid WebVTT/SRT, as iOS skips it
    val parseFailureUri = if (causes.any { it is ParserException }) lastFailedLoadUri else null
    lastFailedLoadUri = null
    val failedUri = httpFailureUri ?: parseFailureUri ?: return false
    if (!hybridSource.skipExternalSubtitle(failedUri)) return false

    Log.w(TAG, "External subtitle file could not be loaded, playing without it: $failedUri (${error.errorCodeName})")
    val positionMs = player.currentPosition
    val playWhenReady = player.playWhenReady
    // A new MediaSource for this player: one that another player sharing the source has
    // prepared cannot be set here.
    player.setMediaSource(hybridSource.buildClippedMediaSource(), positionMs)
    player.prepare()
    player.playWhenReady = playWhenReady
    return true
  }

  // The pause the library makes when the app is left; the player plays again on return.
  // Main thread.
  internal fun pauseForApp() {
    player.pause()
    state.publish(player)
    wasAutoPaused = true
  }

  override fun seekBy(time: Double) {
    if (time.isNaN()) return
    // Before onLoad a seekBy counts from a seek that is still waiting, if there is one.
    writeOnMain(
      PlayerStateCache.Field.POSITION,
      { requestPosition(seekPositionMsFor(currentTimeSeconds + time, durationSeconds)) }
    ) {
      seekToSeconds((pendingSeekSeconds ?: player.currentPosition / 1000.0) + time)
    }
  }

  // The setter clamps to [0, duration], and waits for the duration before onLoad.
  override fun seekTo(time: Double) {
    currentTime = time
  }

  override fun replaceSourceAsync(source: Variant_HybridVideoPlayerSourceSpec_NullType?): Promise<Unit> {
    val newSource = source?.asFirstOrNull()
      ?: return Promise.async {
        // release() rejects the load in flight, if any.
        release()
      }

    return startLoad { promise ->
      ensureNotReleased()
      val hybridSource = newSource as? HybridVideoPlayerSource ?: throw PlayerError.InvalidSource
      // Before initialize() the player is a placeholder: nothing is loading, and there is no
      // listener to report the new source's load (initialize() will load it).
      val loading = loadedWithSource
      if (loading) beginPendingLoad(promise)
      val oldSource = this.source as? HybridVideoPlayerSource
      oldSource?.sourceLoader?.cancel()
      // A seek waiting for the old source's duration does not carry over to the new one.
      pendingSeekSeconds = null

      this.source = newSource
      // Audio selection state describes the old source: its default track id and any switch
      // still waiting for onTracksChanged mean nothing for the new one.
      defaultAudioTrackId = null
      audioSwitchPending = false
      audioSwitchFromId = null
      progressHandler.removeCallbacks(audioSwitchAckRunnable)
      applyVideoQualityConstraints()
      setMediaSource(hybridSource)
      ensureNotReleased()

      // Before initialize() the player is a placeholder without listeners, and
      // initializePlayer() reports the load start itself.
      if (loadedWithSource) {
        emitLoadStart(hybridSource)
        ensureNotReleased()
      }

      player.prepare()
      ensureNotReleased()
      if (!loading) promise.resolve(Unit)
    }
  }

  override fun preload(): Promise<Unit> = startLoad { promise ->
    ensureNotReleased()
    if (!loadedWithSource) {
      initializePlayer()
    }

    // Already loading or loaded: nothing to start, as on iOS.
    if (player.playbackState != Player.STATE_IDLE) {
      promise.resolve(Unit)
      return@startLoad
    }

    beginPendingLoad(promise)
    player.prepare()
    ensureNotReleased()
  }

  override fun release() {
    if (!releaseStarted.compareAndSet(false, true)) {
      return
    }

    // Defer teardown until the current main-thread callback chain has finished.
    progressHandler.post { completeRelease() }
  }

  @MainThread
  private fun completeRelease() {
    cancelPendingLoad()
    VideoPlaybackService.updateService(videoPlaybackServiceConnection)

    try {
      VideoManager.unregisterPlayer(this)
    } finally {
      stopProgressUpdates()
      loadedWithSource = false

      eventEmitter.clearAllListeners()

      player.removeListener(weakPlayerListener)
      player.removeAnalyticsListener(weakAnalyticsListener)
      // Unbind the view before releasing. The released player stays in memory until JS
      // collects this hybrid object, and its image renderer would keep the last PlayerView
      // and with it the whole VideoView alive (about 40 views per player). A released player
      // no longer processes the message that clears the image output, so it must go first.
      // Only while the view still shows this player: a VideoView that has moved on to another
      // player (a pool, a list, a swapped `player` prop) keeps that one.
      currentPlayerView?.get()?.let { view ->
        if (view.player === player) view.player = null
      }
      currentPlayerView = null
      DroppedPlayerCleaner.untrack(trackedPlayer)
      player.release() // Release player
      // The listeners are gone, so nothing publishes the released player's state any more.
      state.publish(player)

      // Clean Listeners
      audioBecomingNoisyReceiver.removeEventEmitter()

      // Update status
      status = VideoPlayerStatus.IDLE
    }
  }

  fun movePlayerToVideoView(videoView: VideoView) {
    VideoManager.addViewToPlayer(videoView, this)

    runOnMainThreadSync {
      // switchTargetView() takes whatever player the previous view has off it. That view may have
      // moved on to another player (two views that swap their players), and keeps that one.
      val previousView = currentPlayerView?.get()?.takeIf { it.player === player }
      PlayerView.switchTargetView(player, previousView, videoView.playerView)
      currentPlayerView = WeakReference(videoView.playerView)
      videoView.reportControlsVisible()
    }
  }

  override fun dispose() {
    release()
    // Nitro (>= 0.35.7) frees the C++ part here; required by @CallSuper.
    super.dispose()
  }

  override fun close() {
    release()
  }

  override val memorySize: Long
    // 1 MiB by default
    get() = allocator?.totalBytesAllocated?.toLong() ?: (1024L * 1024L)

  private fun startProgressUpdates() {
    stopProgressUpdates() // Ensure no multiple runnables
    progressRunnable = ProgressRunnable(this)
    progressHandler.post(progressRunnable ?: return)
  }

  /** The main looper keeps a posted runnable alive, so it must not keep a dropped player alive too. */
  private class ProgressRunnable(player: HybridVideoPlayer) : Runnable {
    private val player = WeakReference(player)

    override fun run() {
      player.get()?.reportProgress(this)
    }
  }

  private fun reportProgress(runnable: Runnable) {
    if (player.playbackState != Player.STATE_IDLE && player.playbackState != Player.STATE_ENDED) {
      state.publish(player)
      val currentTimeSeconds = player.currentPosition / 1000.0
      val bufferedDurationSeconds = player.bufferedPosition / 1000.0
      // bufferDuration is the time from current time that is buffered.
      val playableDurationFromNow = max(0.0, bufferedDurationSeconds - currentTimeSeconds)

      eventEmitter.onProgress(
        onProgressData(
          currentTime = currentTimeSeconds,
          bufferDuration = playableDurationFromNow
        )
      )
      progressHandler.postDelayed(runnable, progressUpdateIntervalMs)
    }
  }

  private fun stopProgressUpdates() {
    progressRunnable?.let { progressHandler.removeCallbacks(it) }
    progressRunnable = null
  }

  internal val analyticsListener: AnalyticsListener = object: AnalyticsListener {
    override fun onBandwidthEstimate(
      eventTime: AnalyticsListener.EventTime,
      totalLoadTimeMs: Int,
      totalBytesLoaded: Long,
      bitrateEstimate: Long
    ) {
      val videoFormat = player.videoFormat
      eventEmitter.onBandwidthUpdate(
        BandwidthData(
          bitrate = bitrateEstimate.toDouble(),
          width = if (videoFormat != null) videoFormat.width.toDouble() else null,
          height = if (videoFormat != null) videoFormat.height.toDouble() else null
        )
      )
    }

    /**
     * The renderer switching input format is the only reliable signal that the *rendition on
     * screen* changed - onTracksChanged does not fire when adaptive selection moves within a group.
     */
    override fun onVideoInputFormatChanged(
      eventTime: AnalyticsListener.EventTime,
      format: Format,
      decoderReuseEvaluation: DecoderReuseEvaluation?
    ) {
      emitVideoTrackChange()
    }

    // The address a failed load asked for (before redirects). A subtitle file that loads but
    // cannot be parsed fails with a ParserException, which does not say which file it was.
    override fun onLoadError(
      eventTime: AnalyticsListener.EventTime,
      loadEventInfo: LoadEventInfo,
      mediaLoadData: MediaLoadData,
      error: IOException,
      wasCanceled: Boolean
    ) {
      if (!wasCanceled) lastFailedLoadUri = loadEventInfo.dataSpec.uri.toString()
    }
  }

  // Main thread (the analytics listener runs on the player's looper).
  private var lastFailedLoadUri: String? = null

  internal val playerListener: Player.Listener = object : Player.Listener {
    // Every batch of changes ends here: the getters' copy follows the player. The callbacks
    // below publish first as well, so a JS handler of their event reads the new state.
    override fun onEvents(player: Player, events: Player.Events) {
      state.publish(this@HybridVideoPlayer.player)
    }

    override fun onRenderedFirstFrame() {
      // Called for the first frame after the source, the surface or the renderer changes, so
      // also after a seek or when the view moves to fullscreen; only the first one counts.
      firstFrameRenderedForSource = true
      reportReadyToDisplayIfDue()
    }

    override fun onTimelineChanged(timeline: Timeline, reason: Int) {
      state.publish(player)
      // A media source was set (first source or replaceSourceAsync()): a new load begins.
      if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) {
        loadReportedForSource = false
        readyToDisplayReportedForSource = false
        firstFrameRenderedForSource = false
      }
      runPendingSeek()
    }

    override fun onPlaybackStateChanged(playbackState: Int) {
      // Fallback for a source whose timeline gave no duration before it got ready.
      if (playbackState == Player.STATE_READY) runPendingSeek()
      state.publish(player)
      val isPlayingUpdate = player.isPlaying
      val isBufferingUpdate = playbackState == Player.STATE_BUFFERING

      // The focus follows the source too: it is taken when a playing player starts loading and
      // given up when playback ends or the player goes idle.
      VideoManager.audioFocusManager.requestAudioFocusUpdate()

      emitPlaybackStateIfChanged(isPlayingUpdate, isBufferingUpdate)

      when (playbackState) {
        Player.STATE_IDLE -> {
          // ExoPlayer goes idle right after a failure: keep `error` until a source loads again.
          if (player.playerError == null) {
            status = VideoPlayerStatus.IDLE
          }
          // Stopped while the source was loading (a media session controller, the media stop
          // key): nothing reports that load any more, so its promise must not stay pending.
          settlePendingLoad()
          eventEmitter.onBuffer(false)
          // Stopped or failed: the next prepare() loads the source again.
          loadReportedForSource = false
          readyToDisplayReportedForSource = false
          firstFrameRenderedForSource = false
        }
        Player.STATE_BUFFERING -> {
          status = VideoPlayerStatus.LOADING
          eventEmitter.onBuffer(true)
        }
        Player.STATE_READY -> {
          status = VideoPlayerStatus.READYTOPLAY
          eventEmitter.onBuffer(false)

          val generalVideoFormat = player.videoFormat
          val currentTracks = player.currentTracks

          val selectedVideoTrackGroup = currentTracks.groups.find { group -> group.type == C.TRACK_TYPE_VIDEO && group.isSelected }
          val selectedVideoTrackFormat = if (selectedVideoTrackGroup != null && selectedVideoTrackGroup.length > 0) {
            selectedVideoTrackGroup.getTrackFormat(0)
          } else {
            null
          }

          val width = selectedVideoTrackFormat?.width ?: generalVideoFormat?.width ?: 0
          val height = selectedVideoTrackFormat?.height ?: generalVideoFormat?.height ?: 0
          val rotationDegrees = selectedVideoTrackFormat?.rotationDegrees ?: generalVideoFormat?.rotationDegrees

          if (!loadReportedForSource) {
            loadReportedForSource = true
            eventEmitter.onLoad(
              onLoadData(
                currentTime = player.currentPosition / 1000.0,
                duration = if (player.duration == C.TIME_UNSET) Double.NaN else player.duration / 1000.0,
                width = width.toDouble(),
                height = height.toDouble(),
                orientation = VideoOrientationUtils.fromWHR(width, height, rotationDegrees)
              )
            )
          }
          settlePendingLoad()
          // If player becomes ready and is set to play, start progress updates
          if (player.playWhenReady) {
            startProgressUpdates()
          }

          // After onLoad: the first frame may already be on screen, or comes later.
          reportReadyToDisplayIfDue()
        }
        Player.STATE_ENDED -> {
          // The source is still loaded at the end: it can be seeked and played again.
          status = VideoPlayerStatus.READYTOPLAY
          settlePendingLoad()
          eventEmitter.onEnd()
          eventEmitter.onBuffer(false)
          stopProgressUpdates()
        }
      }
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
      state.publish(player)
      super.onIsPlayingChanged(isPlaying)
      emitPlaybackStateIfChanged(isPlaying, player.playbackState == Player.STATE_BUFFERING)
      if (isPlaying) {
        VideoManager.setLastPlayedPlayer(this@HybridVideoPlayer)
        startProgressUpdates()
      } else {
        if (player.playbackState == Player.STATE_ENDED || player.playbackState == Player.STATE_IDLE) {
          stopProgressUpdates()
        }
      }
      // Keep the activity's auto-enter-PiP flag in sync with the last-played video.
      VideoManager.refreshPictureInPictureParams()
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
      state.publish(player)
      super.onPlayWhenReadyChanged(playWhenReady, reason)

      // A resume cancels a pending auto-pause, so the next foreground won't force-resume it.
      if (playWhenReady) {
        this@HybridVideoPlayer.wasAutoPaused = false
      }

      // playWhenReady can change without isPlaying (pause while buffering), so refresh here too.
      VideoManager.refreshPictureInPictureParams()
      // Request audio focus when the player is asked to play and release it on pause, so another
      // app's playback pauses or ducks this player. Buffering keeps the focus.
      VideoManager.audioFocusManager.requestAudioFocusUpdate()
    }

    override fun onPlayerError(error: PlaybackException) {
      if (skipFailedSubtitleFile(error)) return
      // Media3 reports the error before the state change that comes with it.
      state.publish(player)
      // Emit onError only on the transition into ERROR, so one failure is reported once.
      // An error thrown by a load method itself (an invalid source, a released player) rejects
      // that method's promise instead and never sets the error status here.
      val wasError = status == VideoPlayerStatus.ERROR
      status = VideoPlayerStatus.ERROR
      if (!wasError) {
        val failure = PlayerError.PlaybackFailed(error.errorCodeName, error.message)
        eventEmitter.onError(PlayerErrorEvent(failure.code, failure.detail))
      }
      // The load is over; its promise resolves, because rejecting it would report the failure
      // to onError a second time (from JS, see VideoPlayer.wrapLoad).
      settlePendingLoad()
      stopProgressUpdates()
    }

    override fun onPositionDiscontinuity(
      oldPosition: Player.PositionInfo,
      newPosition: Player.PositionInfo,
      reason: Int
    ) {
      state.publish(player)
      if (reason == Player.DISCONTINUITY_REASON_SEEK || reason == Player.DISCONTINUITY_REASON_SEEK_ADJUSTMENT) {
        val durationMs = player.duration
        val positionMs = if (durationMs == C.TIME_UNSET) newPosition.positionMs else minOf(newPosition.positionMs, durationMs)
        eventEmitter.onSeek(positionMs / 1000.0)
      }
      // Update progress immediately after a discontinuity if needed by your logic
       val currentTimeSeconds = newPosition.positionMs / 1000.0
       val bufferedDurationSeconds = player.bufferedPosition / 1000.0
       eventEmitter.onProgress(
         onProgressData(
           currentTime = currentTimeSeconds,
           bufferDuration = max(0.0, bufferedDurationSeconds - currentTimeSeconds)
         )
       )
    }

    override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
      state.publish(player)
      eventEmitter.onPlaybackRateChange(playbackParameters.speed.toDouble())
    }

    override fun onVolumeChanged(volume: Float) {
      state.publish(player)
      // We get here device volume changes, and if
      // player is not muted we will sync it
      if (!muted) {
        this@HybridVideoPlayer.volume = volume.toDouble()
      }

      VideoManager.audioFocusManager.requestAudioFocusUpdate()
      emitVolumeChangeIfChanged()
    }

    override fun onCues(cueGroup: CueGroup) {
      // One event per subtitle that appears, with its lines, and one `[]` when it goes away
      // (same on iOS and the web). Media3 also sends empty cue groups while no subtitle is
      // shown (seeks, track changes); only the first one after a subtitle is reported.
      val texts = cueGroup.cues.mapNotNull { it.text?.toString() }.filter { it.isNotEmpty() }
      if (texts.isEmpty() && !isTextTrackDataShown) return
      isTextTrackDataShown = texts.isNotEmpty()
      eventEmitter.onTextTrackDataChanged(texts.toTypedArray())
    }

    override fun onMetadata(metadata: Metadata) {
      val timedMetadataObjects = mutableListOf<TimedMetadataObject>()
      for (i in 0 until metadata.length()) {
        val entry = metadata.get(i)

        when (entry) {
          is Id3Frame -> {
            var value = ""

            if (entry is TextInformationFrame) {
              value = entry.values.first()
            }

            timedMetadataObjects.add(TimedMetadataObject(value = value, identifier = entry.id))
          }
          is EventMessage ->
            timedMetadataObjects.add(TimedMetadataObject(value = entry.value, identifier = entry.schemeIdUri))
          else -> Log.d(TAG, "Unknown metadata: $entry")
        }
      }
      if (timedMetadataObjects.isNotEmpty()) {
        eventEmitter.onTimedMetadata(TimedMetadata(metadata = timedMetadataObjects.toTypedArray()))
      }
    }

    // A selection applied here, made in the native controls or reset by a new source: reported
    // once applied.
    override fun onTracksChanged(tracks: Tracks) {
      super.onTracksChanged(tracks)
      val track = TextTrackUtils.getSelectedTrack(player, source)
      if (track?.id != emittedTextTrackId) {
        emittedTextTrackId = track?.id
        eventEmitter.onTrackChange(track)
      }
      reapplyRequestedVideoTrack()
      emitVideoTrackChange()
      reapplyRequestedAudioTrack()
      reportAudioTracksChanged()
    }
  }

  // What ExoPlayer holds in place of the two listeners above, see WeakPlayerListener.
  private val weakPlayerListener = WeakPlayerListener(this)
  private val weakAnalyticsListener = WeakAnalyticsListener(this)

  // MARK: - Text Track Management

  override fun getAvailableTextTracks(): Array<TextTrack> {
    return TextTrackUtils.getAvailableTextTracks(player, source)
  }

  override fun selectTextTrack(textTrack: Variant_NullType_TextTrack?) {
    selectedExternalTrackIndex = TextTrackUtils.selectTextTrack(
      player = player,
      textTrack = textTrack?.asSecondOrNull(),
      source = source
    )
  }

  override val selectedTrack: TextTrack?
    get() = TextTrackUtils.getSelectedTrack(player, source)

  // MARK: - Video Track (quality) Management

  override fun getAvailableVideoTracks(): Array<VideoTrack> =
    VideoTrackUtils.getAvailableVideoTracks(player)

  // The selection state is read by onTracksChanged on the main thread, so it changes there too.
  // From JS the state was written on the JS thread while that callback could read it.
  override fun selectVideoTrack(trackId: String?) =
    runOnMainThreadSync { selectVideoTrackOnMainThread(trackId) }

  @MainThread
  private fun selectVideoTrackOnMainThread(trackId: String?) {
    requestedVideoTrack = if (trackId == null) {
      VideoTrackUtils.selectVideoTrack(player, null)
      null
    } else {
      // Remember the request even when it doesn't resolve yet: a pick made before the tracks are
      // known is applied by onTracksChanged as soon as they are.
      VideoTrackUtils.selectVideoTrack(player, trackId)
        ?: VideoTrackUtils.getAvailableVideoTracks(player).firstOrNull { it.id == trackId }
        ?: VideoTrack(
          id = trackId,
          label = trackId,
          language = null,
          selected = false,
          width = null,
          height = null,
          bitrate = null,
        )
    }
    emitVideoTrackChange(force = true)
  }

  override val selectedVideoTrackId: String?
    get() = requestedVideoTrack?.id

  /**
   * Re-asserts the user's quality pick against the current track set.
   *
   * ExoPlayer silently drops a [androidx.media3.common.TrackSelectionOverride] whose media track
   * group is gone, which is exactly what a track change means (new source, or content re-attaching
   * after an ad break) - without this the player would quietly fall back to adaptive selection.
   */
  private fun reapplyRequestedVideoTrack() {
    val desired = requestedVideoTrack ?: return
    val available = VideoTrackUtils.getAvailableVideoTracks(player)
    val match = VideoTrackUtils.findEquivalent(available, desired) ?: return
    requestedVideoTrack = match
    // Cheap when it's already in force: ExoPlayer no-ops on unchanged track selection parameters.
    VideoTrackUtils.selectVideoTrack(player, match.id)
  }

  /**
   * Emits onVideoTrackChange. Unless [force]d (a direct selectVideoTrack call, which always wants
   * an ack), it stays quiet while the available set, the active track and the pick are all
   * unchanged - onTracksChanged fires for unrelated reasons too.
   */
  private fun emitVideoTrackChange(force: Boolean = false) {
    val available = VideoTrackUtils.getAvailableVideoTracks(player)
    val activeId = available.firstOrNull { it.selected }?.id
    val signature = "${available.joinToString("|") { it.id }}#$activeId#${requestedVideoTrack?.id}"
    if (!force && signature == lastVideoTrackChangeSignature) return
    lastVideoTrackChangeSignature = signature
    eventEmitter.onVideoTrackChange(
      VideoTrackChangeData(
        availableTracks = available,
        selectedTrackId = requestedVideoTrack?.id,
        activeTrackId = activeId,
      )
    )
  }

  // MARK: - Audio Track Management

  override fun getAvailableAudioTracks(): Array<AudioTrack> =
    AudioTrackUtils.getAvailableAudioTracks(player)

  // As selectVideoTrack: the switch state belongs to the main thread (onTracksChanged).
  override fun selectAudioTrack(trackId: String?) =
    runOnMainThreadSync { selectAudioTrackOnMainThread(trackId) }

  @MainThread
  private fun selectAudioTrackOnMainThread(trackId: String?) {
    val playingId = AudioTrackUtils.getSelectedAudioTrack(player)?.id
    val hadPick = requestedAudioTrack != null
    progressHandler.removeCallbacks(audioSwitchAckRunnable)
    val applied = AudioTrackUtils.selectAudioTrack(player, trackId)
    requestedAudioTrack = if (trackId == null) {
      null
    } else {
      // Remember the request even when it doesn't resolve yet: a pick made before the tracks are
      // known is applied by onTracksChanged as soon as they are.
      applied
        ?: AudioTrackUtils.getAvailableAudioTracks(player).firstOrNull { it.id == trackId }
        ?: AudioTrack(
          id = trackId,
          label = trackId,
          language = null,
          selected = false,
          channels = null,
        )
    }

    // Where this call moves playback: the picked track, or ExoPlayer's own choice when the pick is
    // cleared. Null when that is not known (the id doesn't resolve yet, no default seen so far).
    val targetId = if (trackId == null) {
      defaultAudioTrackId?.takeIf { id ->
        AudioTrackUtils.getAvailableAudioTracks(player).any { it.id == id }
      }
    } else {
      applied?.id
    }

    // Clearing a pick whose replacement isn't known (the default was never seen for this source,
    // e.g. the pick followed a source change): it may or may not move playback.
    val outcomeUnknown = trackId == null && targetId == null && hadPick && playingId != null

    if (outcomeUnknown || (playingId != null && targetId != null && targetId != playingId)) {
      // A switch is on its way. Reporting now would describe the outgoing track (its
      // `selected` flag is still set), and onTracksChanged would then send a second event with
      // the new one. Let that callback send the only event.
      audioSwitchPending = true
      audioSwitchFromId = playingId
      // If it turns out nothing changes, no callback follows: acknowledge after a short delay.
      if (outcomeUnknown) {
        progressHandler.postDelayed(audioSwitchAckRunnable, AUDIO_SWITCH_ACK_TIMEOUT_MS)
      }
    } else {
      // Nothing will change (the same track again, or a pick that can't be applied yet), so no
      // callback follows: acknowledge the call here.
      audioSwitchPending = false
      audioSwitchFromId = null
      emitAudioTrackChange(force = true)
    }
  }

  /**
   * The audio part of onTracksChanged: sends onAudioTrackChange when the tracks or the selection
   * changed, and finishes a switch started by [selectAudioTrack].
   */
  private fun reportAudioTracksChanged() {
    val playingId = AudioTrackUtils.getSelectedAudioTrack(player)?.id
    if (audioSwitchPending) {
      // onTracksChanged fires for unrelated reasons too: wait for the one that carries the switch.
      if (playingId == audioSwitchFromId) return
      audioSwitchPending = false
      audioSwitchFromId = null
      progressHandler.removeCallbacks(audioSwitchAckRunnable)
      emitAudioTrackChange(force = true)
    } else {
      emitAudioTrackChange()
    }
    if (requestedAudioTrack == null && playingId != null) {
      defaultAudioTrackId = playingId
    }
  }

  /**
   * The track the user picked, or - while they haven't picked one - the one ExoPlayer chose.
   *
   * There is no separate "requested" vs "active" id in the event payload, because audio
   * selection is exact: whatever is selected *is* what's playing. So this reports the real
   * selection rather than only an explicit request, and is never null while audio exists.
   */
  override val selectedAudioTrackId: String?
    get() = requestedAudioTrack?.id ?: AudioTrackUtils.getSelectedAudioTrack(player)?.id

  /**
   * Re-asserts the user's audio pick against the current track set.
   *
   * ExoPlayer silently drops a [androidx.media3.common.TrackSelectionOverride] whose media track
   * group is gone, which is exactly what a track change means (e.g. a new source). Without this
   * hook an audio pick would quietly decay back to the default language on the next source.
   *
   * Reloading the *same* content doesn't need this: Media3's TrackGroup equality is id + formats,
   * so the old override still matches the new groups. (Verified: that pick survives with this hook
   * disabled.) The hook matters when the groups really differ, e.g. the next episode with the same
   * language set.
   */
  private fun reapplyRequestedAudioTrack() {
    val desired = requestedAudioTrack ?: return
    val available = AudioTrackUtils.getAvailableAudioTracks(player)
    // No tracks yet (mid source transition, or a pick made before load): keep the pick for later.
    if (available.isEmpty()) return
    val match = AudioTrackUtils.findEquivalent(available, desired)
    if (match == null) {
      // The new content has nothing equivalent. Drop the pick instead of letting
      // selectedAudioTrackId keep reporting an id that doesn't exist in the current track list.
      // Its stale override targets a group that's gone, so ExoPlayer ignores it anyway.
      requestedAudioTrack = null
      AudioTrackUtils.selectAudioTrack(player, null)
      return
    }
    requestedAudioTrack = match
    // Cheap when it's already in force: ExoPlayer no-ops on unchanged track selection parameters.
    AudioTrackUtils.selectAudioTrack(player, match.id)
  }

  /**
   * Emits onAudioTrackChange. Unless [force]d (the answer to a selectAudioTrack call, which is
   * always sent), it stays quiet while the available set and the selection are both unchanged -
   * onTracksChanged fires for unrelated reasons too.
   */
  private fun emitAudioTrackChange(force: Boolean = false) {
    val available = AudioTrackUtils.getAvailableAudioTracks(player)
    val actualId = available.firstOrNull { it.selected }?.id
    val signature =
      "${available.joinToString("|") { it.id }}#$actualId#${requestedAudioTrack?.id}"
    if (!force && signature == lastAudioTrackChangeSignature) return
    lastAudioTrackChangeSignature = signature
    eventEmitter.onAudioTrackChange(
      AudioTrackChangeData(
        availableTracks = available,
        // Deliberately the same expression as selectedAudioTrackId, so the property and the event
        // can never disagree.
        selectedTrackId = requestedAudioTrack?.id ?: actualId,
      )
    )
  }
}
