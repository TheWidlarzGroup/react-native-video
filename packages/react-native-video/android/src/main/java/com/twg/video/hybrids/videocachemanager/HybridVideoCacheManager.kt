package com.margelo.nitro.video

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.twg.video.core.player.VideoCache

/**
 * `setVideoCacheSizeAsync`, `getVideoCacheSizeAsync`, `clearVideoCacheAsync` and
 * `removeFromVideoCacheAsync` from JS. [Promise.async] runs the work on a background thread:
 * it waits for the cache's lock and touches the disk.
 */
@OptIn(UnstableApi::class)
@DoNotStrip
class HybridVideoCacheManager : HybridVideoCacheManagerSpec() {
  private val applicationContext: Context
    get() = NitroModules.applicationContext
      ?: throw IllegalStateException(
        "NitroModules.applicationContext has not been initialized."
      )

  override fun setMaxSize(bytes: Double): Promise<Unit> {
    val context = applicationContext
    // JS checks the value; anything that still is not a finite number keeps the limit as it is.
    // Set here and not in the background: a player created right after the call must not open
    // the cache with the old limit, and two calls must not swap places.
    if (bytes.isFinite()) VideoCache.setMaxBytes(bytes.toLong())
    return Promise.async { VideoCache.trim(context) }
  }

  override fun getSize(): Promise<Double> {
    val context = applicationContext
    return Promise.async { VideoCache.size(context).toDouble() }
  }

  override fun clear(): Promise<Unit> {
    val context = applicationContext
    return Promise.async { VideoCache.clear(context) }
  }

  override fun remove(uri: String, headers: Map<String, String>?): Promise<Boolean> {
    val context = applicationContext
    return Promise.async { VideoCache.remove(context, uri, headers) }
  }
}
