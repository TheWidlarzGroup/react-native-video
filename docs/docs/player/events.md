---
title: Player Events — onLoad, onProgress, onError
sidebar_label: Events
sidebar_position: 5
description: Handle video player events like onLoad, onProgress, onError, and onEnd using the useEvent hook in React Native Video.
keywords: [video events, onLoad, onProgress, onError, onEnd, useEvent, event handling, react native video]
---

# Handling Player Events

The `VideoPlayer` emits a variety of events that allow you to monitor and react to changes in its state and playback.

## Using the `useEvent` Hook

For React functional components, the `useEvent` hook provides a convenient way to subscribe to player events and automatically manage cleanup.

```typescript
import { useVideoPlayer, useEvent, VideoView } from 'react-native-video';

const MyVideoComponent = () => {
  const player = useVideoPlayer('https://example.com/video.mp4', (_player) => {
    _player.play();
  });

  useEvent(player, 'onLoad', (data) => {
    console.log('Video loaded via useEvent! Duration:', data.duration);
  });

  useEvent(player, 'onProgress', (data) => {
    console.log('Progress via useEvent:', data.currentTime);
  });

  // For onError, which is a direct property on VideoPlayer, not from VideoPlayerEvents
  useEvent(player, 'onError', (error) => {
    console.error('Player Error via useEvent:', error.code, error.message);
  });

  return <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} />;
};
```

## Available Events

