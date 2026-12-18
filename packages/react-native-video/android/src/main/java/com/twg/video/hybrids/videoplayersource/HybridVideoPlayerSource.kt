package com.margelo.nitro.video

import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.drm.DrmSessionManager
import androidx.media3.exoplayer.source.MediaSource
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.twg.video.core.LibraryError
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
  // Bindings and every MediaSource built from this object must use the same override result.
  internal val overriddenSource: HybridVideoPlayerSource by lazy { PluginsRegistry.shared.overrideSource(this) }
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

    val mediaItemSource = overriddenSource

    config.drm?.let {
      drmManager = PluginsRegistry.shared.getDRMManager(this)
      drmSessionManager = drmManager?.buildDrmSessionManager(it)
    }

    this.mediaItem = createMediaItemFromVideoConfig(mediaItemSource)

    this.mediaSource = buildClippedMediaSource()
  }

  private fun buildClippedMediaSource(): MediaSource {
    val context = NitroModules.applicationContext ?: throw LibraryError.ApplicationContextNotFound
    return clipMediaSource(buildMediaSource(context, overriddenSource, mediaItem), config)
  }

  /** The MediaSource for a player to set: the one built with the source first, then new ones. */
  internal fun mediaSourceForPlayer(): MediaSource =
    if (mediaSourceTaken.compareAndSet(false, true)) mediaSource else buildClippedMediaSource()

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
