package com.twg.video.core.utils

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.os.Build
import android.webkit.URLUtil
import androidx.core.net.toUri
import com.margelo.nitro.video.NativeThumbnailOptions
import com.twg.video.core.PlayerError
import com.margelo.nitro.video.HybridVideoThumbnail
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Takes frames from a video file with [MediaMetadataRetriever] and encodes them as JPEG in
 * memory.
 * The retriever reads progressive files (MP4, WebM, ...) only: HLS, DASH and DRM-protected
 * sources fail with `player/thumbnail-failed`.
 */
object VideoThumbnailGenerator {
  private const val JPEG_QUALITY = 80
  // Retrievers (and threads) working at once, and the fewest frames worth another one.
  private const val MAX_WORKERS = 3
  private const val MIN_FRAMES_PER_WORKER = 4

  fun generate(
    context: Context,
    uri: String,
    headers: Map<String, String>?,
    times: DoubleArray,
    options: NativeThumbnailOptions?,
    onThumbnailReady: ((HybridVideoThumbnail, Int) -> Unit)? = null
  ): Array<HybridVideoThumbnail> {
    times.firstOrNull { !it.isFinite() || it < 0 }?.let {
      throw PlayerError.ThumbnailFailed("Invalid time $it")
    }
    val maxWidth = options?.maxWidth
    val maxHeight = options?.maxHeight
    if (maxWidth != null && maxWidth < 1) throw PlayerError.ThumbnailFailed("maxWidth must be at least 1")
    if (maxHeight != null && maxHeight < 1) throw PlayerError.ThumbnailFailed("maxHeight must be at least 1")
    if (times.isEmpty()) return emptyArray()
    val option = if (options?.exact == false) {
      MediaMetadataRetriever.OPTION_CLOSEST_SYNC
    } else {
      MediaMetadataRetriever.OPTION_CLOSEST
    }

    // One retriever per worker: a retriever is not thread-safe, and each one decodes its own
    // run of times in increasing order, which keeps its decoder moving forward.
    val workers = min(MAX_WORKERS, (times.size + MIN_FRAMES_PER_WORKER - 1) / MIN_FRAMES_PER_WORKER)
      .coerceAtLeast(1)
    val retrievers = ArrayList<MediaMetadataRetriever>(workers)
    try {
      repeat(workers) { retrievers.add(openRetriever(context, uri, headers)) }
      val first = retrievers[0]
      val durationMs = first
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        ?.toLongOrNull()
      val frameUs = frameDurationUs(first, durationMs)
      val reporting = Reporting(options?.requestedTimes, options?.timeOffset ?: 0.0, context.cacheDir)

      val order = times.indices.sortedBy { times[it] }
      val chunk = (order.size + workers - 1) / workers
      val results = arrayOfNulls<HybridVideoThumbnail>(times.size)
      val failure = AtomicReference<Throwable?>(null)
      val threads = (0 until workers).map { worker ->
        val indices = order.drop(worker * chunk).take(chunk)
        val retriever = retrievers[worker]
        thread(name = "rnv-thumbnails-$worker") {
          for (index in indices) {
            if (failure.get() != null) return@thread
            try {
              val thumbnail = thumbnailAt(
                retriever, index, times[index], durationMs, frameUs, option, maxWidth, maxHeight, reporting
              )
              results[index] = thumbnail
              onThumbnailReady?.invoke(thumbnail, index)
            } catch (e: Throwable) {
              failure.compareAndSet(null, e)
              return@thread
            }
          }
        }
      }
      threads.forEach { it.join() }
      failure.get()?.let { error ->
        throw error as? PlayerError ?: PlayerError.ThumbnailFailed(error.message ?: error.javaClass.simpleName)
      }
      return Array(times.size) { results[it] ?: throw PlayerError.ThumbnailFailed("A frame is missing") }
    } finally {
      retrievers.forEach {
        try {
          it.release()
        } catch (_: Exception) {
          // Nothing left to clean up.
        }
      }
    }
  }

  private fun openRetriever(
    context: Context,
    uri: String,
    headers: Map<String, String>?
  ): MediaMetadataRetriever {
    val retriever = MediaMetadataRetriever()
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
      return retriever
    } catch (e: Throwable) {
      try {
        retriever.release()
      } catch (_: Exception) {
        // Nothing left to clean up.
      }
      if (e is PlayerError) throw e
      // HLS and DASH manifests end up here: the retriever reads progressive files only.
      throw PlayerError.ThumbnailFailed("Cannot read frames from $uri (${e.message ?: e.javaClass.simpleName})")
    }
  }

  /**
   * How the times are reported on the thumbnails: on a cropped source the app's own times
   * (from `cropStart`) instead of the times in the file.
   */
  private class Reporting(
    private val requestedTimes: DoubleArray?,
    private val timeOffset: Double,
    val temporaryDirectory: File
  ) {
    fun requestedTime(index: Int, fileTime: Double): Double =
      requestedTimes?.getOrNull(index) ?: fileTime

    fun actualTime(fileTime: Double): Double = max(0.0, fileTime - timeOffset)
  }

  private fun thumbnailAt(
    retriever: MediaMetadataRetriever,
    index: Int,
    time: Double,
    durationMs: Long?,
    frameUs: Long?,
    option: Int,
    maxWidth: Double?,
    maxHeight: Double?,
    reporting: Reporting
  ): HybridVideoThumbnail {
    var timeUs = (time * 1_000_000).roundToLong()
    // Past the end there is no frame; take the last one, as iOS does.
    if (durationMs != null && durationMs > 0) {
      timeUs = timeUs.coerceAtMost(max(0L, durationMs * 1000 - (frameUs ?: 0L)))
    }
    val bitmap = frameAt(retriever, timeUs, option, maxWidth, maxHeight)
      ?: throw PlayerError.ThumbnailFailed("No frame at $time s")
    try {
      val out = ByteArrayOutputStream()
      if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) {
        throw PlayerError.ThumbnailFailed("Could not encode the frame as JPEG")
      }
      // With OPTION_CLOSEST_SYNC the retriever does not say which keyframe it decoded.
      val actualTime = if (option == MediaMetadataRetriever.OPTION_CLOSEST) {
        actualTimeSeconds(timeUs, frameUs)
      } else {
        timeUs / 1_000_000.0
      }
      return HybridVideoThumbnail(
        jpeg = out.toByteArray(),
        width = bitmap.width.toDouble(),
        height = bitmap.height.toDouble(),
        requestedTime = reporting.requestedTime(index, time),
        actualTime = reporting.actualTime(actualTime),
        temporaryDirectory = reporting.temporaryDirectory
      )
    } finally {
      bitmap.recycle()
    }
  }

  private fun frameAt(
    retriever: MediaMetadataRetriever,
    timeUs: Long,
    option: Int,
    maxWidth: Double?,
    maxHeight: Double?
  ): Bitmap? {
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