The `VideoPlayer` class, through `VideoPlayerEvents`, supports the following events. Subscribe with `player.addEventListener(event, callback)` or, in a component, with the [`useEvent`](#using-the-useevent-hook) hook.

| Event                      | Callback Signature                                      | Description                                                                                 |
|----------------------------|--------------------------------------------------------|---------------------------------------------------------------------------------------------|
| `onAudioBecomingNoisy`     | () => void                                           | Not emitted yet on any platform. On Android it is meant for audio about to become noisy (e.g., headphones unplugged). |
| `onAudioFocusChange`       | (hasAudioFocus: boolean) => void                     | Android, iOS. `false` when another app or a call takes the audio, `true` when it gives it back. On Android a loss of audio focus, for good or for a moment, not a request to duck; players with `mixAudioMode: 'mixWithOthers'` take no focus and get no event. On iOS the start and the end of an audio session interruption. Only a player that got `false` gets `true`; one that starts playing again during a call may get no `true` after it. |
| `onAudioTrackChange`       | (data: [AudioTrackChangeData](../api-reference/interfaces/AudioTrackChangeData.md)) => void | Fired when the list of audio tracks or the selected one changes. Not on web. See [Audio tracks](./audio-tracks.md). |
| `onBandwidthUpdate`        | (data: [BandwidthData](../api-reference/interfaces/BandwidthData.md)) => void                        | Android and iOS, bits per second. On Android an estimate of the available bandwidth, with the size of the video being played. On iOS the bitrate the stream declares for the rendition being played. |
| `onBuffer`                 | (buffering: boolean) => void                         | Fired when the player starts or stops buffering data. On iOS it fires only when that state changes, so two events in a row never carry the same value.                                       |
| `onControlsVisibleChange`  | (visible: boolean) => void                           | Android only, after `7.0.0-rc.0`. Fired when the native controls of the view that shows the player appear or are gone, inline and in fullscreen, also when that view goes away. Controls that fade out count as visible until they are gone. iOS has no public API for it, and browsers do not report it. |
| `onEnd`                    | () => void                                           | Fired when the video playback reaches the end. With `loop`, iOS fires it at the end of every pass; Android and web do not fire it. |
| `onExternalPlaybackChange` | (externalPlaybackActive: boolean) => void            | iOS only. Fired when the external playback status changes (e.g., AirPlay). |
| `onLoad`                   | (data: [OnLoadData](../api-reference/interfaces/OnLoadData.md)) => void                           | Fired once per source, when its duration and size are known. A seek or a rebuffer does not fire it again; loading the source again after an error does. The status `readyToPlay` comes with it or after it, never before: on iOS once enough of the source is buffered to start playing. See [Order of events](#order-of-events). |
| `onLoadStart`              | (data: [OnLoadStartData](../api-reference/interfaces/OnLoadStartData.md)) => void                      | Fired when the video starts loading.                                                        |
| `onPlaybackRateChange`     | (rate: number) => void                               | Fired when the playback rate changes. On iOS pausing and resuming change it too: `0` on pause, the rate on play. A rate set while the video is paused or has ended is reported when it is set. |
| `onPlaybackStateChange`    | (data: [OnPlaybackStateChangeData](../api-reference/interfaces/OnPlaybackStateChangeData.md)) => void            | Fired when the playback state changes (e.g., playing, paused, stopped).                     |
| `onProgress`               | (data: [OnProgressData](../api-reference/interfaces/OnProgressData.md)) => void                       | Fired periodically during playback with the current time. Set the interval with `player.progressUpdateInterval` (milliseconds; default `250` on Android and web, `500` on iOS). Android also fires it while loading and while paused. |
| `onReadyToDisplay`         | () => void                                           | Fired when the first frame of the video can be shown, never before `onLoad`. On Android once per source, when the first frame has been drawn; a source without video, such as audio only, does not fire it. On iOS once per source for every `VideoView` that shows the player, so again when another view shows it or a view mounts again, and not for audio only. On web on the `loadeddata` event, also for audio only. |
| `onSeek`                   | (seekTime: number) => void                           | Fired when a seek operation has completed.                                                  |
| `onStatusChange`           | (status: [VideoPlayerStatus](../api-reference/type-aliases/VideoPlayerStatus.md)) => void                  | Fired when the player status changes (detailed status updates).                             |
| `onTextTrackDataChanged`   | (texts: string[]) => void                            | Fired when a subtitle appears, with its text, and with `[]` when it goes away.             |
| `onTimedMetadata`          | (metadata: [TimedMetadata](../api-reference/interfaces/TimedMetadata.md)) => void                    | Fired when timed metadata is encountered in the video stream. On iOS only items with a text value are reported, and a group without one (binary ID3 frames such as `PRIV`) sends no event; Android reports such frames with an empty `value`. |
| `onTrackChange`            | (track: [TextTrack](../api-reference/interfaces/TextTrack.md) \| null) => void                    | Fired when the selected text track changes.                                                 |
| `onVideoTrackChange`       | (data: [VideoTrackChangeData](../api-reference/interfaces/VideoTrackChangeData.md)) => void | Fired when the list of video renditions, the pinned rendition or the one being played changes. Not on web. See [Video quality](./video-quality.md). |
| `onVolumeChange`           | (data: [OnVolumeChangeData](../api-reference/interfaces/OnVolumeChangeData.md)) => void     | Fired when the volume changes.                                                              |

`onError` is subscribed the same way, `player.addEventListener('onError', (error) => …)`:

-   `onError: (error: ` [VideoRuntimeError](../api-reference/interfaces/VideoRuntimeError.md) `) => void` - Fired when an error occurs. The callback receives the `VideoRuntimeError` object; see [Errors](./errors.md) for every `code`.
    `onError` also fires when the source fails to load asynchronously (e.g. HTTP 404) or playback fails, with code `player/playback-failed` on iOS and Android; `onStatusChange('error')` fires as well. On web these failures carry a `web/*` code instead (`web/aborted`, `web/network`, `web/decode`, `web/unsupported-source`).

**Benefits of `useEvent`**:

-   **Automatic Cleanup**: The event listener is automatically removed when the component unmounts or when `player` or `event` changes. A new `callback` replaces the old one without subscribing again.
-   **Type Safety**: Provides better type inference for event callback parameters.

This hook is recommended for managing event subscriptions in a declarative React style. 

### Order of events

For each source the player reports, in this order: `onLoadStart`, the status `loading`, `onLoad`, and then the status `readyToPlay` and `onReadyToDisplay`, which can come in either order. After that the status can go back to `loading` and to `readyToPlay` (a rebuffer, a seek), but `onLoad` and `onReadyToDisplay` do not fire again for the same source; on iOS each `VideoView` that shows the player gets its own `onReadyToDisplay`.

Up to `7.0.0-rc.0` Android reports `readyToPlay` just before `onLoad`, and iOS can report `onReadyToDisplay` before `onLoad` for an HLS source.

### Initialization Timing and Events

`onLoadStart` / `onLoad` will fire automatically after construction when `initializeOnCreation` (default `true`) is enabled. If you set `initializeOnCreation: false`, these events will not fire until you call `initialize()` or `preload()`. Attach your event handlers before invoking those methods to avoid missing early events.

A listener added while a source is still loading receives `onLoadStart` for that load right away. If your code removes a listener and adds it again during loading (for example in a `useEffect` whose dependencies change), it receives `onLoadStart` for the same load a second time, so deduplicate there if you count load starts. `useEvent` keeps one subscription per player and event and is not affected.

## Event data

A few fields of the event data that are easy to miss:

| Event | Field | Description |
|-------|-------|-------------|
| `onLoad` | `currentTime`, `duration` | Seconds. `duration` is `NaN` while unknown. For a live stream iOS reports `NaN`, Android the length of the live window, and web `Infinity`, so do not tell a live stream by `NaN` alone. |
| `onLoad` | `width`, `height` | Size of the video in pixels. On iOS it is the size as shown, after the rotation stored in the file; on Android it is the size of the frames before that rotation (a portrait phone video can read 1920×1080), so use `orientation` to tell. |
| `onLoad` | `orientation` | `'portrait'`, `'landscape'`, `'portrait-upside-down'`, `'landscape-left'`, `'landscape-right'`, `'square'` or `'unknown'`. A video that is not rotated is `'landscape-right'` or `'portrait'`; `'landscape'` is for an unusual rotation, on iOS only. Always `'unknown'` on web. |
| `onLoadStart` | `sourceType` | `'network'` for an `http(s)` source, `'local'` for a file or a bundled asset. Always `'network'` on web. |
| `onLoadStart` | `source` | The `VideoPlayerSource` that started loading. |
| `onPlaybackStateChange` | `isPlaying`, `isBuffering` | Both are reported together, so one listener can drive a play/pause button and a loading indicator. While the player waits for data `isPlaying` is `false` and `isBuffering` is `true`, on every platform. The event comes only when one of them changes. |
| `onProgress` | `currentTime` | Seconds. |
| `onProgress` | `bufferDuration` | Seconds of media buffered ahead of `currentTime`. |

## Subscribing to Events

You can subscribe to an event by passing a callback to `addEventListener`. It returns a subscription; call `remove()` on it to stop listening:

```typescript
import { VideoPlayer } from 'react-native-video';

const player = new VideoPlayer('https://example.com/video.mp4');

player.addEventListener('onLoad', (data) => {
  console.log('Video loaded! Duration:', data.duration);
});

player.addEventListener('onProgress', (data) => {
  console.log('Current time:', data.currentTime);
});

player.addEventListener('onError', (error) => {
  console.error('Player Error:', error.code, error.message);
});

player.play();
```

## Clearing Events

-   `addEventListener` returns a subscription: `subscription.remove()` removes that one listener.
-   `player.clearAllEvents()` removes every listener of the player, native and JS (including `onError`).
-   When a player instance is no longer needed and `player.release()` is called, all event listeners are automatically cleared.

```typescript
import { VideoPlayer } from 'react-native-video';

const player = new VideoPlayer('https://example.com/video.mp4');

const subscription = player.addEventListener('onEnd', () => {
  console.log('Finished');
});

// Later
subscription.remove();
```
