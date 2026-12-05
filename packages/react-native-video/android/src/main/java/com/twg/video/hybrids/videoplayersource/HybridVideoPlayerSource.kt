package com.margelo.nitro.video

import android.net.Uri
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

class HybridVideoPlayerSource(): HybridVideoPlayerSourceSpec() {
  override lateinit var uri: String
  override lateinit var config: NativeVideoConfig

  private lateinit var mediaItem: MediaItem
  lateinit var mediaSource: MediaSource

  var drmManager: DRMManagerSpec? = null

  @UnstableApi
  var drmSessionManager: DrmSessionManager? = null

  internal val sourceLoader = SourceLoader()

  // External subtitle files that failed to load; the media source is rebuilt without them.
  val skippedSubtitleUris: MutableSet<String> = mutableSetOf()
  private lateinit var overriddenSource: HybridVideoPlayerSource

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

    rebuildMediaSource()
  }

  private fun rebuildMediaSource() {
    NitroModules.applicationContext?.let {
      this.mediaSource = clipMediaSource(
        buildMediaSource(
          context = it,
          source = overriddenSource,
          mediaItem
        ),
        config
      )
    } ?: run {
      throw LibraryError.ApplicationContextNotFound
    }
  }

  /**
   * Leaves out the external subtitle file at [uri] after it failed to load, and rebuilds the media
   * source without it. Returns false when [uri] is not one of this source's subtitle files (or was
   * already left out), so the failure is about the video itself.
   */
  fun skipExternalSubtitle(uri: String): Boolean {
    val subtitles = config.externalSubtitles ?: return false
    // The configured address as written: Media3 may report it with another scheme case or
    // percent-encoding.
    val subtitleUri = subtitles.firstOrNull { sameAddress(it.uri, uri) }?.uri ?: return false
    if (!skippedSubtitleUris.add(subtitleUri)) return false
    overriddenSource.skippedSubtitleUris.add(subtitleUri)
    rebuildMediaSource()
    return true
  }

  /** The source is set into a player again: every subtitle file is tried again. */
  fun resetSkippedSubtitles() {
    if (skippedSubtitleUris.isEmpty()) return
    skippedSubtitleUris.clear()
    overriddenSource.skippedSubtitleUris.clear()
    rebuildMediaSource()
  }

  private fun sameAddress(a: String, b: String): Boolean {
    if (a == b) return true
    fun normalized(value: String) = Uri.decode(Uri.parse(value).normalizeScheme().toString())
    return normalized(a) == normalized(b)
  }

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
