package com.twg.video.core.player

import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import com.margelo.nitro.video.HybridVideoPlayer
import com.twg.video.core.VideoManager
import com.twg.video.core.plugins.PlayerSourceBindings
import java.lang.ref.PhantomReference
import java.lang.ref.ReferenceQueue

/**
 * Releases the ExoPlayer of a [HybridVideoPlayer] that was dropped without release(), once the garbage
 * collector finds the player unreachable. JS dropping the player object does not do it: Nitro (0.37)
 * only gives up its reference to the Kotlin object then and calls dispose() only when JS does, and the
 * collector can't free the ExoPlayer itself, because its playback thread keeps it alive.
 *
 * Why a phantom reference and not finalize() or java.lang.ref.Cleaner: finalize() is deprecated and runs
 * on the finalizer thread, while ExoPlayer must be released on the thread it was created on (main), and
 * Cleaner needs API 33 (minSdk is 24). A daemon thread waits on the queue and posts the release to main.
 *
 * The reference must not lead back to the player, or the player would never be unreachable: it holds
 * the plugin handles and the ExoPlayer, whose listeners hold the player weakly (see [WeakPlayerListener]).
 */
@OptIn(UnstableApi::class)
internal object DroppedPlayerCleaner {
  private const val TAG = "DroppedPlayerCleaner"

  class Tracked internal constructor(
    owner: HybridVideoPlayer,
    @Volatile internal var exoPlayer: ExoPlayer?
  ) : PhantomReference<HybridVideoPlayer>(owner, queue) {
    val sourceBindings = PlayerSourceBindings()
  }

  private val queue = ReferenceQueue<HybridVideoPlayer>()

  // A phantom reference is only enqueued while it is itself reachable. Guarded by `lock`.
  private val tracked = HashSet<Tracked>()
  private val lock = Any()
  private var started = false

  private val mainHandler = Handler(Looper.getMainLooper())

  /**
   * Starts watching [owner]: when it is collected, the ExoPlayer in the returned [Tracked] is released.
   * The owner updates it there when it builds a new one.
   */
  fun track(owner: HybridVideoPlayer, exoPlayer: ExoPlayer): Tracked {
    val reference = Tracked(owner, exoPlayer)
    synchronized(lock) {
      tracked.add(reference)
      startIfNeeded()
    }
    return reference
  }

  /** Stops watching, for a player that its owner releases. */
  fun untrack(reference: Tracked) {
    synchronized(lock) { tracked.remove(reference) }
    reference.exoPlayer = null
    reference.clear()
  }

  private fun startIfNeeded() {
    if (started) return
    started = true
    Thread({ watch() }, "RNVDroppedPlayerCleaner").apply {
      isDaemon = true
      start()
    }
  }

  private fun watch() {
    while (true) {
      try {
        onDropped(queue.remove() as Tracked)
      } catch (_: InterruptedException) {
        continue
      }
    }
  }

  // Its own function, so nothing of the last player stays in a local of the loop while the thread waits
  // for the next one: the ExoPlayer holds the PlayerView it drew on, and with it the activity.
  private fun onDropped(reference: Tracked) {
    synchronized(lock) { tracked.remove(reference) }
    val exoPlayer = reference.exoPlayer ?: return
    reference.exoPlayer = null
    mainHandler.post {
      reference.sourceBindings.release { release(exoPlayer) }
    }
  }

  @MainThread
  private fun release(exoPlayer: ExoPlayer) {
    Log.w(TAG, "A VideoPlayer was dropped without release(); releasing its native player")
    try {
      exoPlayer.release()
    } catch (e: Exception) {
      Log.e(TAG, "Failed to release the native player of a dropped VideoPlayer", e)
    }
    // The dropped player can't unregister itself: give up the audio focus and mode it held.
    VideoManager.audioFocusManager.onPlayerDropped()
  }
}
