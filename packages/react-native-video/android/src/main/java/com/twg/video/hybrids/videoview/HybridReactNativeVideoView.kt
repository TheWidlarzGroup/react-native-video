package com.margelo.nitro.video

import android.content.Context
import android.view.View
import androidx.annotation.Keep
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import com.facebook.proguard.annotations.DoNotStrip
import com.twg.video.core.VideoViewError
import com.twg.video.core.utils.PictureInPictureUtils
import com.twg.video.core.utils.Threading
import com.twg.video.view.VideoView

/**
 * `VideoView` as a Nitro Hybrid View. React sets the props on the main thread, in one batch per
 * update; the methods come through `hybridRef` on the JS thread, so they move to the main thread.
 */
@DoNotStrip
@Keep
@OptIn(UnstableApi::class)
class HybridReactNativeVideoView(context: Context) : HybridReactNativeVideoViewSpec() {
  private val videoView = VideoView(context)
  override val view: View = videoView

  // VideoView reports its events here; each one goes to the matching callback prop, if set.
  private val events = object : VideoViewEventsEmitter {
    override fun onPictureInPictureChange(isActive: Boolean) {
      this@HybridReactNativeVideoView.onPictureInPictureChange?.invoke(isActive)
    }

    override fun onFullscreenChange(isActive: Boolean) {
      this@HybridReactNativeVideoView.onFullscreenChange?.invoke(isActive)
    }

    override fun willEnterFullscreen() {
      this@HybridReactNativeVideoView.willEnterFullscreen?.invoke()
    }

    override fun willExitFullscreen() {
      this@HybridReactNativeVideoView.willExitFullscreen?.invoke()
    }

    override fun willEnterPictureInPicture() {
      this@HybridReactNativeVideoView.willEnterPictureInPicture?.invoke()
    }

    override fun willExitPictureInPicture() {
      this@HybridReactNativeVideoView.willExitPictureInPicture?.invoke()
    }
  }

  init {
    videoView.eventsEmitter = events
    // VideoManager keys views by this id (players to views, picture in picture).
    videoView.nitroId = VideoView.nextNitroId()
  }

  // MARK: - Props

  override var player: HybridVideoPlayerSpec?
    get() = videoView.hybridPlayer
    set(value) {
      videoView.hybridPlayer = value as? HybridVideoPlayer
    }

  override var controls: Boolean
    get() = videoView.useController
    set(value) {
      videoView.useController = value
    }

  override var pictureInPicture: Boolean
    get() = videoView.pictureInPictureEnabled
    set(value) {
      videoView.pictureInPictureEnabled = value
    }

  override var autoEnterPictureInPicture: Boolean
    get() = videoView.autoEnterPictureInPicture
    set(value) {
      videoView.autoEnterPictureInPicture = value
    }

  override var resizeMode: VideoResizeMode
    get() = videoView.resizeMode
    set(value) {
      videoView.resizeMode = value
    }

  override var keepScreenAwake: Boolean
    get() = videoView.keepScreenAwake
    set(value) {
      videoView.keepScreenAwake = value
    }

  override var surfaceType: SurfaceType
    get() = videoView.surfaceType
    set(value) {
      videoView.surfaceType = value
    }

  override var controlsStyles: NativeControlsStyles
    get() = videoView.controlsStyles
    set(value) {
      videoView.controlsStyles = value
    }

  override var fullscreenOrientation: FullscreenOrientation
    get() = videoView.fullscreenOrientation
    set(value) {
      videoView.fullscreenOrientation = value
    }

  override var fullscreenAutorotate: Boolean
    get() = videoView.fullscreenAutorotate
    set(value) {
      videoView.fullscreenAutorotate = value
    }

  override var subtitleStyle: SubtitleStyle
    get() = videoView.subtitleStyle
    set(value) {
      videoView.subtitleStyle = value
    }

  override var onPictureInPictureChange: ((isInPictureInPicture: Boolean) -> Unit)? = null
  override var onFullscreenChange: ((fullscreen: Boolean) -> Unit)? = null
  override var willEnterFullscreen: (() -> Unit)? = null
  override var willExitFullscreen: (() -> Unit)? = null
  override var willEnterPictureInPicture: (() -> Unit)? = null
  override var willExitPictureInPicture: (() -> Unit)? = null

  // MARK: - Methods (JS thread)

  override fun enterFullscreen() {
    Threading.runOnMainThread { videoView.enterFullscreen() }
  }

  override fun exitFullscreen() {
    Threading.runOnMainThread { videoView.exitFullscreen() }
  }

  override fun enterPictureInPicture() {
    // Checked here: JS gets the error only from its own thread, on the main one it ends the app.
    if (videoView.pictureInPictureEnabled && !canEnterPictureInPicture()) {
      throw VideoViewError.PictureInPictureNotSupported
    }

    Threading.runOnMainThread { videoView.enterPictureInPicture() }
  }

  override fun exitPictureInPicture() {
    Threading.runOnMainThread { videoView.requestExitPictureInPicture() }
  }

  override fun canEnterPictureInPicture(): Boolean {
    return PictureInPictureUtils.canEnterPictureInPicture()
  }

  override fun onDropView() {
    // React dropped the view: no event may reach JS callbacks that belong to it any more.
    onPictureInPictureChange = null
    onFullscreenChange = null
    willEnterFullscreen = null
    willExitFullscreen = null
    willEnterPictureInPicture = null
    willExitPictureInPicture = null
  }
}

interface VideoViewEventsEmitter {
  fun onPictureInPictureChange(isActive: Boolean)
  fun onFullscreenChange(isActive: Boolean)
  fun willEnterFullscreen()
  fun willExitFullscreen()
  fun willEnterPictureInPicture()
  fun willExitPictureInPicture()
}
