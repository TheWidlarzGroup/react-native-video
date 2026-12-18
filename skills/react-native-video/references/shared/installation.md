# Installation (v6 & v7)

## v7

```sh
npm install react-native-video@next react-native-nitro-modules
cd ios && pod install
```

- While v7 is in release candidates it is published under the `next` tag; `latest` (and a plain `npm install react-native-video`) is still v6.

- React Native **≥ 0.84**; `react-native-nitro-modules` is a required peer dep.
- iOS **15.1+**, Android **minSdkVersion 24**.
- New Architecture only; the Old Architecture is not supported.

## v6

```sh
npm install react-native-video
cd ios && pod install
```

- iOS deployment target **13.0+**, Android Kotlin **≥ 1.8.0**.
- New Architecture works via the **interop layer** (RN ≥ 0.72). Below RN 0.74 you must register `Video` as a legacy component (`unstable_reactLegacyComponentNames: ['Video']`) in `react-native.config.js` — see https://docs.thewidlarzgroup.com/react-native-video/docs/v6/other/new-arch

## Expo (both)

Use the config plugin with `expo prebuild` (not Expo Go). v7's plugin accepts options like `enableAndroidPictureInPicture`, `enableBackgroundAudio`, `androidExtensions` (DASH/HLS) and `enableAndroidPlaybackService` (default `true`). See `platform-setup.md`.

> Full, version-correct install steps: v7 → https://docs.thewidlarzgroup.com/react-native-video/docs/v7/fundamentals/installation , v6 → https://docs.thewidlarzgroup.com/react-native-video/docs/v6/installation
