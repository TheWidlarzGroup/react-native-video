package com.twg.video.core.player

import android.util.Log
import android.webkit.MimeTypeMap
import androidx.annotation.OptIn
import androidx.core.net.toUri
import androidx.media3.common.MediaItem
import androidx.media3.common.C
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import com.twg.video.core.utils.TextTrackUtils
import com.margelo.nitro.video.BufferConfig
import com.margelo.nitro.video.CustomVideoMetadata
import com.margelo.nitro.video.HybridVideoPlayerSource
import com.margelo.nitro.video.LivePlaybackParams
import com.margelo.nitro.video.NativeDrmParams
import com.margelo.nitro.video.NativeVideoConfig
import com.margelo.nitro.video.SubtitleType
import com.twg.video.core.LibraryError
import com.twg.video.core.SourceError
import com.twg.video.core.extensions.toStringExtension
import com.twg.video.core.plugins.PluginsRegistry

private const val TAG = "MediaItemUtils"

@OptIn(UnstableApi::class)
fun createMediaItemFromVideoConfig(
  source: HybridVideoPlayerSource
): MediaItem {
  val mediaItemBuilder = MediaItem.Builder()

  mediaItemBuilder.setUri(source.config.uri)
  overriddenMimeType(source.config)?.let { mediaItemBuilder.setMimeType(it) }

  source.config.drm?.let { drmParams ->
    val drmManager = source.drmManager ?: throw LibraryError.DRMPluginNotFound
    val drmConfiguration = drmManager.getDRMConfiguration(drmParams)
    mediaItemBuilder.setDrmConfiguration(drmConfiguration)
  }

  source.config.bufferConfig?.livePlayback?.let { livePlaybackParams ->
    mediaItemBuilder.setLiveConfiguration(getLiveConfiguration(livePlaybackParams))
  }

  source.config.metadata?.let { metadata ->
    mediaItemBuilder.setMediaMetadata(getCustomMetadata(metadata))
  }

  return PluginsRegistry.shared.overrideMediaItemBuilder(
    source,
    mediaItemBuilder
  ).build()
}

/**
 * The content type the app asked for with `config.type` (a file extension such as `m3u8`),
 * or null when it gave none and the type should be read from the uri.
 */
@OptIn(UnstableApi::class)
fun contentTypeOverride(config: NativeVideoConfig): Int? {
  val extension = config.type?.trim()?.trimStart('.')?.lowercase()
  if (extension.isNullOrEmpty()) return null
  return Util.inferContentTypeForExtension(extension)
}

/**
 * The MIME type to put on the MediaItem when `config.type` names an adaptive format, so that
 * factories that read the item (and not the uri) pick the right source. Null otherwise.
 */
@OptIn(UnstableApi::class)
fun overriddenMimeType(config: NativeVideoConfig): String? {
  return when (contentTypeOverride(config)) {
    C.CONTENT_TYPE_HLS -> MimeTypes.APPLICATION_M3U8
    C.CONTENT_TYPE_DASH -> MimeTypes.APPLICATION_MPD
    C.CONTENT_TYPE_SS -> MimeTypes.APPLICATION_SS
    else -> null
  }
}

fun getSubtitlesConfiguration(
  config: NativeVideoConfig,
  skippedUris: Set<String> = emptySet(),
): List<MediaItem.SubtitleConfiguration> {
  val subtitlesConfiguration: MutableList<MediaItem.SubtitleConfiguration> = mutableListOf()

  if (config.externalSubtitles != null) {
    for (subtitle in config.externalSubtitles) {
      // A file that could not be loaded (404, unreachable host) is left out, so the video plays.
      if (subtitle.uri in skippedUris) continue
      val ext = if (subtitle.type == SubtitleType.AUTO) {
        MimeTypeMap.getFileExtensionFromUrl(subtitle.uri)
      } else {
        subtitle.type.toStringExtension()
      }

      val mimeType = when (ext?.lowercase()) {
        "srt" -> MimeTypes.APPLICATION_SUBRIP
        "vtt" -> MimeTypes.TEXT_VTT
        "ssa", "ass" -> MimeTypes.TEXT_SSA
        else -> {
          Log.e(TAG, "Unsupported subtitle extension '$ext' for URI: ${subtitle.uri}. Skipping this subtitle.")
          continue
        }
      }

      try {
        val subtitleConfig = MediaItem.SubtitleConfiguration.Builder(subtitle.uri.toUri())
          .setId("${TextTrackUtils.EXTERNAL_SUBTITLE_ID_PREFIX}${subtitle.uri}")
          .setMimeType(mimeType)
          .setRoleFlags(C.ROLE_FLAG_SUBTITLE)
          .setLabel(subtitle.label)
          .setLanguage(subtitle.language)
          .build()
        subtitlesConfiguration.add(subtitleConfig)
      } catch (e: Exception) {
        Log.e(TAG, "Error creating SubtitleConfiguration for URI ${subtitle.uri}: ${e.message}", e)
      }
    }
  }
  return subtitlesConfiguration
}

fun getLiveConfiguration(
  livePlaybackParams: LivePlaybackParams
): MediaItem.LiveConfiguration {
  val liveConfiguration = MediaItem.LiveConfiguration.Builder()

  livePlaybackParams.maxOffsetMs?.let {
    if (it >= 0) {
      liveConfiguration.setMaxOffsetMs(it.toLong())
    }
  }

  livePlaybackParams.minOffsetMs?.let {
    if (it >= 0) {
      liveConfiguration.setMinOffsetMs(it.toLong())
    }
  }

  livePlaybackParams.targetOffsetMs?.let {
    if (it >= 0) {
      liveConfiguration.setTargetOffsetMs(it.toLong())
    }
  }

  livePlaybackParams.maxPlaybackSpeed?.let {
    if (it >= 0) {
      liveConfiguration.setMaxPlaybackSpeed(it.toFloat())
    }
  }

  livePlaybackParams.minPlaybackSpeed?.let {
    if (it >= 0) {
      liveConfiguration.setMinPlaybackSpeed(it.toFloat())
    }
  }

  return liveConfiguration.build()
}

fun getCustomMetadata(metadata: CustomVideoMetadata): MediaMetadata {
  return MediaMetadata.Builder()
    .setDisplayTitle(metadata.title)
    .setTitle(metadata.title)
    .setSubtitle(metadata.subtitle)
    .setDescription(metadata.description)
    .setArtist(metadata.artist)
    .setArtworkUri(metadata.imageUri?.toUri())
    .build()
}
