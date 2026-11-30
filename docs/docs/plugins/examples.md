---
title: Plugin Usage Examples
sidebar_label: Examples
description: Simple examples of implementing common plugin scenarios for React Native Video
sidebar_position: 3
keywords: [plugin examples, plugin implementation, plugin usage, react native video]
---

# Plugin Usage Examples

This document provides practical examples of implementing common plugin scenarios for React Native Video.

## Basic Plugin Template

```kotlin title="Android"
class MyPlugin : ReactNativeVideoPlugin("MyPlugin") {
    override fun onPlayerCreated(player: WeakReference<NativeVideoPlayer>) {
        Log.d("MyPlugin", "Player created with uri ${player.get()?.source.uri}")
    }
    
    override fun onPlayerDestroyed(player: WeakReference<NativeVideoPlayer>) {
        Log.d("MyPlugin", "Player destroyed")
    }
    
    override fun overrideSource(source: NativeVideoPlayerSource): NativeVideoPlayerSource {
        Log.d("MyPlugin", "Overriding source with uri ${source.uri}")
        return source
    }
}

// Usage
val plugin = MyPlugin() // Automatically registered
```

```swift title="iOS"
class MyPlugin: ReactNativeVideoPlugin {
    init() {
        super.init(name: "MyPlugin")
    }
    
    override func onPlayerCreated(player: Weak<NativeVideoPlayer>) {
        // Custom logic when player is created
    }
    
    override func onPlayerDestroyed(player: Weak<NativeVideoPlayer>) {
        // Custom cleanup when player is destroyed
    }
    
    override func overrideSource(source: NativeVideoPlayerSource) async -> NativeVideoPlayerSource {
        // Modify source if needed
        return source
    }
}

// Usage
let plugin = MyPlugin() // Automatically registered
```

## DRM Plugin

Implement custom DRM handling for protected content: return a `DRMManagerSpec` for the sources your plugin handles, and `null` for the others. `CustomDRMManager` stands for your implementation; [`@react-native-video/drm`](../player/drm.md) is a complete one.

:::note

`@react-native-video/drm` returns a manager for every source (except on the iOS Simulator), and the first plugin that returns one wins. On iOS the order of the plugins is not defined, so next to it your plugin may not be asked. On Android register yours before calling `enable()`.

:::

```kotlin title="Android"
class CustomDRMPlugin : ReactNativeVideoPlugin("CustomDRM") {
    override fun getDRMManager(source: NativeVideoPlayerSource): DRMManagerSpec? {
        if (source.config.drm?.type == "custom") {
            return CustomDRMManager(source)
        }
        return null
    }
}
```

```swift title="iOS"
class CustomDRMPlugin: ReactNativeVideoPlugin {
    init() {
        super.init(name: "CustomDRM")
    }
    
    override func getDRMManager(source: NativeVideoPlayerSource) -> DRMManagerSpec? {
        guard source.config.drm?.type == "custom" else {
            return nil
        }

        return CustomDRMManager(source: source)
    }
}
```