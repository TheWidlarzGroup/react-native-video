package com.twg.video.core.player

import com.margelo.nitro.video.BufferConfig
import com.twg.video.core.PlayerError

/**
 * The buffer durations (ms) for the load control. Media3 throws unless
 * `bufferForPlaybackMs` and `bufferForPlaybackAfterRebufferMs` <= `minBufferMs` <= `maxBufferMs`,
 * so a value that the app left out follows the ones it gave: `{ minBufferMs: 15000 }` raises the
 * maximum, `{ maxBufferMs: 3000 }` lowers the minimum. Given values are never changed.
 */
internal data class BufferDurations(
  val minBufferMs: Int,
  val maxBufferMs: Int,
  val bufferForPlaybackMs: Int,
  val bufferForPlaybackAfterRebufferMs: Int,
  val backBufferDurationMs: Int
) {
  companion object {
    private const val DEFAULT_MIN_BUFFER_MS = 5000
    private const val DEFAULT_MAX_BUFFER_MS = 10000
    private const val DEFAULT_BUFFER_FOR_PLAYBACK_MS = 1000
    private const val DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 2000
    private const val DEFAULT_BACK_BUFFER_MS = 0

    /** @throws PlayerError.InvalidBufferConfig if the given values contradict each other. */
    fun from(config: BufferConfig?): BufferDurations {
      val givenMin = given(config?.minBufferMs)
      val givenMax = given(config?.maxBufferMs)
      val givenPlayback = given(config?.bufferForPlaybackMs)
      val givenRebuffer = given(config?.bufferForPlaybackAfterRebufferMs)

      requireOrder("minBufferMs", givenMin, "maxBufferMs", givenMax)
      for ((name, value) in listOf("minBufferMs" to givenMin, "maxBufferMs" to givenMax)) {
        requireOrder("bufferForPlaybackMs", givenPlayback, name, value)
        requireOrder("bufferForPlaybackAfterRebufferMs", givenRebuffer, name, value)
      }

      val limit = givenMin ?: givenMax ?: Int.MAX_VALUE
      val playback = givenPlayback ?: minOf(DEFAULT_BUFFER_FOR_PLAYBACK_MS, limit)
      val rebuffer = givenRebuffer ?: minOf(DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS, limit)
      val min = givenMin
        ?: maxOf(minOf(DEFAULT_MIN_BUFFER_MS, givenMax ?: Int.MAX_VALUE), playback, rebuffer)

      return BufferDurations(
        minBufferMs = min,
        maxBufferMs = givenMax ?: maxOf(DEFAULT_MAX_BUFFER_MS, min),
        bufferForPlaybackMs = playback,
        bufferForPlaybackAfterRebufferMs = rebuffer,
        backBufferDurationMs = given(config?.backBufferDurationMs) ?: DEFAULT_BACK_BUFFER_MS
      )
    }

    // NaN and negative values count as left out.
    private fun given(value: Double?): Int? = value?.takeIf { it >= 0 }?.toInt()

    private fun requireOrder(lowName: String, low: Int?, highName: String, high: Int?) {
      if (low != null && high != null && low > high) {
        throw PlayerError.InvalidBufferConfig("$lowName ($low) is greater than $highName ($high)")
      }
    }
  }
}
