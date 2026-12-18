package com.twg.video.core.plugins

import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi

/** Optional capability for plugins that own resources for one player's use of a source. */
interface PlayerSourceBinding {
  /**
   * Return a fresh handle per assignment, null to opt out, or throw to reject before playback changes.
   * A source can be shared, and a replacement can overlap the previous handle for that same source.
   * The handle must never retain [player]. It closes on main on rollback, replacement or teardown.
   */
  @UnstableApi
  @MainThread
  fun bindPlayerSource(player: NativeVideoPlayer, source: NativeVideoPlayerSource): AutoCloseable?
}

/** Owned by the player's phantom reference. Never store the player or the install callback here. */
@OptIn(UnstableApi::class)
internal class PlayerSourceBindings {
  private var current: List<AutoCloseable>? = emptyList() // null after teardown
  private var replacing = false

  @MainThread
  fun replace(player: NativeVideoPlayer, source: NativeVideoPlayerSource, install: () -> Unit) {
    val previous = checkNotNull(current) { "Cannot bind a released player" }
    check(!replacing) { "Cannot replace a source from inside a source binding" }
    replacing = true
    try {
      val candidate = mutableListOf<AutoCloseable>()
      try {
        for (plugin in PluginsRegistry.shared.sourceBindingPlugins) {
          plugin.bindPlayerSource(player, source)?.let { candidate.add(it) }
        }
        install()
        checkNotNull(current) { "Player released during source binding" }
      } catch (failure: Throwable) {
        closeAll(candidate)
        throw failure
      }
      current = candidate
      closeAll(previous)
    } finally {
      replacing = false
    }
  }

  @MainThread
  fun release(teardown: () -> Unit) {
    val previous = current ?: return
    current = null
    try {
      teardown()
    } finally {
      closeAll(previous)
    }
  }

  private fun closeAll(handles: List<AutoCloseable>) {
    for (handle in handles.asReversed()) {
      try {
        handle.close()
      } catch (_: Exception) {
        // A plugin's cleanup must neither mask the rejection nor skip another plugin's cleanup.
        Log.e("ReactNativeVideo", "Failed to close a plugin source binding")
      }
    }
  }
}
