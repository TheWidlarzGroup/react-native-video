package com.twg.video.core.plugins

import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi

/** Optional capability for plugins that own resources for one player's use of a source. */
interface PlayerSourceBinding {
  /**
   * Return a fresh handle per assignment, null to opt out, or throw to reject before playback changes.
   * [source] is the source selected by overrideSource, as seen by the media factories.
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
    replace(player, source, prepare = {}) { install() }
  }

  @MainThread
  fun <T> replace(
    player: NativeVideoPlayer,
    source: NativeVideoPlayerSource,
    prepare: () -> T,
    install: (T) -> Unit
  ) {
    val previous = checkNotNull(current) { "Cannot bind a released player" }
    check(!replacing) { "Cannot replace a source from inside a source binding" }
    replacing = true
    try {
      val candidate = mutableListOf<AutoCloseable>()
      val prepared = try {
        val effectiveSource = source.overriddenSource
        for (plugin in PluginsRegistry.shared.sourceBindingPlugins) {
          plugin.bindPlayerSource(player, effectiveSource)?.let { candidate.add(it) }
        }
        prepare()
      } catch (failure: Throwable) {
        closeAll(candidate)
        throw failure
      }
      try {
        install(prepared)
        checkNotNull(current) { "Player released during source binding" }
      } catch (failure: Throwable) {
        if (current == null) {
          closeAll(candidate)
        } else {
          // ExoPlayer may already be reading either source. release() only posts the teardown.
          current = previous + candidate
          player.release()
        }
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
