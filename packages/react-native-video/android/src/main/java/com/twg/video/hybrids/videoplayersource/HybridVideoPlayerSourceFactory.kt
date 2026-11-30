package com.margelo.nitro.video

import android.content.Context
import android.net.Uri
import androidx.media3.datasource.RawResourceDataSource
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import java.io.File

@DoNotStrip
class HybridVideoPlayerSourceFactory: HybridVideoPlayerSourceFactorySpec() {
  private val applicationContext: Context
    get() = NitroModules.applicationContext
      ?: throw IllegalStateException(
        "NitroModules.applicationContext has not been initialized."
      )

  // Without a scheme it is a file path, or the name of a resource: a required asset of a
  // release build. Anything else is left as it is and fails as a source that cannot be loaded.
  private fun normalizeUri(input: String): String {
    if (input.startsWith("/")) {
      return Uri.fromFile(File(input)).toString()
    }

    if (Uri.parse(input).scheme != null) {
      return input
    }

    // getIdentifier() would also take a number or a "type/name"
    val resId = if (RESOURCE_NAME.matches(input)) {
      applicationContext.resources.getIdentifier(input, "raw", applicationContext.packageName)
    } else {
      0
    }

    return if (resId == 0) input else RawResourceDataSource.buildRawResourceUri(resId).toString()
  }

  override fun fromUri(uri: String): HybridVideoPlayerSourceSpec {
    val config = NativeVideoConfig(
      uri = normalizeUri(uri),
      externalSubtitles = null,
      drm = null,
      headers = null,
      bufferConfig = null,
      metadata = null,
      startPosition = null,
      cropStart = null,
      cropEnd = null,
      initializeOnCreation = true,
      ads = null,
      shouldCache = null,
      minLoadRetryCount = null,
      disableDisconnectError = null,
      type = null,
      textTracksAllowChunklessPreparation = null,
      cmcd = null
    )

    return HybridVideoPlayerSource(config)
  }

  override fun fromVideoConfig(config: NativeVideoConfig): HybridVideoPlayerSourceSpec {
    return HybridVideoPlayerSource(config.copy(uri = normalizeUri(config.uri)))
  }

  override val memorySize: Long
    get() = 0

  private companion object {
    val RESOURCE_NAME = Regex("[A-Za-z_]\\w*")
  }
}
