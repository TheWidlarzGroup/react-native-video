---
title: Errors
sidebar_position: 7
sidebar_label: Errors
description: Every error code react-native-video v7 reports, where it comes from, and how to handle it in the player and in VideoView.
keywords: [errors, error codes, onError, VideoRuntimeError, VideoComponentError, react native video]
---

# Errors

Every error from the library has a `code` (for example `player/playback-failed`) and a `message`. The `code` is the stable part: compare it, not the message. The one exception is `setVideoCacheSizeAsync()`, which rejects with a plain `RangeError` (no `code`) for a negative, `NaN` or infinite size. The `message` describes the case, and for `player/playback-failed` it carries the platform's own error code and description.

There are two kinds of errors:

| Error | Where it comes from | Codes |
|-------|---------------------|-------|
| `VideoRuntimeError` | The player: the `onError` event, synchronous player methods, and rejected promises of `initialize()`, `preload()` and `replaceSourceAsync()`. | `library/*`, `player/*`, `source/*`, `web/*`, `unknown/unknown` |
| `VideoComponentError` | `VideoView` ref methods such as `enterFullscreen()` and `enterPictureInPicture()`, which throw synchronously. | `view/*` |

`VideoRuntimeError` and `VideoComponentError` are exported as types only, so check `error.code` rather than `instanceof`.

## Handling player errors

Subscribe to `onError`, with the [`useEvent`](./events.md#using-the-useevent-hook) hook in a component or `player.addEventListener('onError', …)` elsewhere. With an `onError` listener attached, synchronous methods such as `play()` or `seekTo()` report to it instead of throwing. Without one, they throw. The rules for promises and cancelled loads are in [VideoPlayer: Error Handling](./video-player.md#error-handling).

```tsx
import { useState } from 'react';
import { Text } from 'react-native';
import { useEvent, useVideoPlayer, VideoView } from 'react-native-video';

export function Player() {
  const player = useVideoPlayer('https://example.com/video.mp4', (_player) => {
    _player.play();
  });
  const [problem, setProblem] = useState<string | null>(null);

  useEvent(player, 'onError', (error) => {
    switch (error.code) {
      case 'player/playback-failed':
        // The stream failed after loading started: HTTP 404, network loss, decoder error.
        setProblem(`Playback failed: ${error.message}`);
        break;
      case 'source/invalid-uri':
        setProblem('This video is not available.');
        break;
      default:
        setProblem(error.code);
    }
  });

  return (
    <>
      <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} />
      {problem ? <Text>{problem}</Text> : null}
    </>
  );
}
```

## Handling view errors

`VideoView` ref methods throw a `VideoComponentError` synchronously, so wrap them in `try`/`catch`:

```tsx
import { useRef } from 'react';
import { Button } from 'react-native';
import { useVideoPlayer, VideoView, type VideoViewRef } from 'react-native-video';

export function PictureInPictureButton() {
  const player = useVideoPlayer('https://example.com/video.mp4', (_player) => {
    _player.play();
  });
  const view = useRef<VideoViewRef>(null);

  const startPictureInPicture = () => {
    try {
      view.current?.enterPictureInPicture();
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'view/picture-in-picture-not-supported') {
        console.log('Picture in picture is not available on this device');
      }
    }
  };

  return (
    <>
      <VideoView
        ref={view}
        player={player}
        pictureInPicture
        style={{ width: '100%', aspectRatio: 16 / 9 }}
      />
      <Button title="Picture in picture" onPress={startPictureInPicture} />
    </>
  );
}
```

## Error codes

| Code | Platforms | When |
|------|-----------|------|
| `library/deallocated` | iOS | A native object was used after it was released. |
| `library/application-context-not-found` | Android | The library could not get the Android application context. |
| `library/drm-plugin-not-found` | iOS, Android | A source with `drm` was loaded, but no DRM plugin is enabled. See [DRM](./drm.md). |
| `player/released` | iOS, Android | The player was used after `release()`. |
| `player/not-initialized` | iOS | A method needs the media item, which does not exist (yet), for example `seekBy()` before the source has loaded. |
| `player/asset-not-initialized` | - | Reserved. Not reported at the moment. |
| `player/invalid-source` | iOS, Android | The source passed to the player is not valid. |
| `player/invalid-track-url` | iOS | The `uri` of an entry in `externalSubtitles` is not a valid URL. |
| `player/invalid-buffer-config` | Android | Two durations set in `bufferConfig` contradict each other, such as a `minBufferMs` greater than `maxBufferMs`. `message` names them. Thrown by `new VideoPlayer()` and `useVideoPlayer()`, or the rejection of `initialize()` and `preload()`. |
| `player/playback-failed` | iOS, Android | The native player failed after loading started (HTTP 404, network loss, decoder failure). `message` holds the ExoPlayer `errorCodeName` on Android, or the `NSError` domain, code and description on iOS. When a DRM key request fails on iOS, it is the DRM plugin's reason instead of AVFoundation's generic error, for example `ReactNativeVideoDrm 1: License request failed with status code 403 (For …)`. Delivered through `onError`, together with `onStatusChange('error')`. |
| `player/cancelled` | iOS, Android | A load did not finish: a newer `initialize()`, `preload()` or `replaceSourceAsync()` replaced it (not reported to `onError`), or the native player had been released (reported). |
| `source/invalid-uri` | iOS, Android | The `uri` is missing. On iOS also when it cannot be parsed, and from `getAssetInformationAsync()` when the playlist of an HLS source cannot be read. |
| `source/photo-library-asset-not-found` | iOS | A photo library (`ph://`) asset does not exist. |
| `source/missing-read-file-permission` | iOS | The app may not read the local file, or there is no such file. Only from `getAssetInformationAsync()`, which on Android rejects with an error without a code then. A player reports `player/playback-failed`. |
| `source/file-does-not-exist` | - | Reserved. Not reported at the moment. |
| `source/failed-to-initialize-asset` | iOS | The media item could not be created from the source. |
| `source/unsupported-content-type` | iOS, Android | The type of the content is not supported. |
| `source/cancelled` | iOS, Android | Loading the source was cancelled, as for `player/cancelled`. |
| `view/not-found` | iOS, Android | The native view of a `VideoView` was not found: a ref method was called before the view was ready (right after mount) or after it was unmounted. Call ref methods from an event or a user action. On web ref methods do not throw. |
| `view/deallocated` | iOS | A ref method was called after the view was released. |
| `view/picture-in-picture-not-supported` | iOS, Android | The device or app does not support picture in picture. |
| `web/aborted` | web | The browser aborted loading. |
| `web/network` | web | A network error stopped loading. |
| `web/decode` | web | The browser could not decode the media. |
| `web/unsupported-source` | web | The browser does not support the source, or could not open it at all. Chrome reports a missing file (HTTP 404) and a broken HLS playlist this way, not as `web/network`. |
| `unknown/unknown` | Android | The platform reported a failure without a known cause. |
