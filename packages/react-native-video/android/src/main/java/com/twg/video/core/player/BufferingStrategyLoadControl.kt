package com.twg.video.core.player

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.upstream.DefaultAllocator
import com.margelo.nitro.video.BufferingStrategy
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Method
import java.lang.reflect.Proxy
import kotlin.math.floor

/**
 * A [DefaultLoadControl] with `bufferConfig.bufferingStrategy` on top, as in v6:
 * - `disableBuffering` loads only what playback needs to start or resume and nothing ahead
 *   of that. v6 refused every load; with this Media3 that ends in "Playback stuck buffering
 *   and not loading" before the first frame, so the buffer is allowed to reach the
 *   `bufferForPlayback…` durations,
 * - `dependingOnMemory` stops loading while the buffer has reached its share of the heap or
 *   the app is short on free memory, and otherwise behaves like the default.
 *
 * The app may run another Media3 than the one the library is compiled against: Gradle gives
 * the app the newest one any dependency asks for. So neither extending [DefaultLoadControl]
 * nor wrapping it in a class works across releases. Its protected constructor is gone since
 * 1.9 (`NoSuchMethodError`, #4895), 1.8 calls another `onTracksSelected`, and 1.9 added an
 * abstract `getAllocator(PlayerId)` (`AbstractMethodError`). [create] returns a proxy of
 * [LoadControl] instead: every call goes to a [DefaultLoadControl] made by its builder, whose
 * API has not changed, except that `shouldContinueLoading` can say no first.
 */
@OptIn(UnstableApi::class)
object BufferingStrategyLoadControl {
  const val DEFAULT_MAX_HEAP_ALLOCATION_PERCENT = 1.0
  const val DEFAULT_MIN_BUFFER_MEMORY_RESERVE_PERCENT = 0.0

  // proguard-rules.pro keeps this name in apps that shrink their code.
  private val shouldContinueLoading: Method =
    LoadControl::class.java.getMethod(
      "shouldContinueLoading",
      LoadControl.Parameters::class.java
    )

  /** [loadControl] is built with [bufferAllocator] and the durations of the buffer config. */
  fun create(
    loadControl: DefaultLoadControl,
    bufferAllocator: DefaultAllocator,
    bufferForPlaybackMs: Int,
    bufferForPlaybackAfterRebufferMs: Int,
    strategy: BufferingStrategy,
    maxHeapAllocationPercent: Double,
    minBufferMemoryReservePercent: Double,
    memoryClassMb: Int
  ): LoadControl {
    val policy = LoadingPolicy(
      bufferAllocator,
      maxOf(bufferForPlaybackMs, bufferForPlaybackAfterRebufferMs) * 1000L,
      strategy,
      floor(memoryClassMb * maxHeapAllocationPercent * 1024 * 1024).toLong(),
      minBufferMemoryReservePercent
    )
    return Proxy.newProxyInstance(
      LoadControl::class.java.classLoader,
      arrayOf(LoadControl::class.java)
    ) { proxy, method, args ->
      when {
        // Called on every loading step, so without reflection: this method is the same in
        // every release.
        method == shouldContinueLoading -> {
          val parameters = args[0] as LoadControl.Parameters
          if (policy.stopsLoading(parameters)) {
            false
          } else {
            loadControl.shouldContinueLoading(parameters)
          }
        }
        // The proxy is an object of its own, not the load control it calls.
        method.declaringClass == Any::class.java -> when (method.name) {
          "equals" -> proxy === args?.get(0)
          "hashCode" -> System.identityHashCode(proxy)
          else -> "BufferingStrategyLoadControl($strategy)"
        }
        else -> try {
          method.invoke(loadControl, *(args ?: emptyArray()))
        } catch (e: InvocationTargetException) {
          throw e.targetException
        }
      }
    } as LoadControl
  }

  private class LoadingPolicy(
    private val bufferAllocator: DefaultAllocator,
    private val neededForPlaybackUs: Long,
    private val strategy: BufferingStrategy,
    private val availableHeapBytes: Long,
    private val minBufferMemoryReservePercent: Double
  ) {
    private val runtime = Runtime.getRuntime()

    /** Whether loading stops here; otherwise [DefaultLoadControl] decides. */
    fun stopsLoading(parameters: LoadControl.Parameters): Boolean =
      when (strategy) {
        BufferingStrategy.DISABLEBUFFERING ->
          parameters.bufferedDurationUs >= neededForPlaybackUs
        // Never stop below what playback needs to start or resume: Media3 fails with
        // "Playback stuck buffering and not loading" when loading stops there.
        BufferingStrategy.DEPENDINGONMEMORY ->
          parameters.bufferedDurationUs >= neededForPlaybackUs && isShortOnMemory(parameters)
        BufferingStrategy.DEFAULT -> false
      }

    private fun isShortOnMemory(parameters: LoadControl.Parameters): Boolean {
      val loadedBytes = bufferAllocator.totalBytesAllocated
      if (availableHeapBytes > 0 && loadedBytes >= availableHeapBytes) {
        return true
      }

      val usedMemory = runtime.totalMemory() - runtime.freeMemory()
      val freeMemory = runtime.maxMemory() - usedMemory
      val reserveMemory = (minBufferMemoryReservePercent * runtime.maxMemory()).toLong()
      val bufferedMs = parameters.bufferedDurationUs / 1000
      if (reserveMemory > freeMemory && bufferedMs > 2000) {
        // Not enough memory in reserve: stop buffering so other components can use it.
        return true
      }

      if (runtime.freeMemory() == 0L) {
        runtime.gc()
        return true
      }
      return false
    }
  }
}
