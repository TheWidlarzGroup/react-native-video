package com.twg.video.core.fragments

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.core.view.isVisible
import androidx.fragment.app.Fragment
import androidx.media3.common.util.UnstableApi
import com.twg.video.core.utils.ControlsStylesUtils
import com.twg.video.core.utils.FullscreenOrientationLock
import com.twg.video.core.utils.PictureInPictureUtils.createPictureInPictureParams
import com.twg.video.core.utils.SmallVideoPlayerOptimizer
import com.twg.video.view.VideoView
import java.util.UUID

@OptIn(UnstableApi::class)
class FullscreenVideoFragment() : Fragment() {
  // Null in a fragment that FragmentManager restored after the activity was recreated: the view
  // it belonged to is gone, and fullscreen ended with it. That fragment removes itself.
  private var boundVideoView: VideoView? = null
  private val videoView: VideoView
    get() = checkNotNull(boundVideoView) { "FullscreenVideoFragment has no VideoView" }

  val id: String = UUID.randomUUID().toString()

  // FragmentManager restores fragments with the no-argument constructor
  constructor(videoView: VideoView) : this() {
    boundVideoView = videoView
  }

  private var container: FrameLayout? = null
  private var originalPlayerParent: ViewGroup? = null
  private var originalPlayerLayoutParams: ViewGroup.LayoutParams? = null
  private var rootContentViews: List<View> = listOf()

  // The window's system bars before fullscreen, restored on exit (saved once, onResume hides again)
  private var barsBeforeFullscreen: SystemBarsState? = null

  private var orientationLock: FullscreenOrientationLock? = null

