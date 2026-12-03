package com.margelo.nitro.video

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import com.facebook.proguard.annotations.DoNotStrip
import com.twg.video.core.VideoManager
import com.twg.video.core.VideoViewError
import com.twg.video.core.utils.ControlsStylesUtils
import com.twg.video.core.utils.PictureInPictureUtils
import com.twg.video.core.utils.Threading
import java.util.UUID

data class ViewListenerPair(
  val id: UUID,
  val eventName: String,
  val callback: Any
)

@DoNotStrip
@OptIn(UnstableApi::class)
class HybridVideoViewViewManager(nitroId: Int): HybridVideoViewViewManagerSpec(), VideoViewEventsEmitter {
  private var videoView =
    VideoManager.getVideoViewWeakReferenceByNitroId(nitroId) ?: throw VideoViewError.ViewNotFound(nitroId)
  private val listeners = mutableListOf<ViewListenerPair>()

  init {
    videoView.get()?.eventsEmitter = this
  }

  override var player: HybridVideoPlayerSpec?
    get() {
      return Threading.runOnMainThreadSync { return@runOnMainThreadSync videoView.get()?.hybridPlayer }
    }
    set(value) {
      Threading.runOnMainThread {
        videoView.get()?.hybridPlayer = value as? HybridVideoPlayer
      }
    }

  override fun canEnterPictureInPicture(): Boolean {
    return PictureInPictureUtils.canEnterPictureInPicture()
  }

  override fun enterFullscreen() {
    Threading.runOnMainThread {
      videoView.get()?.enterFullscreen()
    }
  }

  override fun exitFullscreen() {
    Threading.runOnMainThread {
      videoView.get()?.exitFullscreen()
    }
  }

  override fun enterPictureInPicture() {
    // Checked here: JS gets the error only from its own thread, on the main one it ends the app.
    if (videoView.get()?.pictureInPictureEnabled == true && !canEnterPictureInPicture()) {
      throw VideoViewError.PictureInPictureNotSupported
    }

    Threading.runOnMainThread {
      videoView.get()?.enterPictureInPicture()
    }
  }

  override fun exitPictureInPicture() {
    Threading.runOnMainThread {
      videoView.get()?.requestExitPictureInPicture()
    }
  }

  override var autoEnterPictureInPicture: Boolean
    get() = videoView.get()?.autoEnterPictureInPicture == true
    set(value) {
      Threading.runOnMainThread {
        videoView.get()?.autoEnterPictureInPicture = value
      }
    }

  override var pictureInPicture: Boolean
    get() = videoView.get()?.pictureInPictureEnabled == true
    set(value) {
      videoView.get()?.pictureInPictureEnabled = value
    }

  override var controls: Boolean
    get() = videoView.get()?.useController == true
    set(value) {
      videoView.get()?.useController = value
    }

  override var resizeMode: VideoResizeMode
    get() = videoView.get()?.resizeMode ?: VideoResizeMode.NONE
    set(value) {
      videoView.get()?.resizeMode = value
    }

  override var keepScreenAwake: Boolean
    get() = videoView.get()?.keepScreenAwake == true
    set(value) {
      videoView.get()?.keepScreenAwake = value
    }

  override var surfaceType: SurfaceType
    get() = videoView.get()?.surfaceType ?: SurfaceType.SURFACE
    set(value) {
      videoView.get()?.surfaceType = value
    }

  override var controlsStyles: NativeControlsStyles
    get() = videoView.get()?.controlsStyles ?: ControlsStylesUtils.DEFAULT
    set(value) {
      videoView.get()?.controlsStyles = value
    }

  override var fullscreenOrientation: FullscreenOrientation
    get() = videoView.get()?.fullscreenOrientation ?: FullscreenOrientation.ALL
    set(value) {
      videoView.get()?.fullscreenOrientation = value
    }

  override var fullscreenAutorotate: Boolean
    get() = videoView.get()?.fullscreenAutorotate ?: true
    set(value) {
      videoView.get()?.fullscreenAutorotate = value
    }

  override var requiresLinearPlayback: Boolean
    get() = videoView.get()?.requiresLinearPlayback ?: false
    set(value) {
      videoView.get()?.requiresLinearPlayback = value
    }

  override var subtitleStyle: SubtitleStyle
    get() = videoView.get()?.subtitleStyle ?: SubtitleStyle(null, null, null, null, null, null, null)
    set(value) {
      videoView.get()?.subtitleStyle = value
    }

  // MARK: - Private helpers

  private fun <T> addListener(eventName: String, listener: T): VideoListenerSubscription {
    val id = UUID.randomUUID()
    listeners.add(ViewListenerPair(id, eventName, listener as Any))
    return VideoListenerSubscription { listeners.removeAll { it.id == id } }
  }

  @Suppress("UNCHECKED_CAST")
  private fun <T> emitEvent(eventName: String, invoke: (T) -> Unit) {
    listeners.filter { it.eventName == eventName }.forEach { pair ->
      try {
        invoke(pair.callback as T)
      } catch (e: Exception) {
        println("[ReactNativeVideo] Error calling $eventName listener: $e")
      }
    }
  }

  // MARK: - Listener registration methods

  override fun addOnPictureInPictureChangeListener(listener: (Boolean) -> Unit): VideoListenerSubscription {
    return addListener("onPictureInPictureChange", listener)
  }

  override fun addOnFullscreenChangeListener(listener: (Boolean) -> Unit): VideoListenerSubscription {
    return addListener("onFullscreenChange", listener)
  }

  override fun addWillEnterFullscreenListener(listener: () -> Unit): VideoListenerSubscription {
    return addListener("willEnterFullscreen", listener)
  }

  override fun addWillExitFullscreenListener(listener: () -> Unit): VideoListenerSubscription {
    return addListener("willExitFullscreen", listener)
  }

  override fun addWillEnterPictureInPictureListener(listener: () -> Unit): VideoListenerSubscription {
    return addListener("willEnterPictureInPicture", listener)
  }

  override fun addWillExitPictureInPictureListener(listener: () -> Unit): VideoListenerSubscription {
    return addListener("willExitPictureInPicture", listener)
  }

  override fun clearAllListeners() {
    listeners.clear()
  }

  // MARK: - Event emission methods (called by VideoView)

  override fun onPictureInPictureChange(isActive: Boolean) {
    emitEvent<(Boolean) -> Unit>("onPictureInPictureChange") { it(isActive) }
  }

  override fun onFullscreenChange(isActive: Boolean) {
    emitEvent<(Boolean) -> Unit>("onFullscreenChange") { it(isActive) }
  }

  override fun willEnterFullscreen() {
    emitEvent<() -> Unit>("willEnterFullscreen") { it() }
  }

  override fun willExitFullscreen() {
    emitEvent<() -> Unit>("willExitFullscreen") { it() }
  }

  override fun willEnterPictureInPicture() {
    emitEvent<() -> Unit>("willEnterPictureInPicture") { it() }
  }

  override fun willExitPictureInPicture() {
    emitEvent<() -> Unit>("willExitPictureInPicture") { it() }
  }

  override val memorySize: Long
    get() = 0
}

interface VideoViewEventsEmitter {
  fun onPictureInPictureChange(isActive: Boolean)
  fun onFullscreenChange(isActive: Boolean)
  fun willEnterFullscreen()
  fun willExitFullscreen()
  fun willEnterPictureInPicture()
  fun willExitPictureInPicture()
}
