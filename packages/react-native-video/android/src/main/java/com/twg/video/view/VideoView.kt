package com.twg.video.view

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.util.AttributeSet
import android.util.DisplayMetrics
import android.util.Log
import android.view.LayoutInflater
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import androidx.annotation.RequiresApi
import androidx.core.view.isVisible
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import com.facebook.react.bridge.ReactApplicationContext
import com.margelo.nitro.NitroModules
import com.margelo.nitro.video.FullscreenOrientation
import com.margelo.nitro.video.HybridVideoPlayer
import com.margelo.nitro.video.NativeControlsStyles
import com.margelo.nitro.video.SubtitleStyle
import com.margelo.nitro.video.VideoResizeMode
import com.margelo.nitro.video.SurfaceType
import com.margelo.nitro.video.VideoViewEventsEmitter
import com.twg.video.core.LibraryError
import com.twg.video.core.VideoManager
import com.twg.video.core.fragments.FullscreenVideoFragment
import com.twg.video.core.fragments.PictureInPictureHelperFragment
import com.twg.video.core.utils.PictureInPictureUtils.canEnterPictureInPicture
import com.twg.video.core.utils.PictureInPictureUtils.createPictureInPictureParams
import com.twg.video.core.utils.PictureInPictureUtils.safeEnterPictureInPictureMode
import com.twg.video.core.utils.Threading.runOnMainThread
import com.twg.video.core.extensions.toAspectRatioFrameLayout
import com.twg.video.core.utils.ControlsStylesUtils
import com.twg.video.core.utils.SmallVideoPlayerOptimizer
import com.twg.video.core.utils.SubtitleStyleUtils
import com.twg.video.R.layout.player_view_surface
import com.twg.video.R.layout.player_view_texture
import java.lang.ref.WeakReference

