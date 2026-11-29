package com.twg.video.core.utils

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.os.Build
import android.webkit.URLUtil
import androidx.core.net.toUri
import com.margelo.nitro.video.NativeThumbnailOptions
import com.margelo.nitro.video.VideoThumbnail
import com.twg.video.core.PlayerError
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Takes frames from a video file with [MediaMetadataRetriever] and saves them as JPEG files.
 * The retriever reads progressive files (MP4, WebM, ...) only: HLS, DASH and DRM-protected
 * sources fail with `player/thumbnail-failed`.
 */
object VideoThumbnailGenerator {
  private const val JPEG_QUALITY = 80

  /** The folder that holds one player's thumbnails, in the app's cache directory. */
  fun directory(context: Context, playerId: String): File =
    File(File(context.cacheDir, "rnv-thumbnails"), playerId)

  fun removeDirectory(context: Context, playerId: String) {
    directory(context, playerId).deleteRecursively()
  }

  fun generate(
    context: Context,
    uri: String,
    headers: Map<String, String>?,
    times: DoubleArray,
    options: NativeThumbnailOptions?,
    directory: File
  ): Array<VideoThumbnail> {
    times.firstOrNull { !it.isFinite() || it < 0 }?.let {
      throw PlayerError.ThumbnailFailed("Invalid time $it")
    }
    val maxWidth = options?.maxWidth
    val maxHeight = options?.maxHeight
    if (maxWidth != null && maxWidth < 1) throw PlayerError.ThumbnailFailed("maxWidth must be at least 1")
    if (maxHeight != null && maxHeight < 1) throw PlayerError.ThumbnailFailed("maxHeight must be at least 1")
    if (times.isEmpty()) return emptyArray()

    val retriever = MediaMetadataRetriever()
    try {
      try {
        val parsed = uri.toUri()
        when {
          URLUtil.isFileUrl(uri) -> retriever.setDataSource(parsed.path)
          URLUtil.isNetworkUrl(uri) -> retriever.setDataSource(uri, headers ?: emptyMap())
          // content:// and res/raw videos (android.resource://<package>/<id>).
          URLUtil.isContentUrl(uri) || parsed.scheme == "android.resource" ->
            retriever.setDataSource(context, parsed)
          // Older Media3 builds res/raw URIs as rawresource:///<id>.
          parsed.scheme == "rawresource" -> retriever.setDataSource(
            context,
            "android.resource://${context.packageName}/${parsed.lastPathSegment}".toUri()
          )
          parsed.scheme == "asset" -> context.assets.openFd(parsed.path!!.trimStart('/')).use {
            retriever.setDataSource(it.fileDescriptor, it.startOffset, it.length)
          }
          else -> throw PlayerError.ThumbnailFailed("Unsupported source uri: $uri")
        }
      } catch (e: PlayerError) {
        throw e
      } catch (e: Exception) {
        // HLS and DASH manifests end up here: the retriever reads progressive files only.
        throw PlayerError.ThumbnailFailed("Cannot read frames from $uri (${e.message ?: e.javaClass.simpleName})")
      }

      val durationMs = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        ?.toLongOrNull()
      val frameUs = frameDurationUs(retriever, durationMs)

      directory.mkdirs()
      return Array(times.size) { index ->
        val time = times[index]
        var timeUs = (time * 1_000_000).roundToLong()
        // Past the end there is no frame; take the last one, as iOS does.
        if (durationMs != null && durationMs > 0) {
          timeUs = timeUs.coerceAtMost(max(0L, durationMs * 1000 - (frameUs ?: 0L)))
        }
        val bitmap = frameAt(retriever, timeUs, maxWidth, maxHeight)
          ?: throw PlayerError.ThumbnailFailed("No frame at $time s")
        try {
          val file = File(directory, "${UUID.randomUUID()}.jpg")
          FileOutputStream(file).use { out ->
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) {
              throw PlayerError.ThumbnailFailed("Could not encode the frame as JPEG")
            }
          }
          VideoThumbnail(
            uri = file.toUri().toString(),
            width = bitmap.width.toDouble(),
            height = bitmap.height.toDouble(),
            requestedTime = time,
            actualTime = actualTimeSeconds(timeUs, frameUs)
          )
        } finally {
          bitmap.recycle()
        }
      }
    } finally {
      try {
        retriever.release()
      } catch (_: Exception) {
        // Nothing left to clean up.
      }
    }
  }

  private fun frameAt(
    retriever: MediaMetadataRetriever,
    timeUs: Long,
    maxWidth: Double?,
    maxHeight: Double?
  ): Bitmap? {
    val option = MediaMetadataRetriever.OPTION_CLOSEST
    if (maxWidth == null && maxHeight == null) {
      return retriever.getFrameAtTime(timeUs, option)
    }
    val limitW = maxWidth?.toInt() ?: Int.MAX_VALUE
    val limitH = maxHeight?.toInt() ?: Int.MAX_VALUE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      // Keeps the aspect ratio and never scales up.
      return retriever.getScaledFrameAtTime(timeUs, option, limitW, limitH)
    }
    val frame = retriever.getFrameAtTime(timeUs, option) ?: return null
    val ratio = max(frame.width / limitW.toFloat(), frame.height / limitH.toFloat())
    if (ratio <= 1f) return frame
    val scaled = Bitmap.createScaledBitmap(
      frame,
      (frame.width / ratio).roundToInt().coerceAtLeast(1),
      (frame.height / ratio).roundToInt().coerceAtLeast(1),
      true
    )
    if (scaled !== frame) frame.recycle()
    return scaled
  }

  /** The length of one frame in microseconds, or null when the file does not say. */
  private fun frameDurationUs(retriever: MediaMetadataRetriever, durationMs: Long?): Long? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || durationMs == null || durationMs <= 0) return null
    val frames = retriever
      .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)
      ?.toLongOrNull()
      ?: return null
    if (frames <= 0) return null
    return durationMs * 1000 / frames
  }

  /** The start of the frame closest to [timeUs], which OPTION_CLOSEST decodes. */
  private fun actualTimeSeconds(timeUs: Long, frameUs: Long?): Double {
    if (frameUs == null || frameUs <= 0) return timeUs / 1_000_000.0
    val index = (timeUs.toDouble() / frameUs).roundToLong()
    return index * frameUs / 1_000_000.0
  }
}
