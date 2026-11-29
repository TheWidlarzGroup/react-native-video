---
title: AirPlayButton — System AirPlay Picker for iOS
sidebar_position: 6
sidebar_label: AirPlay Button
description: Add the system AirPlay picker to your own video controls on iOS with AirPlayButton in React Native Video.
keywords: [AirPlay, AirPlayButton, AVRoutePickerView, external playback, iOS, react native video]
---

# AirPlay Button

`AirPlayButton` opens the system's list of AirPlay devices. The native controls have this button already; use the component when you draw your own controls. Available from the release after `7.0.0-beta.15`.

```tsx
import { AirPlayButton, VideoView, useVideoPlayer } from 'react-native-video';

const App = () => {
  const player = useVideoPlayer('https://example.com/video.m3u8');

  return (
    <View>
      <VideoView player={player} style={{ width: '100%', height: 200 }} />
      <AirPlayButton tintColor="black" activeTintColor="dodgerblue" />
    </View>
  );
};
```

It is iOS-only (`AVRoutePickerView`). On Android and web it renders nothing.

## Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `style` | `ViewStyle` | 44 × 44 points | The size and position of the button. The icon is drawn in the middle. |
| `tintColor` | `ColorValue` | The app's tint color | The color of the icon while nothing plays over AirPlay. |
| `activeTintColor` | `ColorValue` | The system's color for an active route | The color of the icon while the app plays over AirPlay. |
| `prioritizesVideoDevices` | `boolean` | `true` | Whether the list puts devices that can show video first and the button uses the video icon. Set it to `false` for an audio player. |
| `onWillPresentRoutes` | `() => void` | - | Called just before the list of devices opens. |
| `onDidDismissRoutes` | `() => void` | - | Called once the list of devices has closed. |

The other `View` props, such as `testID`, work as well.

## Good to know

- The button belongs to the app, not to one player: the route the user picks applies to everything the app plays.
- The video moves to the device only when [`allowsExternalPlayback`](../player/video-player.md) is `true` (the default). With `false` the device gets only the sound.
- `onWillPresentRoutes` and `onDidDismissRoutes` are useful to keep your own controls on screen while the list is open.
- The simulator has no AirPlay devices. Use a real device to test a route.