  // Back press callback to handle back navigation
  private val backPressCallback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      videoView.exitFullscreen()
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    if (boundVideoView == null) {
      // The activity keeps the orientation fullscreen asked for when it is recreated, and the lock
      // that would give it back is gone: give back the one saved below.
      if (savedInstanceState != null && savedInstanceState.containsKey(ORIENTATION_BEFORE_KEY)) {
        requireActivity().requestedOrientation = savedInstanceState.getInt(ORIENTATION_BEFORE_KEY)
      }
      Handler(Looper.getMainLooper()).post {
        if (isAdded) {
          parentFragmentManager.beginTransaction()
            .remove(this)
            .commitAllowingStateLoss()
        }
      }
    }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    orientationLock?.orientationBefore?.let { outState.putInt(ORIENTATION_BEFORE_KEY, it) }
  }

  override fun onCreateView(
    inflater: LayoutInflater,
    container: ViewGroup?,
    savedInstanceState: Bundle?
  ): View? {
    if (boundVideoView == null) return null

    // Create a fullscreen container
    this.container = FrameLayout(requireContext()).apply {
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      setBackgroundColor(android.graphics.Color.BLACK)
      keepScreenOn = true
    }
    return this.container
  }

  override fun onResume() {
    super.onResume()
    if (boundVideoView == null) return

    // System UI is re-enabled when user have exited app and go back
    // We need to hide it again
    hideSystemUI()
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)

    // Register back press callback
    requireActivity().onBackPressedDispatcher.addCallback(viewLifecycleOwner, backPressCallback)

    enterFullscreenMode()
    setupPlayerView()
    hideSystemUI()

    // Update PiP params if supported
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        val params = createPictureInPictureParams(videoView)
        requireActivity().setPictureInPictureParams(params)
      } catch (_: Exception) {}
    }
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode)
    if (boundVideoView == null) return

    if (isInPictureInPictureMode) {
      videoView.playerView.useController = false
      videoView.playerView.controllerAutoShow = false
    } else {
      // The view may have left fullscreen already
      videoView.playerView.useController = videoView.useController || videoView.isInFullscreen
      videoView.playerView.controllerAutoShow = true
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (boundVideoView == null) return

    val isInPictureInPictureMode = requireActivity().isInPictureInPictureMode

    if (isInPictureInPictureMode) {
      videoView.playerView.useController = false
      videoView.playerView.controllerAutoShow = false
    } else {
      // The view may have left fullscreen already
      videoView.playerView.useController = videoView.useController || videoView.isInFullscreen
      videoView.playerView.controllerAutoShow = true
    }
  }

  private fun enterFullscreenMode() {
    // Store original parent and layout params
    originalPlayerParent = videoView.playerView.parent as? ViewGroup
    originalPlayerLayoutParams = videoView.playerView.layoutParams

    // Remove player from original parent
    originalPlayerParent?.removeView(videoView.playerView)

    // Hide all root content views
    val currentActivity = requireActivity()

    orientationLock = FullscreenOrientationLock(currentActivity).also {
      it.apply(videoView.fullscreenOrientation, videoView.fullscreenAutorotate)
    }
    val rootContent = currentActivity.window.decorView.findViewById<ViewGroup>(android.R.id.content)
    rootContentViews = (0 until rootContent.childCount)
      .map { rootContent.getChildAt(it) }
      .filter { it.isVisible }

    rootContentViews.forEach { view ->
      view.visibility = View.GONE
    }

    // Add our fullscreen container to root
    rootContent.addView(container,
      ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    )
  }

  private fun setupPlayerView() {
    // Add PlayerView to our container
    container?.addView(videoView.playerView,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT
      )
    )

    videoView.playerView.setBackgroundColor(android.graphics.Color.BLACK)
    videoView.playerView.setShutterBackgroundColor(android.graphics.Color.BLACK)

    // We need show controls in fullscreen
    videoView.playerView.useController = true

    setupFullscreenButton()
    videoView.playerView.setShowSubtitleButton(true)
    ControlsStylesUtils.apply(videoView.playerView, videoView.controlsStyles)
    
    // Apply optimizations based on video player size in fullscreen mode
    SmallVideoPlayerOptimizer.applyOptimizations(videoView.playerView, requireContext(), isFullscreen = true)
  }

  @SuppressLint("PrivateResource")
  private fun setupFullscreenButton() {
    videoView.playerView.setFullscreenButtonClickListener { _ ->
      videoView.exitFullscreen()
    }

    // Change icon to exit fullscreen
    val button = videoView.playerView.findViewById<ImageButton>(androidx.media3.ui.R.id.exo_fullscreen)
    button?.setImageResource(androidx.media3.ui.R.drawable.exo_icon_fullscreen_exit)
  }

  @Suppress("DEPRECATION")
  private fun hideSystemUI() {
    val currentActivity = requireActivity()
    container?.let { container ->
      if (barsBeforeFullscreen == null) {
        barsBeforeFullscreen = currentSystemBars(currentActivity.window)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        container.fitsSystemWindows = false
        val barsToHide = ControlsStylesUtils.fullscreenHiddenBars(videoView.controlsStyles)
        if (barsToHide != 0) {
          container.windowInsetsController?.let { controller ->
            controller.hide(barsToHide)
            controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          }
        }
      } else {
        // Keep the app's own flags (e.g. light status bar)
        val decorView = currentActivity.window.decorView
        decorView.systemUiVisibility =
          decorView.systemUiVisibility or ControlsStylesUtils.fullscreenLegacyFlags(videoView.controlsStyles)
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun restoreSystemUI() {
    val before = barsBeforeFullscreen ?: return
    barsBeforeFullscreen = null
    val window = requireActivity().window
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.insetsController?.let { controller ->
        // Bars the app had hidden stay hidden
        controller.show(WindowInsets.Type.systemBars() and before.hiddenBars.inv())
        before.behavior?.let { controller.systemBarsBehavior = it }
      }
    } else {
      val decorView = window.decorView
      decorView.systemUiVisibility =
        (decorView.systemUiVisibility and LEGACY_FULLSCREEN_FLAGS.inv()) or before.legacyFlags
      // Without it the app stays laid out as in fullscreen (black strip at the bottom on Android 10)
      decorView.requestApplyInsets()
    }
  }

  @Suppress("DEPRECATION")
  private fun currentSystemBars(window: Window): SystemBarsState =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val insets = window.decorView.rootWindowInsets
      SystemBarsState(
        hiddenBars = listOf(WindowInsets.Type.statusBars(), WindowInsets.Type.navigationBars())
          .filter { insets?.isVisible(it) == false }
          .fold(0, Int::or),
        behavior = window.insetsController?.systemBarsBehavior,
      )
    } else {
      SystemBarsState(legacyFlags = window.decorView.systemUiVisibility and LEGACY_FULLSCREEN_FLAGS)
    }

  fun exitFullscreen() {
    // Remove back press callback since we're exiting
    backPressCallback.remove()

    orientationLock?.release()
    orientationLock = null

    restoreSystemUI()

    // Keep controls disabled if in PiP mode - media session creates its own controls for PiP
    val isInPictureInPictureMode = requireActivity().isInPictureInPictureMode
    if (isInPictureInPictureMode) {
      videoView.playerView.useController = false
    } else if (videoView.useController == false) {
      videoView.playerView.useController = false
    }

    // Ensure PlayerView keeps black background when returning to normal mode
    videoView.playerView.setBackgroundColor(android.graphics.Color.BLACK)
    videoView.playerView.setShutterBackgroundColor(android.graphics.Color.BLACK)

  // Remove PlayerView from our container
  container?.removeView(videoView.playerView)

    // Remove our container from root
    val currentActivity = requireActivity()
    val rootContent = currentActivity.window.decorView.findViewById<ViewGroup>(android.R.id.content)
    rootContent.removeView(container)

    // Restore root content views
    rootContentViews.forEach { it.visibility = View.VISIBLE }
    rootContentViews = listOf()

    // Safely restore PlayerView to original parent
    // First, ensure PlayerView is removed from any current parent
    val currentParent = videoView.playerView.parent as? ViewGroup
    currentParent?.removeView(videoView.playerView)

    // Now add it back to the original parent if it's not already the parent
    if (videoView.playerView.parent != originalPlayerParent) {
      originalPlayerParent?.addView(videoView.playerView, originalPlayerLayoutParams)
    }

    // Remove this fragment
    parentFragmentManager.beginTransaction()
      .remove(this)
      .commitAllowingStateLoss()

    // Notify VideoView that we've exited fullscreen
    videoView.isInFullscreen = false
  }



  override fun onDestroy() {
    super.onDestroy()

    // Ensure we clean up properly if fragment is destroyed
    if (boundVideoView?.isInFullscreen == true) {
      exitFullscreen()
    }
  }

  private class SystemBarsState(
    // Android 11+
    val hiddenBars: Int = 0,
    val behavior: Int? = null,
    // Before Android 11: values of LEGACY_FULLSCREEN_FLAGS
    val legacyFlags: Int = 0,
  )

  private companion object {
    const val ORIENTATION_BEFORE_KEY = "rnv_fullscreen_orientation_before"

    // Set by fullscreen before Android 11
    @Suppress("DEPRECATION")
    const val LEGACY_FULLSCREEN_FLAGS =
      View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
        View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
        View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
        View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
        View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
        View.SYSTEM_UI_FLAG_FULLSCREEN
  }
}
