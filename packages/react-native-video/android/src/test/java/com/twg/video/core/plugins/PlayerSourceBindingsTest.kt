package com.twg.video.core.plugins

import android.util.Log
import androidx.media3.common.util.UnstableApi
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.mockito.MockedStatic
import org.mockito.Mockito.mock
import org.mockito.Mockito.mockStatic
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions

@UnstableApi
class PlayerSourceBindingsTest {
  private val player = mock(NativeVideoPlayer::class.java)
  private val source = NativeVideoPlayerSource()
  private val registry = PluginsRegistry.shared
  private val bindings = PlayerSourceBindings()
  private val events = mutableListOf<String>()
  private val plugins = mutableListOf<ReactNativeVideoPlugin>()
  private lateinit var log: MockedStatic<Log>

  @Before fun setUp() {
    log = mockStatic(Log::class.java)
  }

  @After fun tearDown() {
    plugins.forEach { registry.unregister(it) }
    log.close()
  }

  private fun plugin(
    name: String,
    bind: (NativeVideoPlayer, NativeVideoPlayerSource) -> AutoCloseable?
  ): ReactNativeVideoPlugin {
    val plugin = object : ReactNativeVideoPlugin(name), PlayerSourceBinding {
      override fun bindPlayerSource(player: NativeVideoPlayer, source: NativeVideoPlayerSource) =
        bind(player, source)
    }
    plugins.add(plugin)
    return plugin
  }

  @Test fun initialAndReplacementBindingsUseTheSourcesSelectedByAnotherPlugin() {
    val replacement = NativeVideoPlayerSource()
    val effectiveInitial = NativeVideoPlayerSource()
    val effectiveReplacement = NativeVideoPlayerSource()
    plugins.add(object : ReactNativeVideoPlugin("redirect") {
      override fun overrideSource(source: NativeVideoPlayerSource): NativeVideoPlayerSource {
        events.add("override")
        return if (source === replacement) effectiveReplacement else effectiveInitial
      }
    })
    val bound = mutableListOf<NativeVideoPlayerSource>()
    plugin("reader") { _, item ->
      bound.add(item)
      null
    }
    bindings.replace(player, source) {}
    bindings.replace(player, replacement) {}
    bindings.replace(player, source) {}
    assertEquals(listOf(effectiveInitial, effectiveReplacement, effectiveInitial), bound)
    assertEquals(listOf("override", "override"), events)
  }

  @Test fun sharedSourceHasSeparateBindingsForEachPlayerAndReplacement() {
    val otherPlayer = mock(NativeVideoPlayer::class.java)
    val other = PlayerSourceBindings()
    var next = 0
    plugin("reader") { owner, item ->
      assertSame(source, item)
      val id = ++next
      assertSame(if (id == 2) otherPlayer else player, owner)
      AutoCloseable { events.add("close $id") }
    }
    bindings.replace(player, source) {}
    other.replace(otherPlayer, source) {}
    bindings.replace(player, source) { events.add("install") }
    assertEquals(listOf("install", "close 1"), events)
    bindings.release {}
    bindings.release {}
    other.release {}
    assertEquals(listOf("install", "close 1", "close 3", "close 2"), events)
  }

  @Test fun rejectionRollsBackOnlyNewBindingsAndLeavesPendingLoadAlone() {
    val rejected = NativeVideoPlayerSource()
    val reason = IllegalArgumentException()
    plugin("first") { _, item ->
      AutoCloseable { events.add(if (item === source) "current" else "candidate") }
    }
    plugin("second") { _, item ->
      if (item === rejected) throw reason
      null
    }
    bindings.replace(player, source) {}
    assertSame(reason, assertThrows(IllegalArgumentException::class.java) {
      bindings.replace(player, rejected) { events.add("cancel pending load") }
    })
    assertEquals(listOf("candidate"), events)
    bindings.release {}
    assertEquals(listOf("candidate", "current"), events)
  }

  @Test fun factoryRejectionRollsBackImmediatelyWithoutReleasingThePlayer() {
    plugin("reader") { _, item ->
      AutoCloseable { events.add(if (item === source) "old closed" else "candidate closed") }
    }
    bindings.replace(player, source) {}
    val failure = IllegalStateException()
    val prepare: () -> Unit = { throw failure }
    assertSame(failure, assertThrows(IllegalStateException::class.java) {
      bindings.replace(player, NativeVideoPlayerSource(), prepare) { events.add("install") }
    })
    assertEquals(listOf("candidate closed"), events)
    verifyNoInteractions(player)
    bindings.release { events.add("native release") }
    assertEquals(listOf("candidate closed", "native release", "old closed"), events)
  }

