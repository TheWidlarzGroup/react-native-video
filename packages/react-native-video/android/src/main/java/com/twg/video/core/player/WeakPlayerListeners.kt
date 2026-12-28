package com.twg.video.core.player

import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.Tracks
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.analytics.AnalyticsListener
import java.io.IOException
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.source.LoadEventInfo
import com.margelo.nitro.video.HybridVideoPlayer
import java.lang.ref.WeakReference

/**
 * What ExoPlayer holds in place of the player's own listener, [HybridVideoPlayer.playerListener].
 *
 * ExoPlayer keeps its listeners, and its playback thread keeps the ExoPlayer, so a listener that captures
 * the player would keep a player that JS dropped without release() alive. This one holds it weakly; an
 * event after the player is gone does nothing.
 *
 * It forwards only the events the player's listener overrides. The two lists must match: an event that is
 * missing here never reaches the player (checked in `__tests__/androidWeakPlayers.test.ts`).
 */
@OptIn(UnstableApi::class)
internal class WeakPlayerListener(player: HybridVideoPlayer) : Player.Listener {
  private val owner = WeakReference(player)
  private val listener: Player.Listener?
    get() = owner.get()?.playerListener

  override fun onEvents(player: Player, events: Player.Events) {
    listener?.onEvents(player, events)
  }

  override fun onRenderedFirstFrame() {
    listener?.onRenderedFirstFrame()
  }

  override fun onTimelineChanged(timeline: Timeline, reason: Int) {
    listener?.onTimelineChanged(timeline, reason)
  }

  override fun onPlaybackStateChanged(playbackState: Int) {
    listener?.onPlaybackStateChanged(playbackState)
  }

  override fun onIsPlayingChanged(isPlaying: Boolean) {
    listener?.onIsPlayingChanged(isPlaying)
  }

  override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
    listener?.onPlayWhenReadyChanged(playWhenReady, reason)
  }

  override fun onPlayerError(error: PlaybackException) {
    listener?.onPlayerError(error)
  }

  override fun onPositionDiscontinuity(
    oldPosition: Player.PositionInfo,
    newPosition: Player.PositionInfo,
    reason: Int
  ) {
    listener?.onPositionDiscontinuity(oldPosition, newPosition, reason)
  }

  override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
    listener?.onPlaybackParametersChanged(playbackParameters)
  }

  override fun onVolumeChanged(volume: Float) {
    listener?.onVolumeChanged(volume)
  }

  override fun onCues(cueGroup: CueGroup) {
    listener?.onCues(cueGroup)
  }

  override fun onMetadata(metadata: Metadata) {
    listener?.onMetadata(metadata)
  }

  override fun onTracksChanged(tracks: Tracks) {
    listener?.onTracksChanged(tracks)
  }
}

/** The same for [HybridVideoPlayer.analyticsListener]. */
@OptIn(UnstableApi::class)
internal class WeakAnalyticsListener(player: HybridVideoPlayer) : AnalyticsListener {
  private val owner = WeakReference(player)
  private val listener: AnalyticsListener?
    get() = owner.get()?.analyticsListener

  override fun onBandwidthEstimate(
    eventTime: AnalyticsListener.EventTime,
    totalLoadTimeMs: Int,
    totalBytesLoaded: Long,
    bitrateEstimate: Long
  ) {
    listener?.onBandwidthEstimate(eventTime, totalLoadTimeMs, totalBytesLoaded, bitrateEstimate)
  }

  override fun onVideoInputFormatChanged(
    eventTime: AnalyticsListener.EventTime,
    format: Format,
    decoderReuseEvaluation: DecoderReuseEvaluation?
  ) {
    listener?.onVideoInputFormatChanged(eventTime, format, decoderReuseEvaluation)
  }

  override fun onLoadError(
    eventTime: AnalyticsListener.EventTime,
    loadEventInfo: LoadEventInfo,
    mediaLoadData: MediaLoadData,
    error: IOException,
    wasCanceled: Boolean
  ) {
    listener?.onLoadError(eventTime, loadEventInfo, mediaLoadData, error, wasCanceled)
  }
}
