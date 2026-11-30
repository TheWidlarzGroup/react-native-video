package com.twg.video.core.utils

import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.webkit.URLUtil
import com.margelo.nitro.NitroModules
import com.margelo.nitro.video.VideoInformation
import com.twg.video.core.LibraryError
import androidx.core.net.toUri

object VideoInformationUtils {
  // The uri of a required asset (rawresource:///<id>) is one that only ExoPlayer understands.
  private fun contentUri(packageName: String, uri: Uri): Uri =
    if (uri.scheme == "rawresource") {
      "android.resource://$packageName/${uri.lastPathSegment}".toUri()
    } else {
      uri
    }

  fun fromUri(uri: String, headers: Map<String, String> = emptyMap()): VideoInformation {
    val retriever = MediaMetadataRetriever()
    try {
      return fromUri(uri, headers, retriever)
    } finally {
      retriever.release()
    }
  }

  private fun fromUri(
    uri: String,
    headers: Map<String, String>,
    retriever: MediaMetadataRetriever
  ): VideoInformation {
    var contentSize: Long? = null

    when {
      URLUtil.isFileUrl(uri) -> {
        retriever.setDataSource(uri.toUri().path)
      }
      URLUtil.isNetworkUrl(uri) -> {
        retriever.setDataSource(uri, headers)
      }
      else -> {
        val context = NitroModules.applicationContext ?: throw LibraryError.ApplicationContextNotFound
        val contentUri = contentUri(context.packageName, uri.toUri())
        retriever.setDataSource(context, contentUri)
        contentSize = try {
          context.contentResolver.openAssetFileDescriptor(contentUri, "r")?.use { it.length }
        } catch (_: Exception) {
          null
        }
      }
    }

    // Get dimensions
    val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toDoubleOrNull() ?: Double.NaN
    val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toDoubleOrNull() ?: Double.NaN

    // METADATA_KEY_DURATION returns milliseconds — convert to seconds to match iOS (CMTimeGetSeconds)
    val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: -1.0
    val duration = if (durationMs > 0) durationMs / 1000.0 else -1.0

    // If we have some valid info, but there is no duration it might be live
    val isLive = !width.isNaN() && !height.isNaN() && duration <= 0.0

    // Get bitrate
    val bitrate = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toDoubleOrNull() ?: Double.NaN

    // Get rotation
    val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0

    // Check for HDR by looking at color transfer (API 30+)
    val isHDR = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val colorTransfer = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_COLOR_TRANSFER)?.toIntOrNull()
      colorTransfer == MediaFormat.COLOR_TRANSFER_ST2084 || colorTransfer == MediaFormat.COLOR_TRANSFER_HLG
    } else {
      false
    }

    // Get file size
    val fileSize = contentSize ?: VideoFileHelper.getFileSizeFromUri(uri)

    val videoInfo = VideoInformation(
      bitrate = bitrate,
      width = width,
      height = height,
      duration = duration,
      fileSize = fileSize,
      isHDR = isHDR,
      isLive = isLive,
      orientation = VideoOrientationUtils.fromWHR(width.toInt(), height.toInt(), rotation)
    )

    return videoInfo
  }
}
