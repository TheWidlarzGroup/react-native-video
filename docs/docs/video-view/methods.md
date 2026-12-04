---
title: VideoView Methods — Fullscreen & PiP Control
sidebar_position: 4
sidebar_label: Methods
description: Imperative methods for VideoView — programmatic control of fullscreen, picture-in-picture, and other view-level operations.
keywords: [VideoView methods, ref, enterFullscreen, exitFullscreen, enterPictureInPicture, imperative API, react native video]
---

# Refs and Imperative Methods

You can obtain a ref to the `VideoView` component to call imperative methods:

```tsx
const videoViewRef = React.useRef<VideoViewRef>(null);

// ...

<VideoView ref={videoViewRef} player={player} />

// Later, you can call methods like:
videoViewRef.current?.enterFullscreen();
```

Available methods on the `VideoViewRef`:

| Method | Type | Description |
|--------|------|-------------|
| `enterFullscreen()` | `() => void` | Programmatically requests the video view to enter fullscreen mode. |
| `exitFullscreen()` | `() => void` | Programmatically requests the video view to exit fullscreen mode. |
| `enterPictureInPicture()` | `() => void` | Programmatically requests the video view to enter picture-in-picture mode. On Android it does nothing unless the view has `pictureInPicture`, or while it is in fullscreen, and it throws `view/picture-in-picture-not-supported` when the device or the activity cannot enter picture-in-picture. |
| `exitPictureInPicture()` | `() => void` | Programmatically requests the video view to exit picture-in-picture mode. |
| `canEnterPictureInPicture()` | `() => boolean` | Checks if picture-in-picture mode is currently available and supported. Returns `true` if PiP can be entered, `false` otherwise. |

The methods return before the transition has happened; the [events](./events.md) report it. A call that has nothing to do (for example `exitFullscreen()` outside fullscreen) changes nothing.

- `enterPictureInPicture()` throws `view/picture-in-picture-not-supported` when the device or app has no picture in picture. On Android it does nothing unless the view has `pictureInPicture` set, and not while the view is in fullscreen.
- On iOS the methods throw `view/deallocated` while the view has no native player view: before its `player` is attached, and after the view is gone. See [Errors](../player/errors.md).
