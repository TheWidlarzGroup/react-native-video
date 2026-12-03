package com.twg.video.react

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import com.margelo.nitro.video.views.HybridReactNativeVideoViewManager

class VideoPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return emptyList()
  }

  // The video view is a Nitro Hybrid View; nitrogen generates its view manager.
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return listOf(HybridReactNativeVideoViewManager())
  }

  companion object {
    init {
      System.loadLibrary("ReactNativeVideo")
    }
  }
}
