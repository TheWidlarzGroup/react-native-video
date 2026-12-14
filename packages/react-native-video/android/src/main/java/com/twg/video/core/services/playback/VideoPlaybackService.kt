package com.twg.video.core.services.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.margelo.nitro.video.HybridVideoPlayer

class VideoPlaybackServiceBinder(val service: VideoPlaybackService) : Binder()

@OptIn(UnstableApi::class)
class VideoPlaybackService : MediaSessionService() {
  // Service callbacks and all public mutation below are confined to the main looper.
  private val mediaSessionsList = mutableMapOf<HybridVideoPlayer, MediaSession>()
  private val binder = VideoPlaybackServiceBinder(this)
  private var isForeground = false
  private var cachedLaunchIntent: Intent? = null

  override fun onCreate() {
    super.onCreate()
    setMediaNotificationProvider(CustomMediaNotificationProvider(this))
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // A foreground start has a strict promotion deadline. Register-before-start means a valid
    // request already has a session; stale requests are promoted and removed in the same callback.
    // Media3 moves the service out of the foreground on its own, so the system's state decides
    // whether this start still needs a promotion, not a flag left from an earlier start.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isInForeground()) {
      try {
        ServiceCompat.startForeground(
          this,
          PLACEHOLDER_NOTIFICATION_ID,
          createPlaceholderNotification(),
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        )
        isForeground = true
      } catch (e: Exception) {
        // Staying alive unpromoted would end in ForegroundServiceDidNotStartInTimeException.
        Log.e(TAG, "Failed to start foreground service", e)
        foregroundStartPending = false
        stopSelf(startId)
        return START_NOT_STICKY
      }
    }
    // The promotion this start asked for is done, so the service may stop again.
    foregroundStartPending = false

    if (mediaSessionsList.isEmpty()) {
      stopIfNoPlayers()
      stopSelf(startId)
      return START_NOT_STICKY
    }

    return super.onStartCommand(intent, flags, startId)
  }

  @MainThread
  fun registerPlayer(player: HybridVideoPlayer): Boolean {
    if (player.isReleaseStarted || (!player.playInBackground && !player.showNotificationControls)) {
      return false
    }

    ensurePlayerSession(player)
    return mediaSessionsList.containsKey(player)
  }

  @MainThread
  fun unregisterPlayer(player: HybridVideoPlayer) {
    mediaSessionsList.remove(player)?.release()
    stopIfNoPlayers()
  }

  @MainThread
  fun updatePlayerPreferences(player: HybridVideoPlayer) {
    if (player.isReleaseStarted || (!player.playInBackground && !player.showNotificationControls)) {
      unregisterPlayer(player)
    } else {
      ensurePlayerSession(player)
    }
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = null

  override fun onBind(intent: Intent?): IBinder {
    super.onBind(intent)
    return binder
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    cleanupService()
  }

  override fun onDestroy() {
    foregroundStartPending = false
    cleanupService()
    super.onDestroy()
  }

  private fun isInForeground(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      foregroundServiceType != ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE
    } else {
      isForeground
    }

  @MainThread
  private fun stopIfNoPlayers() {
    if (mediaSessionsList.isNotEmpty()) return
    // The system crashes the app when a service stops between startForegroundService() and
    // startForeground(). onStartCommand promotes the service first, then stops it if it is idle.
    if (foregroundStartPending) {
      Log.d(TAG, "Stop deferred until the pending foreground start is delivered")
      return
    }
    stopForegroundSafely()
    isForeground = false
    stopSelf()
  }

  @MainThread
  private fun cleanupService() {
    // Same rule as stopIfNoPlayers(): never stop ahead of a pending foreground start.
    if (!foregroundStartPending) {
      stopForegroundSafely()
      isForeground = false
      stopSelf()
    }

    val sessions = mediaSessionsList.values.toList()
    mediaSessionsList.clear()
    sessions.forEach(MediaSession::release)
  }

  @MainThread
  private fun stopForegroundSafely() {
    try {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } catch (_: Exception) {
      Log.e(TAG, "Failed to stop foreground service!")
    }
  }

  @MainThread
  private fun ensurePlayerSession(player: HybridVideoPlayer) {
    mediaSessionsList[player]?.let { session ->
      // initialize() builds a new ExoPlayer: move the session to it
      if (session.player !== player.player) session.player = player.player
      return
    }

    val builder = MediaSession.Builder(this, player.player)
      .setId("RNVideoPlaybackService_" + player.hashCode())
      .setCallback(VideoPlaybackCallback())

    try {
      var launchIntent = cachedLaunchIntent
      if (launchIntent == null) {
        launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        cachedLaunchIntent = launchIntent
      }

      if (launchIntent != null) {
        val intentToUse = launchIntent.clone() as Intent
        intentToUse.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        builder.setSessionActivity(
          PendingIntent.getActivity(
            this,
            0,
            intentToUse,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        )
      }
    } catch (_: Exception) {}

    val mediaSession = builder.build()
    mediaSessionsList[player] = mediaSession
    addSession(mediaSession)
  }

  companion object {
    const val TAG = "VideoPlaybackService"
    const val VIDEO_PLAYBACK_SERVICE_INTERFACE = SERVICE_INTERFACE
    private const val PLACEHOLDER_NOTIFICATION_ID = 1729
    private const val NOTIFICATION_CHANNEL_ID = "twg_video_playback"

    // Main thread only. True from a successful startForegroundService() until the onStartCommand
    // it causes has promoted the service.
    internal var foregroundStartPending = false
  }

  private fun createPlaceholderNotification(): Notification {
    val notificationManager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        if (notificationManager.getNotificationChannel(NOTIFICATION_CHANNEL_ID) == null) {
          val channel = NotificationChannel(
            NOTIFICATION_CHANNEL_ID,
            "Media playback",
            NotificationManager.IMPORTANCE_LOW
          )
          channel.setShowBadge(false)
          notificationManager.createNotificationChannel(channel)
        }
      } catch (_: Exception) {
        Log.e(TAG, "Failed to create notification channel!")
      }
    }

    val appName = try {
      val labelRes = applicationInfo.labelRes
      if (labelRes != 0) {
        getString(labelRes)
      } else {
        applicationInfo.nonLocalizedLabel?.toString()
          ?: applicationInfo.loadLabel(packageManager).toString()
      }
    } catch (_: Exception) {
      "Media Playback"
    }

    return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(appName)
      .setContentText("")
      .setOngoing(true)
      .setCategory(Notification.CATEGORY_SERVICE)
      .build()
  }
}
