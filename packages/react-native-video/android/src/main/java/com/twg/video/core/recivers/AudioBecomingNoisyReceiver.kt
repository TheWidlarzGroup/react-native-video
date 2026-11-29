package com.twg.video.core.recivers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import com.margelo.nitro.NitroModules
import com.twg.video.core.LibraryError

class AudioBecomingNoisyReceiver(private val onAudioBecomingNoisy: () -> Unit) : BroadcastReceiver() {
  // The application context this receiver is registered with, or null when it is not registered.
  private var registeredContext: Context? = null

  override fun onReceive(context: Context?, intent: Intent?) {
    if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
      onAudioBecomingNoisy()
    }
  }

  @MainThread
  fun register() {
    if (registeredContext != null) return
    val context = NitroModules.applicationContext?.applicationContext
      ?: throw LibraryError.ApplicationContextNotFound

    ContextCompat.registerReceiver(
      context,
      this,
      IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
    registeredContext = context
  }

  @MainThread
  fun unregister() {
    registeredContext?.unregisterReceiver(this)
    registeredContext = null
  }
}
