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

  // External subtitle files that failed to load; media sources built from now on leave them out.
  val skippedSubtitleUris: MutableSet<String> = mutableSetOf()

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

  /** A new MediaSource, without the subtitle files skipped so far. */
  internal fun buildClippedMediaSource(): MediaSource {
    val context = NitroModules.applicationContext ?: throw LibraryError.ApplicationContextNotFound
    return clipMediaSource(buildMediaSource(context, overriddenSource, mediaItem), config)
  }

  /** The MediaSource for a player to set: the one built with the source first, then new ones. */
  internal fun mediaSourceForPlayer(): MediaSource =
    if (mediaSourceTaken.compareAndSet(false, true)) mediaSource else buildClippedMediaSource()

  /**
   * Leaves out the external subtitle file at [uri] after it failed to load, for media sources built
   * from now on. Returns false when [uri] is not one of this source's subtitle files, so the failure
   * is about the video itself. A file already left out (by another player that shares this source)
   * counts as handled too.
   */
  fun skipExternalSubtitle(uri: String): Boolean {
    val subtitles = config.externalSubtitles ?: return false
    // The configured address as written: Media3 may report it with another scheme case or
    // percent-encoding.
    val subtitleUri = subtitles.firstOrNull { sameAddress(it.uri, uri) }?.uri ?: return false
    skippedSubtitleUris.add(subtitleUri)
    overriddenSource.skippedSubtitleUris.add(subtitleUri)
    return true
  }

  /** The source is set into a player again: every subtitle file is tried again. */
  fun resetSkippedSubtitles() {
    skippedSubtitleUris.clear()
    overriddenSource.skippedSubtitleUris.clear()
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