@UnstableApi
class VideoView @JvmOverloads constructor(
  context: Context,
  attrs: AttributeSet? = null,
  defStyleAttr: Int = 0
) : FrameLayout(context, attrs, defStyleAttr) {
  // Weak: ExoPlayer holds the PlayerView it draws on, also after this view is unmounted, so a strong
  // reference would keep a player that JS dropped alive. While the view is mounted, its `player` prop
  // holds the player.
  private var hybridPlayerReference: WeakReference<HybridVideoPlayer>? = null

  var hybridPlayer: HybridVideoPlayer?
    get() = hybridPlayerReference?.get()
    set(value) {
      // The view leaves the previous player, also when it takes another one: a player must not be
      // handed back to a view that shows another player, nor clear it when it is released.
      val previous = hybridPlayer
      if (previous != null && previous !== value) {
        VideoManager.removeViewFromPlayer(this, previous)
        reportControlsGone(previous)
      }

      hybridPlayerReference = value?.let { WeakReference(it) }

      value?.movePlayerToVideoView(this)
    }

  var nitroId: Int = -1
    set(value) {
      if (field == -1) {
        post {
          onNitroIdChange?.let { it(value) }
          VideoManager.registerView(this)
        }
      }

      VideoManager.updateVideoViewNitroId(oldNitroId = field, newNitroId = value, view = this)
      field = value
    }

  var autoEnterPictureInPicture: Boolean = false
    set(value) {
      field = value
      // The activity has one set of PiP params, driven by the last played video: this view must
      // not overwrite them for another view that is playing.
      VideoManager.refreshPictureInPictureParams()
    }

  var useController: Boolean = false
    set(value) {
      field = value
      runOnMainThread {
        // Fullscreen always has controls: without them there is no exit button.
        playerView.useController = (value || isInFullscreen) && !isInPictureInPicture
      }
    }

  var controlsStyles: NativeControlsStyles = ControlsStylesUtils.DEFAULT
    set(value) {
      if (field == value) return
      field = value
      runOnMainThread {
        applyControlsStyles()
      }
    }

  var pictureInPictureEnabled: Boolean = false

  var surfaceType: SurfaceType = SurfaceType.SURFACE
    set(value) {
      if (field == value) return
      field = value

      runOnMainThread {
        recreatePlayerView()
      }
    }

  // Set when surfaceType changed while the PlayerView was in fullscreen or picture in picture.
  private var playerViewOutdated = false

  private fun recreatePlayerView() {
    // In fullscreen and picture in picture the PlayerView is not a child of this view, and the new
    // one would stay hidden here while the old one, without its player, showed black. The new
    // surface type applies when the PlayerView is back.
    // Not a change to SECURESURFACE: the shown PlayerView is not secure, and waiting would leave the
    // video open to screenshots and recording until then. setSecure() on it is no way out either: it
    // has to be set before the window is attached. Made at once, the shown view has no player, so
    // nothing can be captured from it.
    if ((isInFullscreen || isInPictureInPicture) && surfaceType != SurfaceType.SECURESURFACE) {
      playerViewOutdated = true
      return
    }
    playerViewOutdated = false

    // Another view may show the player now, and keeps it.
    val playerHere = hybridPlayer?.takeIf { it.player === playerView.player }
    removeView(playerView)
    playerView.setControllerVisibilityListener(null as PlayerView.ControllerVisibilityListener?)
    playerView.player = null
    controlsVisible = false
    playerView = createPlayerView()
    addView(playerView)
    // The player has to know its new PlayerView: initialize() gives it the player it builds.
    playerHere?.movePlayerToVideoView(this)
    setupFullscreenButton()
    applyControlsStyles()
  }

  private fun recreatePlayerViewIfOutdated() {
    if (playerViewOutdated) {
      recreatePlayerView()
    }
  }

  // Read when fullscreen opens; a change made while fullscreen is open applies the next time.
  var fullscreenOrientation: FullscreenOrientation = FullscreenOrientation.ALL
  var fullscreenAutorotate: Boolean = true

  var resizeMode: VideoResizeMode = VideoResizeMode.NONE
    set(value) {
      field = value
      runOnMainThread {
        applyResizeMode()
      }
    }

  var subtitleStyle: SubtitleStyle = SubtitleStyle(null, null, null, null, null, null, null)
    set(value) {
      field = value
      runOnMainThread {
        applySubtitleStyle()
      }
    }

  var keepScreenAwake: Boolean = false
    set(value) {
      field = value
      runOnMainThread {
        playerView.keepScreenOn = value
      }
    }

  var eventsEmitter: VideoViewEventsEmitter? = null

  // The native controls of the current PlayerView, inline and in fullscreen.
  private var controlsVisible = false

  var onNitroIdChange: ((Int?) -> Unit)? = null
  var playerView = createPlayerView()
  var isInFullscreen: Boolean = false
    set(value) {
      if (value != field) {
        eventsEmitter?.onFullscreenChange(value)
      }
      field = value
      // Set once the PlayerView is back in this view (FullscreenVideoFragment.exitFullscreen)
      if (!value) {
        recreatePlayerViewIfOutdated()
      }
    }
  var isInPictureInPicture: Boolean = false
    set(value) {
      field = value
      
      if (value) {
        playerView.useController = false
        playerView.controllerAutoShow = false
        playerView.controllerHideOnTouch = true
      } else {
        playerView.useController = useController
        playerView.controllerAutoShow = true
        playerView.controllerHideOnTouch = true
      }
      
      eventsEmitter?.onPictureInPictureChange(value)

      // Set once the PlayerView is back in this view (restoreRootContentViews)
      if (!value) {
        recreatePlayerViewIfOutdated()
      }
    }
  private var rootContentViews: List<View> = listOf()
  private var pictureInPictureHelperTag: String? = null
  private var fullscreenFragmentTag: String? = null
  private var movedToRootForPiP: Boolean = false

  val applicationContent: ReactApplicationContext
    get() {
      return NitroModules.applicationContext ?: throw LibraryError.ApplicationContextNotFound
    }

  init {
    addView(playerView)
    setupFullscreenButton()
    applyResizeMode()
  }

  /** Only the view that draws the player reports: an event of a view that lost it says nothing. */
  internal fun reportControlsVisible() {
    val hybridPlayer = hybridPlayer ?: return
    if (playerView.player !== hybridPlayer.player) return
    hybridPlayer.emitControlsVisibleIfChanged(controlsVisible)
  }

  /** The view goes away or takes another player. A view that took [player] over has reported already. */
  private fun reportControlsGone(player: HybridVideoPlayer) {
    runOnMainThread {
      if (playerView.player === player.player) player.emitControlsVisibleIfChanged(false)
    }
  }

  private fun applyResizeMode() {
    playerView.resizeMode = resizeMode.toAspectRatioFrameLayout()
  }

  private fun applySubtitleStyle() {
    playerView.subtitleView?.let { SubtitleStyleUtils.apply(it, subtitleStyle) }
  }

  @SuppressLint("InflateParams")
  private fun createPlayerView(): PlayerView {
    return when (surfaceType) {
      SurfaceType.SURFACE,
      SurfaceType.SECURESURFACE -> LayoutInflater.from(context).inflate(player_view_surface, null) as PlayerView
      SurfaceType.TEXTURE -> LayoutInflater.from(context).inflate(player_view_texture, null) as PlayerView
    }.apply {
      // A secure surface is left out of screenshots, screen recordings and non-secure displays.
      (videoSurfaceView as? SurfaceView)?.setSecure(surfaceType == SurfaceType.SECURESURFACE)

      layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
      setShutterBackgroundColor(Color.TRANSPARENT)
      setShowSubtitleButton(true)
      // A view made for another surface type keeps what the one before it was told. In fullscreen
      // (a surface type change applied there, e.g. secureSurface) it keeps the controls too, as the
      // controls setter does: without them fullscreen has no exit button.
      useController = (this@VideoView.useController || isInFullscreen) && !isInPictureInPicture
      keepScreenOn = this@VideoView.keepScreenAwake

      resizeMode = this@VideoView.resizeMode.toAspectRatioFrameLayout()
      subtitleView?.let { SubtitleStyleUtils.apply(it, subtitleStyle) }

      // Apply optimizations based on video player size if needed
      configureForSmallPlayer()

      setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { visibility ->
        controlsVisible = visibility == View.VISIBLE
        reportControlsVisible()
      })
    }
  }

  private val layoutRunnable = Runnable {
    measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
    layout(left, top, right, bottom)
  }

  override fun requestLayout() {
    super.requestLayout()

    // https://github.com/facebook/react-native/blob/d19afc73f5048f81656d0b4424232ce6d69a6368/ReactAndroid/src/main/java/com/facebook/react/views/toolbar/ReactToolbar.java#L166
    // This fix issue where exoplayer views where wrong sizes
    // Without it, controls, PictureInPicture, content fills, etc. don't work
    //
    // The pass goes to the front of the main queue and replaces a pending one. PlayerView asks
    // for it when the video size arrives, and a plain post() ran it behind the messages already
    // queued (first frame rendered, state changes), so the first frames were drawn with the old
    // bounds: stretched over the whole view before snapping to the video's aspect ratio (#4925).
    removeCallbacks(layoutRunnable)
    val mainHandler = handler
    if (mainHandler != null) {
      mainHandler.postAtFrontOfQueue(layoutRunnable)
    } else {
      // Not attached yet: View.post keeps the runnable until the view gets a handler.
      post(layoutRunnable)
    }
  }

  @SuppressLint("PrivateResource")
  private fun setupFullscreenButton() {
    // Setting the listener makes PlayerView show the button
    playerView.setFullscreenButtonClickListener { _ ->
      enterFullscreen()
    }

    playerView.findViewById<ImageButton>(androidx.media3.ui.R.id.exo_fullscreen)?.apply {
      setImageResource(androidx.media3.ui.R.drawable.exo_ic_fullscreen_enter)
      if (controlsStyles.hideFullscreen) visibility = View.GONE
    }
    // The same button in the compact layout that small players use
    if (controlsStyles.hideFullscreen) {
      playerView.findViewById<View>(androidx.media3.ui.R.id.exo_minimal_fullscreen)?.visibility = View.GONE
    }
  }

  /**
   * Applies [controlsStyles] to the current PlayerView. Call it again whenever the PlayerView
   * is recreated or leaves fullscreen.
   */
  fun applyControlsStyles() {
    ControlsStylesUtils.apply(playerView, controlsStyles)
    // In fullscreen the button leaves fullscreen and stays visible; the fragment owns it there.
    if (!isInFullscreen) {
      setupFullscreenButton()
    }
  }

  fun enterFullscreen() {
    if (isInFullscreen) {
      return
    }

    val currentActivity = applicationContent.currentActivity
    if (currentActivity !is FragmentActivity) {
      Log.e("ReactNativeVideo", "Current activity is not a FragmentActivity, cannot enter fullscreen")
      return
    }

    try {
      eventsEmitter?.willEnterFullscreen()

      // With two views of one player the last one mounted shows it, and this view's PlayerView may
      // be empty: fullscreen would be black with sound. Take the player first, as PiP does. It stays
      // here after the exit.
      hybridPlayer?.let { player ->
        if (playerView.player !== player.player) {
          player.movePlayerToVideoView(this)
        }
      }

      val fragment = FullscreenVideoFragment(this)
      fullscreenFragmentTag = fragment.id

      currentActivity.supportFragmentManager.beginTransaction()
        .add(fragment, fragment.id)
        .commitAllowingStateLoss()

      isInFullscreen = true
    } catch (err: Exception) {
      val debugMessage = "Failed to start fullscreen fragment for nitroId: $nitroId"
      Log.e("ReactNativeVideo", debugMessage, err)
    }
  }

  @SuppressLint("PrivateResource")
  fun exitFullscreen() {
    if (!isInFullscreen) {
      return
    }

    eventsEmitter?.willExitFullscreen()

    val currentActivity = applicationContent.currentActivity
    fullscreenFragmentTag?.let { tag ->
      (currentActivity as? FragmentActivity)?.let { activity ->
        findFullscreenFragment(activity, tag)?.let { fragment ->
          // The fragment will handle its own removal in exitFullscreen()
          if (fragment is FullscreenVideoFragment) {
            runOnMainThread {
              fragment.exitFullscreen()
            }
          }
        }
      }
      fullscreenFragmentTag = null
    }

    // Change fullscreen button icon back to enter fullscreen and update callback
    setupFullscreenButton()

    isInFullscreen = false
  }

  private fun setupPipHelper() {
    if (!canEnterPictureInPicture()) {
      return
    }

    val currentActivity = applicationContent.currentActivity
    (currentActivity as? FragmentActivity)?.let {
      val fragment = PictureInPictureHelperFragment(this)
      pictureInPictureHelperTag = fragment.id
      it.supportFragmentManager.beginTransaction()
        .add(fragment, fragment.id)
        .commitAllowingStateLoss()
    }
  }

  private fun removePipHelper() {
    val currentActivity = applicationContent.currentActivity
    pictureInPictureHelperTag?.let { tag ->
      (currentActivity as? FragmentActivity)?.let { activity ->
        activity.supportFragmentManager.findFragmentByTag(tag)?.let { fragment ->
          activity.supportFragmentManager.beginTransaction()
            .remove(fragment)
            .commitAllowingStateLoss()
        }
      }
      pictureInPictureHelperTag = null
    }
  }

  // enterFullscreen() commits the fragment asynchronously, and findFragmentByTag() does not see an
  // add that is still pending. An exit right after the enter (an effect that enters on mount and
  // exits in its cleanup, a quick double tap) missed it: the fragment showed afterwards over the app,
  // with the view already out of fullscreen, so neither Back nor the button could close it.
  private fun findFullscreenFragment(activity: FragmentActivity, tag: String): Fragment? {
    val manager = activity.supportFragmentManager
    try {
      manager.executePendingTransactions()
    } catch (err: IllegalStateException) {
      // Called from a fragment callback while the manager runs its own transactions.
      Log.w("ReactNativeVideo", "Could not run pending fragment transactions for nitroId: $nitroId", err)
    }
    return manager.findFragmentByTag(tag)
  }

  private fun removeFullscreenFragment() {
    val currentActivity = applicationContent.currentActivity
    fullscreenFragmentTag?.let { tag ->
      (currentActivity as? FragmentActivity)?.let { activity ->
        findFullscreenFragment(activity, tag)?.let { fragment ->
          activity.supportFragmentManager.beginTransaction()
            .remove(fragment)
            .commitAllowingStateLoss()
        }
      }
      fullscreenFragmentTag = null
    }
  }

  fun hideRootContentViews() {
    // Safety check: Only proceed if this is the designated PiP video
    if (VideoManager.getCurrentPictureInPictureVideo() != this) {
      Log.w("ReactNativeVideo", "hideRootContentViews called on non-PiP video nitroId: $nitroId - ignoring")
      return
    }
    
    Log.d("ReactNativeVideo", "Hiding root content views for PiP video nitroId: $nitroId")
    
    // In PiP mode, disable controls immediately - media session creates its own controls for PiP
    playerView.useController = false
    
    playerView.setBackgroundColor(Color.BLACK)
    playerView.setShutterBackgroundColor(Color.BLACK)

    val currentActivity = applicationContent.currentActivity ?: return
    val rootContent = currentActivity.window.decorView.findViewById<ViewGroup>(android.R.id.content)
    
    val fullscreenContainer = fullscreenFragmentTag?.let { tag ->
      (currentActivity as? FragmentActivity)?.supportFragmentManager?.findFragmentByTag(tag)
        ?.view
    }
    
    rootContentViews = (0 until rootContent.childCount)
      .map { rootContent.getChildAt(it) }
      .filter { 
        it.isVisible && 
        it != playerView && 
        it != fullscreenContainer
      }

    // If we're already in fullscreen, the PlayerView is inside the fullscreen container
    // and root content is already hidden. Avoid moving the PlayerView again.
    if (isInFullscreen) {
      Log.d("ReactNativeVideo", "PiP entered while in fullscreen - skipping reparent to root for nitroId: $nitroId")
      // Still hide the views we captured, but don't move the player view
      rootContentViews.forEach { view -> view.visibility = GONE }
      movedToRootForPiP = false
      return
    }

    (playerView.parent as? ViewGroup)?.removeView(playerView)

    rootContentViews.forEach { view -> view.visibility = GONE }

    rootContent.addView(
      playerView,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    )
    movedToRootForPiP = true
    
    Log.d("ReactNativeVideo", "Successfully moved player view to root content for PiP nitroId: $nitroId")
  }

  fun restoreRootContentViews() {
    Log.d("ReactNativeVideo", "Restoring root content views for video nitroId: $nitroId")
    
    // Reset PlayerView settings
    playerView.useController = useController

    playerView.setBackgroundColor(Color.BLACK)
    playerView.setShutterBackgroundColor(Color.BLACK)

    if (movedToRootForPiP) {
      (playerView.parent as? ViewGroup)?.removeView(playerView)

      val currentActivity = applicationContent.currentActivity ?: return
      val rootContent = currentActivity.window.decorView.findViewById<ViewGroup>(android.R.id.content)

      rootContent.removeView(playerView)

      // Restore root content views
      rootContentViews.forEach { it.visibility = View.VISIBLE }
      rootContentViews = listOf()
      movedToRootForPiP = false
    } else {
      // Even if we didn't move the player view to root, we might need to restore hidden views
      // This can happen when entering PiP from fullscreen - the fullscreen fragment might have
      // hidden views but we didn't track them in movedToRootForPiP
      val currentActivity = applicationContent.currentActivity
      if (currentActivity != null && rootContentViews.isNotEmpty()) {
        Log.d("ReactNativeVideo", "Restoring root content views that were hidden (not moved to root) for nitroId: $nitroId")
        rootContentViews.forEach { it.visibility = View.VISIBLE }
        rootContentViews = listOf()
      }
    }

    // Add PlayerView back to this VideoView only if not already attached
    if (playerView.parent != this) {
      addView(playerView)
    }
    
    Log.d("ReactNativeVideo", "Successfully restored root content views for video nitroId: $nitroId")
  }

  fun enterPictureInPicture() {
    if (isInPictureInPicture || isInFullscreen || !pictureInPictureEnabled) {
      return
    }

    // The caller reports this to JS, unless the activity went away since it checked.
    if (!canEnterPictureInPicture()) {
      return
    }

    // Use centralized PiP manager to handle multiple videos
    VideoManager.requestPictureInPicture(this)
  }

  internal fun internalEnterPictureInPicture(): Boolean {
    if (isInPictureInPicture || isInFullscreen || !pictureInPictureEnabled) {
      return false
    }

    if (!canEnterPictureInPicture()) {
      return false
    }

    val currentActivity = applicationContent.currentActivity ?: return false

    return try {
      eventsEmitter?.willEnterPictureInPicture()

      // Disable controls before entering PiP - media session creates its own controls for PiP
      runOnMainThread {
        playerView.useController = false
        playerView.controllerAutoShow = false
      }

      val success = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val params = createPictureInPictureParams(this)
        safeEnterPictureInPictureMode(params)
      } else {
        try {
          @Suppress("Deprecation")
          currentActivity.enterPictureInPictureMode()
          true
        } catch (e: Exception) {
          Log.e("ReactNativeVideo", "Failed to enter PiP mode (legacy)", e)
          false
        }
      }

      if (success) {
        Log.d("ReactNativeVideo", "Successfully requested PiP mode for nitroId: $nitroId")
        // Note: isInPictureInPicture will be set to true by the system callback in PictureInPictureHelperFragment
      } else {
        Log.w("ReactNativeVideo", "Failed to enter PiP mode for nitroId: $nitroId")
      }
      
      success
    } catch (e: Exception) {
      Log.e("ReactNativeVideo", "Exception in internalEnterPictureInPicture for nitroId: $nitroId", e)
      false
    }
  }

  /**
   * Leaves picture-in-picture on request from JS. Android has no call that leaves it, so while the
   * activity is in PiP this brings it back to the front: the system then leaves PiP and
   * [PictureInPictureHelperFragment] restores the views through [exitPictureInPicture].
   */
  fun requestExitPictureInPicture() {
    if (!isInPictureInPicture) return

    val currentActivity = applicationContent.currentActivity
    if (currentActivity?.isInPictureInPictureMode == true) {
      currentActivity.startActivity(
        Intent(currentActivity, currentActivity.javaClass)
          .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      )
    } else {
      exitPictureInPicture()
    }
  }

  fun exitPictureInPicture() {
    if (!isInPictureInPicture) return

    VideoManager.notifyPictureInPictureExited(this)

    eventsEmitter?.willExitPictureInPicture()

    // Restore controls when exiting PiP - they were disabled because media session handles PiP controls
    playerView.useController = useController
    playerView.controllerAutoShow = true

    if (movedToRootForPiP) {
      restoreRootContentViews()
    } else {
      Log.d("ReactNativeVideo", "Exiting PiP while in fullscreen - no reparent needed for nitroId: $nitroId")
    }

    isInPictureInPicture = false
  }

  internal fun forceExitPictureInPicture() {
    if (!isInPictureInPicture) {
      Log.d("ReactNativeVideo", "Force exit PiP skipped for nitroId: $nitroId (not in PiP)")
      return
    }

    Log.d("ReactNativeVideo", "Force exiting PiP for nitroId: $nitroId")

    try {
      val currentActivity = applicationContent.currentActivity
      if (currentActivity?.isInPictureInPictureMode == true) {
        Log.d("ReactNativeVideo", "Activity is in PiP mode, preparing for transition")
      }
      
      eventsEmitter?.willExitPictureInPicture()
      
      // Restore controls when exiting PiP - they were disabled because media session handles PiP controls
      playerView.useController = useController
      playerView.controllerAutoShow = true
      
      if (movedToRootForPiP) {
        restoreRootContentViews()
      } else {
        Log.d("ReactNativeVideo", "Force exit PiP while in fullscreen - no reparent needed for nitroId: $nitroId")
      }
      isInPictureInPicture = false
      
      VideoManager.notifyPictureInPictureExited(this)
      
      Log.d("ReactNativeVideo", "Successfully force exited PiP for nitroId: $nitroId")
      
    } catch (e: Exception) {
      Log.e("ReactNativeVideo", "Failed to force exit PiP mode for nitroId: $nitroId", e)
    }
  }

  // The view goes away (unmounted, a screen change) while it shows in picture in picture. Its
  // PlayerView sits in the activity's root with the app hidden, and the PiP helper goes with the
  // view, so nothing would show the app again: expanding the window gave a black screen without the
  // app. Show the app now and leave the PlayerView out; this view is not there to take it back.
  private fun restoreAppOnDetachInPictureInPicture() {
    Log.d("ReactNativeVideo", "View detached in PiP, showing the app again for nitroId: $nitroId")
    if (movedToRootForPiP) {
      (playerView.parent as? ViewGroup)?.removeView(playerView)
      movedToRootForPiP = false
    }
    rootContentViews.forEach { it.visibility = View.VISIBLE }
    rootContentViews = listOf()
    playerView.useController = useController
    isInPictureInPicture = false
    // Before VideoManager.unregisterView() forgets this view as the PiP one: resumes the players
    // paused for PiP.
    VideoManager.notifyPictureInPictureExited(this)
  }

  // Set while the view is off the window. A view can come back (a covered screen, a clipped
  // list row), and VideoManager must know it again then.
  private var unregisteredOnDetach = false

  // -------- View Lifecycle Methods --------
  override fun onDetachedFromWindow() {
    // Before removePipHelper(): the helper's PiP callback is what would show the app again.
    if (isInPictureInPicture) {
      restoreAppOnDetachInPictureInPicture()
    }
    removePipHelper()
    // Fullscreen ends with its fragment (FullscreenVideoFragment.onDestroy), which reports
    // onFullscreenChange(false) but not what comes before it. Not exitFullscreen() here: it would put
    // the PlayerView back into this view while the view is being detached.
    if (isInFullscreen) {
      eventsEmitter?.willExitFullscreen()
    }
    removeFullscreenFragment()
    VideoManager.unregisterView(this)
    hybridPlayer?.let { reportControlsGone(it) }
    unregisteredOnDetach = true

    // Disables auto-enter if this view drove it, and keeps it for another view that is playing.
    VideoManager.refreshPictureInPictureParams()

    super.onDetachedFromWindow()
  }

  override fun onAttachedToWindow() {
    // The first time, setting nitroId registers the view.
    if (unregisteredOnDetach) {
      unregisteredOnDetach = false
      VideoManager.registerView(this)
    }
    hybridPlayer?.movePlayerToVideoView(this)
    setupPipHelper()
    super.onAttachedToWindow()
  }

  private fun PlayerView.configureForSmallPlayer() {
    SmallVideoPlayerOptimizer.applyOptimizations(this, context, isFullscreen = false)

    // Re-apply when this view's own bounds change. Scoped to the PlayerView rather than the
    // window-wide ViewTreeObserver: a global layout listener registered before attach is merged
    // into the window's observer and never removed on detach, which retains every PlayerView for
    // the lifetime of the Activity. A layout-change listener lives on the view itself.
    addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
      val sizeChanged =
        (right - left) != (oldRight - oldLeft) || (bottom - top) != (oldBottom - oldTop)
      if (sizeChanged) {
        SmallVideoPlayerOptimizer.applyOptimizations(this, context, isFullscreen = false)
      }
    }
  }
}
