---
title: Installation — iOS, Android, web
sidebar_label: Installation
sidebar_position: 2
description: Step-by-step guide to install React Native Video with Expo or bare React Native — system requirements, package setup, and platform configuration.
keywords: [installation, setup, Expo, React Native CLI, npm, requirements, react native video]
---
# Installation

React Native Video is a library that allows you to play various kinds of video in a React Native application. It is built on top of the [`react-native-nitro-modules`](https://nitro.margelo.com/docs/what-is-nitro) framework, giving it type-safety and blazing fast communication across Native and JavaScript threads. React Native Video requires the New Architecture; the Old Architecture is not supported.

## Requirements

### System Requirements
- iOS `15.1` or higher with CocoaPods
- iOS `16.0` or higher with React Native 0.88+ Swift Package Manager
- Android `7.0` (API 24) or higher
- Xcode `16.4` or higher to build for iOS. [Nitro Modules](https://nitro.margelo.com/docs/minimum-requirements) requires it. On Xcode 16.1 the Swift compiler crashes in Release while optimizing the generated C++ interop code, although Debug builds work.

### Minimal Package Requirements
- `react-native` `0.84.0` or higher. It only has the New Architecture, which React Native Video requires.
- `react-native-nitro-modules` `0.37.2` or higher

## Installation

1. Install dependencies:
```bash
npm install react-native-video@next react-native-nitro-modules
```

2. Configure Library:
You can configure the library in two ways:
- [With Expo](./configuration/with-expo.md)
- [Without Expo](./configuration/without-expo.md)

3. Run the project:
If you are using Expo, you will need to generate native files:
```bash
npx expo prebuild
```

And then run the project:
```bash
npx expo run:ios # run on iOS
npx expo run:android # run on Android
```

If you are using React Native CLI with CocoaPods, install Pods for iOS:
```bash
cd ios && pod install && cd ..
```

For React Native `0.88.0` or newer, Swift Package Manager can be used with
`react-native-nitro-modules` `1.x`:
```bash
npm install react-native-nitro-modules@next
npx react-native spm add --deintegrate
```

And then run the project:
```bash
npx react-native run-ios # run on iOS
npx react-native run-android # run on Android
```

## Usage

```tsx title="App.tsx"
import { VideoView, useVideoPlayer } from 'react-native-video';

export default function App() {
  const player = useVideoPlayer(
    { uri: 'https://www.w3schools.com/html/mov_bbb.mp4' },
    (_player) => {
      _player.play();
    }
  );

  return (
    <VideoView
      player={player}
      controls
      style={{ width: '100%', aspectRatio: 16 / 9 }}
    />
  );
}
```