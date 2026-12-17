# v7 — Picture-in-Picture, fullscreen, controls

These live on the **`VideoView`** (props + imperative ref), not the player.

## Native controls

```tsx
<VideoView player={player} controls />   // controls defaults to false
```

### AirPlay button in your own controls (iOS)

The native controls have an AirPlay button. With custom controls, use `AirPlayButton` (from the release after `7.0.0-rc.0`); it renders nothing on Android and web. It is not tied to a player: the picked route applies to the whole app, and the video goes to the device only with `allowsExternalPlayback` (default `true`).

```tsx
import { AirPlayButton } from 'react-native-video';

<AirPlayButton tintColor="white" activeTintColor="dodgerblue" />   // 44 × 44 by default
```

Props: `tintColor`, `activeTintColor`, `prioritizesVideoDevices` (default `true`, `false` for audio), `onWillPresentRoutes`, `onDidDismissRoutes`, plus `View` props. The simulator has no AirPlay devices.

## Picture-in-Picture

Props:

```tsx
<VideoView player={player} pictureInPicture autoEnterPictureInPicture />
```

Imperative (via a ref):

```tsx
import { useRef } from 'react';
import type { VideoViewRef } from 'react-native-video';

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
