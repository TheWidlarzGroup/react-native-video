# v7 — Picture-in-Picture, fullscreen, controls

These live on the **`VideoView`** (props + imperative ref), not the player.

## Native controls

```tsx
<VideoView player={player} controls />   // controls defaults to false
```

## Picture-in-Picture

Props:

```tsx
<VideoView player={player} pictureInPicture autoEnterPictureInPicture />
```

Imperative (via a ref):

```tsx
import { useRef } from 'react';
import { VideoView, type VideoViewRef } from 'react-native-video';

const ref = useRef<VideoViewRef>(null);
// ref.current?.canEnterPictureInPicture()
// ref.current?.enterPictureInPicture()
// ref.current?.exitPictureInPicture()
<VideoView ref={ref} player={player} pictureInPicture />
```

iOS needs the audio background mode; Android needs `android:supportsPictureInPicture="true"` on the activity (it works on Android 8+; `minSdkVersion` can stay lower) (Expo: `enableAndroidPictureInPicture`). See `../shared/platform-setup.md`.

Ref methods called before the native view is ready (right after mount) throw a `VideoComponentError` with code `view/not-found`; call them from an event or a user action, or catch and check `error.code`.

> **PiP testing:** not supported on the **iPhone Simulator** (an iPad Simulator has it) — test on a real iOS device. PiP *does* work on the **Android emulator** (API 26+, Google Play image).

## Fullscreen

```tsx
ref.current?.enterFullscreen();
ref.current?.exitFullscreen();
```

## Lifecycle events

On the view (props or `ref.addEventListener`):

| Event | Payload |
|---|---|
| `onFullscreenChange` | `fullscreen: boolean` |
| `onPictureInPictureChange` | `isInPictureInPicture: boolean` |
| `willEnterFullscreen` / `willExitFullscreen` | — |
| `willEnterPictureInPicture` / `willExitPictureInPicture` | — |

```tsx
<VideoView
  ref={ref}
  player={player}
  controls
  pictureInPicture
  onFullscreenChange={(full) => {}}
  onPictureInPictureChange={(pip) => {}}
/>
```

> Fullscreen and PiP **are** available in v7 — they live on the **view**: use the `VideoView` ref + view props/events (above).
