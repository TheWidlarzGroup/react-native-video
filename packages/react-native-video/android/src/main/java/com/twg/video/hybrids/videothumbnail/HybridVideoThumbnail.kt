package com.margelo.nitro.video

import android.util.Base64
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Promise
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.util.UUID

/**
 * A frame of the video, held in memory as encoded JPEG bytes (a direct [ByteBuffer], so
 * [getFileData] hands it to JS without a copy). Nothing is written to disk unless JS asks
 * for it; [dispose] drops the bytes at once.
 */
@DoNotStrip
@Keep
class HybridVideoThumbnail(
  jpeg: ByteArray,
  override val width: Double,
  override val height: Double,
  override val requestedTime: Double,
  override val actualTime: Double,
  /** Where [saveToTemporaryFileAsync] writes: the app's cache directory. */
  private val temporaryDirectory: File
) : HybridVideoThumbnailSpec() {
  @Volatile
  private var buffer: ByteBuffer? = ByteBuffer.allocateDirect(jpeg.size).apply {
    put(jpeg)
    flip()
  }

  override val memorySize: Long
    get() = buffer?.capacity()?.toLong() ?: 0L

  override fun dispose() {
    buffer = null
    super.dispose()
  }

  /** The bytes, or a clear error once the thumbnail is disposed. */
  private fun requireBuffer(): ByteBuffer =
    buffer ?: throw IllegalStateException(
      "This VideoThumbnail was disposed; its image is no longer available."
    )

  private fun bytes(): ByteArray {
    val view = requireBuffer().duplicate()
    view.clear()
    return ByteArray(view.capacity()).also { view.get(it) }
  }

  override fun getFileData(): ArrayBuffer = ArrayBuffer.wrap(requireBuffer())

  override fun getFileDataAsync(): Promise<ArrayBuffer> {
    val buffer = requireBuffer()
    return Promise.resolved(ArrayBuffer.wrap(buffer))
  }

  override fun saveToFileAsync(path: String): Promise<Unit> {
    val bytes = bytes()
    return Promise.async { write(bytes, path) }
  }

  override fun saveToTemporaryFileAsync(): Promise<String> {
    val bytes = bytes()
    return Promise.async {
      val file = File(temporaryDirectory, "rnv-thumbnail-${UUID.randomUUID()}.jpg")
      write(bytes, file.path)
      file.path
    }
  }

  override fun toDataUri(): String =
    "data:image/jpeg;base64," + Base64.encodeToString(bytes(), Base64.NO_WRAP)

  /** Writes to a new file: an existing file is not replaced. */
  private fun write(bytes: ByteArray, path: String) {
    if (path.startsWith("file://")) {
      throw IllegalArgumentException(
        "saveToFileAsync takes a filesystem path, not a file:// URL: $path"
      )
    }
    val file = File(path)
    val created = try {
      file.createNewFile()
    } catch (e: IOException) {
      throw IOException("Could not save the thumbnail to $path: ${e.message}", e)
    }
    if (!created) throw IOException("A file already exists at $path")
    try {
      FileOutputStream(file).use { it.write(bytes) }
    } catch (e: IOException) {
      file.delete()
      throw IOException("Could not save the thumbnail to $path: ${e.message}", e)
    }
  }
}
