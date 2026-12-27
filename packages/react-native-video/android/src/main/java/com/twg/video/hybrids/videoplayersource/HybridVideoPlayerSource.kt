package com.margelo.nitro.video

import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.drm.DrmSessionManager
import androidx.media3.exoplayer.source.MediaSource
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.twg.video.core.LibraryError
import com.twg.video.core.ads.AdsMediaSourceWrapper
import com.twg.video.core.player.DRMManagerSpec
import com.twg.video.core.player.buildMediaSource
import com.twg.video.core.player.clipMediaSource
import com.twg.video.core.player.createMediaItemFromVideoConfig
import com.twg.video.core.plugins.PluginsRegistry
import com.twg.video.core.utils.SourceLoader
import com.twg.video.core.utils.VideoInformationUtils
import java.util.concurrent.atomic.AtomicBoolean

class HybridVideoPlayerSource(): HybridVideoPlayerSourceSpec() {
  override lateinit var uri: String
  override lateinit var config: NativeVideoConfig

  private lateinit var mediaItem: MediaItem
  private lateinit var overriddenSource: HybridVideoPlayerSource
  lateinit var mediaSource: MediaSource

  // A MediaSource keeps the playback thread of the first player that prepares it, and Media3
  // refuses it to any other player (IllegalArgumentException). One source object can be given to
  // several players (useVideoPlayer(other.source)), so only the first gets the one built here.
  private val mediaSourceTaken = AtomicBoolean(false)

  var drmManager: DRMManagerSpec? = null

  @UnstableApi
  var drmSessionManager: DrmSessionManager? = null

  internal val sourceLoader = SourceLoader()

  constructor(config: NativeVideoConfig) : this() {
    this.uri = config.uri
    this.config = config

    overriddenSource = PluginsRegistry.shared.overrideSource(this)

    config.drm?.let {
      drmManager = PluginsRegistry.shared.getDRMManager(this)
      drmSessionManager = drmManager?.buildDrmSessionManager(it)
    }

    this.mediaItem = createMediaItemFromVideoConfig(
      overriddenSource
    )

    this.mediaSource = buildClippedMediaSource()
  }

  private fun buildClippedMediaSource(): MediaSource {
    val context = NitroModules.applicationContext ?: throw LibraryError.ApplicationContextNotFound
    return clipMediaSource(buildMediaSource(context, overriddenSource, mediaItem), config)
  }

  /** The MediaSource for a player to set: the one built with the source first, then new ones. */
  internal fun mediaSourceForPlayer(): MediaSource =
    if (mediaSourceTaken.compareAndSet(false, true)) mediaSource else buildClippedMediaSource()

  /**
   * Rebuilds this source's [MediaSource] wrapped in an `AdsMediaSource` (Google IMA).
   *
   * Used by `HybridVideoPlayer.activateAds()`: the eagerly-built [mediaSource] is the plain
   * content source (ads can't be wired up at construction time - no `ExoPlayer` or
   * `PlayerView` exists yet), so the ads-wrapped source is built on activation from exactly
   * the same inputs. Wrapping is deliberately the last step: factory selection, DRM, every
   * `PluginsRegistry` override and the `cropStart`/`cropEnd` clipping all apply to the
   * content first, so ad cue points are positions in the clipped content. The ad creatives
   * are played by a separate, DRM-free factory owned by the ads controller.
   *
   * Always a new MediaSource, so it can never collide with the one [mediaSourceForPlayer]
   * hands to a player.
   */
  @UnstableApi
  internal fun createMediaSource(adsMediaSourceWrapper: AdsMediaSourceWrapper): MediaSource =
    adsMediaSourceWrapper.wrap(buildClippedMediaSource(), mediaItem)

  override fun getAssetInformationAsync(): Promise<VideoInformation> {
    return Promise.async {
      return@async sourceLoader.load {
        VideoInformationUtils.fromUri(uri, config.headers ?: emptyMap())
      }
    }
  }

  override val memorySize: Long
    get() = 0
}