  @Test fun partialReplacementRetainsBothSourcesUntilDeferredNativeRelease() {
    val candidate = NativeVideoPlayerSource()
    plugin("reader") { _, item ->
      AutoCloseable { events.add(if (item === source) "old closed" else "candidate closed") }
    }
    bindings.replace(player, source) {}
    val failure = IllegalStateException()
    assertSame(failure, assertThrows(IllegalStateException::class.java) {
      bindings.replace(player, candidate) {
        events.add("native setMediaSource")
        throw failure
      }
    })
    assertEquals(listOf("native setMediaSource"), events)
    verify(player).release()
    bindings.release { events.add("native release") }
    assertEquals(listOf("native setMediaSource", "native release", "candidate closed", "old closed"), events)
  }

  @Test fun initialSetupFailureClosesInReverseOrderAfterNativeReleaseEvenIfOnePluginThrows() {
    plugin("first") { _, _ -> AutoCloseable { events.add("first") } }
    plugin("second") { _, _ ->
      AutoCloseable {
        events.add("second")
        error("cleanup")
      }
    }
    val failure = IllegalStateException()
    assertSame(failure, assertThrows(IllegalStateException::class.java) {
      bindings.replace(player, source) { throw failure }
    })
    assertEquals(emptyList<String>(), events)
    verify(player).release()
    bindings.release { events.add("native release") }
    assertEquals(listOf("native release", "second", "first"), events)
  }

  @Test fun clearOrReleaseClosesAfterNativeTeardownEvenWhenTeardownFails() {
    val plugin = plugin("first") { _, _ -> AutoCloseable { events.add("closed") } }
    bindings.replace(player, source) {}
    registry.unregister(plugin)
    val failure = IllegalStateException()
    assertSame(failure, assertThrows(IllegalStateException::class.java) {
      bindings.release {
        events.add("release player")
        throw failure
      }
    })
    bindings.release { events.add("release twice") }
    assertThrows(IllegalStateException::class.java) {
      bindings.replace(player, source) { events.add("revived") }
    }
    assertEquals(listOf("release player", "closed"), events)
  }

  @Test fun teardownDuringInstallationCannotReviveEitherBinding() {
    plugin("reader") { _, item ->
      AutoCloseable { events.add(if (item === source) "old closed" else "candidate closed") }
    }
    bindings.replace(player, source) {}
    assertThrows(IllegalStateException::class.java) {
      bindings.replace(player, NativeVideoPlayerSource()) {
        bindings.release { events.add("native release") }
      }
    }
    bindings.release { events.add("release twice") }
    assertEquals(listOf("native release", "old closed", "candidate closed"), events)
  }

  @Test fun nestedReplacementCannotOverwriteAnInFlightBinding() {
    plugin("reader") { _, _ -> AutoCloseable { events.add("closed") } }
    bindings.replace(player, source) {
      assertThrows(IllegalStateException::class.java) {
        bindings.replace(player, source) { events.add("nested") }
      }
    }
    bindings.release {}
    assertEquals(listOf("closed"), events)
  }

  @Test fun replacementWithoutInterestedPluginsClearsAllPreviousBindings() {
    plugins.add(ReactNativeVideoPlugin("regular"))
    plugin("first") { _, item ->
      if (item === source) AutoCloseable { events.add("first") } else null
    }
    plugin("second") { _, item ->
      if (item === source) AutoCloseable {
        events.add("second")
        error("cleanup")
      } else null
    }
    bindings.replace(player, source) {}
    bindings.replace(player, NativeVideoPlayerSource()) {}
    assertEquals(listOf("second", "first"), events)
    bindings.release {}
    assertEquals(2, events.size)
  }

  @Test fun registrationChangesAffectOnlyTheNextBindingAndCleanupUsesOriginalHandles() {
    lateinit var original: ReactNativeVideoPlugin
    val first = plugin("first") { _, _ ->
      registry.unregister(original)
      plugin("replacement") { _, _ -> AutoCloseable { events.add("new") } }
      null
    }
    original = plugin("replacement") { _, _ -> AutoCloseable { events.add("original") } }
    bindings.replace(player, source) {}
    registry.unregister(first)
    registry.unregister(original)
    bindings.replace(player, source) {}
    assertEquals(listOf("original"), events)
    bindings.release {}
    assertEquals(listOf("original", "new"), events)
  }
}
