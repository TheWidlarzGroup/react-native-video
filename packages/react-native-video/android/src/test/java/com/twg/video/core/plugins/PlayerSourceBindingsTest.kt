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

@UnstableApi
class PlayerSourceBindingsTest {
  private val player = mock(NativeVideoPlayer::class.java)
  private val source = mock(NativeVideoPlayerSource::class.java)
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
    val rejected = mock(NativeVideoPlayerSource::class.java)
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

  @Test fun setupFailureClosesInReverseOrderEvenIfOnePluginThrows() {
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
    bindings.release {}
    assertEquals(listOf("second", "first"), events)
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
    bindings.replace(player, mock(NativeVideoPlayerSource::class.java)) {}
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
