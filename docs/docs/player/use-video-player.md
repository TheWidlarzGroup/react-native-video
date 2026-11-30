---
title: useVideoPlayer — React Hook for Video Playback
sidebar_position: 2
sidebar_label: useVideoPlayer
description: Use the useVideoPlayer React hook to create and manage video playback with automatic lifecycle handling in React Native Video.
keywords: [useVideoPlayer, react hook, video playback, lifecycle management, react native video]
---

# useVideoPlayer

The `useVideoPlayer` hook is the recommended way to create and manage a `VideoPlayer` instance in React components. It automatically handles the player lifecycle, ensuring resources are properly released when the component unmounts.

## Quick Start

The simplest way to use the hook is to pass a video source:

```tsx
import { useVideoPlayer } from 'react-native-video';

const player = useVideoPlayer('https://www.w3schools.com/html/mov_bbb.mp4');
```

You can also pass a configuration object for more control:

```tsx
const player = useVideoPlayer({
  uri: 'https://www.w3schools.com/html/mov_bbb.mp4',
});
```

All fields of the configuration object (`headers`, `metadata`, `externalSubtitles`, `bufferConfig`, `drm`, `initializeOnCreation`) are listed in [VideoPlayer: Source configuration](./video-player.md#source-configuration).

## Why useVideoPlayer?

The `useVideoPlayer` hook provides several advantages over creating a `VideoPlayer` instance directly:

- **Automatic lifecycle management**: The player is automatically released when the component unmounts
- **React-friendly**: Works seamlessly with React's component lifecycle

:::info
For most React components, `useVideoPlayer` is the recommended approach. If you need more control over the player lifecycle, see [VideoPlayer class](./video-player.md) for direct instantiation.
:::

## Using the Player Instance

The `useVideoPlayer` hook returns a `VideoPlayer` instance that you can use to control playback:

```tsx
import { useVideoPlayer } from 'react-native-video';

const player = useVideoPlayer('https://example.com/video.mp4');

// Control playback
player.play();
player.pause();
player.muted = true;
```

### Playback Control

| Method | Description |
|--------|-------------|
| `play()` | Starts or resumes video playback. |
| `pause()` | Pauses video playback. |
| `seekBy(time: number)` | Seeks the video forward or backward by the specified number of seconds. The result is clamped to the video; `NaN` is ignored. |
| `seekTo(time: number)` | Seeks the video to a specific time in seconds. Times out of range, including `±Infinity`, are clamped to the start or the end; `NaN` is ignored. |
| `replaceSourceAsync(source: VideoSource \| VideoConfig \| null)` | Replaces the current video source with a new one. Pass `null` to release the current source without replacing it. |
| `initialize()` | Manually initialize the underlying native player item when `initializeOnCreation` was set to `false`. On iOS a no-op if already initialized. On Android it builds the player again and loads the source from the start, paused. No effect on web. |
| `preload()` | Ensures the media source is set and prepared (buffering started) without starting playback. If not yet initialized it will initialize first. |
| `release()` | Releases the player's native resources. The player is no longer usable after calling this method. **Note:** on iOS and Android `replaceSourceAsync(null)` releases the native player the same way; to play another video, call `replaceSourceAsync(newSource)` on a live player or create a new one. |
| `addEventListener(event, callback)` | Subscribes to a player event and returns a subscription; call `remove()` on it to stop listening. See [Events](./events.md). |
| `getAvailableTextTracks()` | Returns the text tracks of the current source, embedded ones and those from `externalSubtitles`, as `TextTrack[]`. |
| `selectTextTrack(textTrack: TextTrack \| null)` | Shows the given text track, or hides subtitles with `null`. `onTrackChange` reports the change. |
| `getAvailableVideoTracks()` | Returns the video renditions of the current source, best first; empty until the manifest has loaded. See [Video quality](./video-quality.md). |
| `selectVideoTrack(trackId?: string)` | Pins playback to one rendition from `getAvailableVideoTracks()`, or returns to automatic selection with no argument. See [Video quality](./video-quality.md). |

### Properties

| Property | Access | Type | Description |
|----------|--------|------|-------------|
| `source` | Read-only | `VideoPlayerSource` | Gets the current `VideoPlayerSource` object. |
| `status` | Read-only | `VideoPlayerStatus` | Gets the current status: `idle` (no source loaded), `loading`, `readyToPlay` or `error`. It stays `readyToPlay` after the video has played to the end, and `error` until a source is loaded again. On web `onStatusChange` reports `idle` when the video ends. Whether the video is playing is in `isPlaying` and the `onPlaybackStateChange` event. |
| `duration` | Read-only | `number` | Gets the total duration of the video in seconds. Returns `NaN` until metadata is loaded. |
| `volume` | Read/Write | `number` | Gets or sets the player volume (0.0 to 1.0). Values outside are clamped; `NaN` and `±Infinity` are ignored. |
| `currentTime` | Read/Write | `number` | Gets or sets the current playback time in seconds. Setting it works like `seekTo()`. |
| `muted` | Read/Write | `boolean` | Gets or sets whether the video is muted. |
| `loop` | Read/Write | `boolean` | Gets or sets whether the video should loop. |
| `rate` | Read/Write | `number` | Gets or sets the playback rate (e.g., 1.0 for normal speed, 0.5 for half speed, 2.0 for double speed). `NaN` and `±Infinity` are ignored. |
| `mixAudioMode` | Read/Write | `MixAudioMode` | Controls how this player's audio mixes with other audio sources (see [MixAudioMode](../api-reference/type-aliases/MixAudioMode.md)). |
| `ignoreSilentSwitchMode` | Read/Write | `IgnoreSilentSwitchMode` | iOS-only. Determines how audio should behave when the hardware mute (silent) switch is on. |
| `playInBackground` | Read/Write | `boolean` | Whether playback should continue when the app goes to the background. |
| `playWhenInactive` | Read/Write | `boolean` | iOS-only. Whether playback should continue when the app is inactive (e.g., while Control Center is open). |
| `allowsExternalPlayback` | Read/Write | `boolean` | iOS-only. Whether the video can be sent to an AirPlay device. Defaults to `true`. With `false` the video stays on the device. |
| `usesExternalPlaybackWhileExternalScreenIsActive` | Read/Write | `boolean` | iOS-only. While the screen is mirrored to a TV (AirPlay or cable), play the video full screen on the TV instead of inside the mirrored app. Defaults to `false`. Has no effect while `allowsExternalPlayback` is `false`. |
| `audioOutput` | Read/Write | `'speaker' \| 'earpiece'` | Where the audio plays on a phone. `'earpiece'` uses the receiver, as in a phone call. Defaults to `'speaker'`. On iOS `'earpiece'` is ignored while any `VideoView` has `pictureInPicture` on, also before Picture in Picture starts, and while any player uses `playInBackground` or `showNotificationControls`. On Android, add the `MODIFY_AUDIO_SETTINGS` permission to your manifest so the player can switch the audio mode; the app's audio mode is then set to communication, as in a call, as long as any player has `'earpiece'`, also a paused one. No effect on web. |
| `progressUpdateInterval` | Read/Write | `number` | Time between two `onProgress` events in milliseconds. Defaults to `250` on Android and web and `500` on iOS. On web the browser limits it to about 250 ms at best. |
| `isPlaying` | Read-only | `boolean` | Returns `true` if the video is currently playing. |
| `selectedTrack` | Read-only | `TextTrack \| undefined` | Currently selected text track, or `undefined` when no track is selected. |
| `selectedVideoTrackId` | Read-only | `string \| undefined` | The id passed to the last `selectVideoTrack()` call, or `undefined` while selection is automatic. |
| `showNotificationControls` | Read/Write | `boolean` | Shows playback controls on the lock screen and in Control Center (iOS), in the media notification (Android) and through the Media Session API (web), with the `metadata` of the source. On Android, `playInBackground: true` shows the notification as well, because background playback runs in a foreground service that needs one. Default: `false`. |
| `disableAudioSessionManagement` | Read/Write | `boolean` | iOS-only. When `true`, this player does not configure or activate the `AVAudioSession`, so another library (for example an audio recorder) can manage it. To switch it off for every player, use [`setAudioSessionManagementDisabled`](./video-player.md#audio-session). Default: `false`. |

### Error Handling

Errors are delivered through the `onError` event: subscribe with `player.addEventListener('onError', (error) => …)` or the [`useEvent`](./events.md#using-the-useevent-hook) hook. The callback receives a `VideoRuntimeError` with a `code` and a `message`. Every code is listed in [Errors](./errors.md).

### Caching

There are two levels. Most apps need only the first one.

- **Simple:** set `shouldCache` on a source. The file is kept on disk and played from there next time.
- **Advanced:** manage the cache from anywhere in your app with four functions: change the size limit, read the size, clear the cache, or remove one source.

#### Caching a source

```ts
const player = useVideoPlayer({
  uri: 'https://example.com/video.mp4',
  shouldCache: true,
});
```

- **What is cached:** progressive files loaded over the network, for example `.mp4`. HLS and DASH streams, DRM content and sources with `externalSubtitles` play without the cache.
- **Where:** one cache shared by all players, in the app's caches directory: `cacheDir/RNVCache` on Android, `Library/Caches/RNVCache` on iOS. The system may delete it when the device runs low on storage.
- **Size:** the least recently used files are evicted above the limit, 500 MB unless you [set another one](#managing-the-cache). A file larger than the limit is never kept: it is downloaded again on every play.
- **Which file:** a file is identified by the source `uri` together with its `headers`. Two sources with the same `uri` and different headers are two files, so a file downloaded with one `Authorization` header is never played for another one. A refreshed token therefore starts a new file; the old one is evicted later, or you remove it with `removeFromVideoCacheAsync`.
- **Partly played files:** the bytes the player has loaded are kept, and the rest of the file is downloaded the next time it plays. Before that, the cached part is checked against the server (`Last-Modified` or `ETag`; on Android also the length), and the file is downloaded anew when it changed.
- **Web:** `shouldCache` is ignored; the browser's HTTP cache applies.

No extra pods, Gradle settings or build flags are needed.

#### Managing the cache

```ts
import {
  clearVideoCacheAsync,
  getVideoCacheSizeAsync,
  removeFromVideoCacheAsync,
  setVideoCacheSizeAsync,
} from 'react-native-video';

// In your entry file (index.js), before the first player: the limit is not stored.
// No need to await it: the limit applies at the call, and it rejects only for a bad value.
setVideoCacheSizeAsync(200 * 1024 * 1024).catch(console.warn); // 200 MB

// Anywhere else, for example in an async function:
const bytes = await getVideoCacheSizeAsync();

// A "Clear cache" button in the settings.
await clearVideoCacheAsync();

// The user deleted this video, or its token expired.
await removeFromVideoCacheAsync({
  uri: 'https://example.com/video.mp4',
  headers: { Authorization: `Bearer ${token}` },
});
```

| Function | What it does |
|----------|--------------|
| `setVideoCacheSizeAsync(bytes)` | Sets the size limit in bytes and evicts the least recently used files above it right away. `0` keeps nothing. Rejects with a `RangeError` for a negative, `NaN` or infinite value, on every platform. |
| `getVideoCacheSizeAsync()` | Resolves the bytes the cache takes on disk, including files that were only partly played. |
| `clearVideoCacheAsync()` | Removes every file that is not in use. |
| `removeFromVideoCacheAsync(source)` | Removes the file of one source. Pass the source as you gave it to the player; a string is a `uri` without headers. Resolves `true` when a file was removed, `false` when nothing was cached for the source or its file is in use. |

**The limit is not stored.** Until you call `setVideoCacheSizeAsync` the limit is 500 MB, so call it at every app start, before the first player with `shouldCache` is created: the cache is trimmed to the limit of the moment it is first used, so a larger limit set later finds the older files already gone.

**Players can exist.** None of the functions fails because players exist. `clearVideoCacheAsync` and `removeFromVideoCacheAsync` keep files in use, which are evicted later like any other file; what a lower limit does to them differs per platform (see the table below). To empty the cache completely, release the players first (unmount them, or call `replaceSourceAsync(null)`). The functions do their disk work off the JS thread.

The platforms differ in what "in use" means and in how a download is counted:

| | iOS | Android |
|---|---|---|
| A file is in use | For as long as a player holds the source (until it is released or its source is replaced), playing or not. | Only while the file is being read or downloaded. A paused player that has buffered the whole file is not reading it, so `clearVideoCacheAsync` removes its file; playback goes on from the buffer, and a seek outside the buffer downloads the file again. |
| A lower limit and files in use | Files in use stay and are evicted once they are free. | Files in use are evicted too. Playback goes on and loads what it has not read yet from the network. |
| A file that is downloading | Counts in the size as the bytes arrive. It is not evicted until it is free, so the cache can be over the limit while it downloads. | Is written in parts of up to 5 MiB, and a part counts in the size and against the limit only once it is written. During a download the size can read lower than what is on disk (a 6.7 MB file can read 0 for its first seconds), and the cache can be over the limit by up to 5 MiB per download. |

On web there is no cache to manage: `getVideoCacheSizeAsync` resolves `0`, `removeFromVideoCacheAsync` resolves `false`, and `clearVideoCacheAsync` and a valid `setVideoCacheSizeAsync` do nothing.

#### After upgrading from v6

v7 does not play files that v6 cached, because it names cached files differently. What happens to them depends on the platform:

- **Android:** v6 (with `cacheSizeMB`) used the same folder, `cacheDir/RNVCache`. Its files stay there and count in `getVideoCacheSizeAsync` and against the size limit until they are evicted as the least recently used. To free the space at once, call `clearVideoCacheAsync()` once after the upgrade: it removes the v6 files too.
- **iOS:** v6 (built with video caching) used `Library/Caches/rct.video.cache`. v7 neither counts nor removes that folder, and `clearVideoCacheAsync()` does not touch it. The system may delete it when the device runs low on storage; to free the space sooner, delete the folder from your app with a file system library, for example `${CachesDirectoryPath}/rct.video.cache` with `react-native-fs`.

### Buffer Config

You can fine‑tune buffering via `bufferConfig` on the `VideoConfig` you pass to `useVideoPlayer`/`VideoPlayer`. This controls how much data is buffered, live latency targets, and iOS network constraints.

Example

```ts
const player = useVideoPlayer({
  uri: 'https://example.com/stream.m3u8',
  bufferConfig: {
    // Android
    minBufferMs: 5000,
    maxBufferMs: 10000,
    // iOS
    preferredForwardBufferDurationMs: 3000,
    // Live (cross‑platform target)
    livePlayback: { targetOffsetMs: 500 },
  },
});
```

#### Android
Properties below are Android‑only. A duration you leave out follows the ones you set: with `minBufferMs: 15000` alone, `maxBufferMs` is `15000` as well. `NaN` and negative durations count as left out. Set durations that contradict each other throw [`player/invalid-buffer-config`](./errors.md).

| Property | Type | Description |
|----------|------|-------------|
| `minBufferMs` | `number` | Minimum media duration the player attempts to keep buffered (ms). Default: 5000. |
| `maxBufferMs` | `number` | Maximum media duration the player attempts to buffer (ms). Default: 10000. |
| `bufferForPlaybackMs` | `number` | Media that must be buffered before playback can start or resume after user action (ms). Default: 1000. |
| `bufferForPlaybackAfterRebufferMs` | `number` | Media that must be buffered to resume after a rebuffer (ms). Default: 2000. |
| `backBufferDurationMs` | `number` | Duration kept behind the current position to allow instant rewind without rebuffer (ms). |
| `bufferingStrategy` | `'default' \| 'disableBuffering' \| 'dependingOnMemory'` | How the player decides whether to keep loading ahead. `disableBuffering` loads only what playback needs to start or resume (the `bufferForPlayback…` durations) and nothing ahead of that, so expect more rebuffering. `dependingOnMemory` behaves like `default` but pauses loading while the app is short on memory. Default: `'default'`. |
| `maxHeapAllocationPercent` | `number` | With `dependingOnMemory`: the share (0 to 1) of the app's heap the buffer may take before loading pauses. Default: 1. |
| `minBufferMemoryReservePercent` | `number` | With `dependingOnMemory`: the share (0 to 1) of the app's heap to keep free; loading pauses when less is free and more than 2 seconds are buffered. Default: 0. |
| `livePlayback.minPlaybackSpeed` | `number` | Minimum playback speed used to maintain target live offset. |
| `livePlayback.maxPlaybackSpeed` | `number` | Maximum playback speed used to catch up to target live offset. |
| `livePlayback.minOffsetMs` | `number` | Minimum allowed live offset (ms). |
| `livePlayback.maxOffsetMs` | `number` | Maximum allowed live offset (ms). |
| `livePlayback.targetOffsetMs` | `number` | Target live offset the player tries to maintain (ms). |

#### iOS
Properties below are iOS-only

| Property | Type | Description |
|----------|------|-------------|
| `preferredForwardBufferDurationMs` | `number` | Preferred duration the player attempts to retain ahead of the playhead (ms). |
| `preferredPeakBitRate` | `number` | Desired limit of network bandwidth for loading the current item (bits per second). |
| `preferredMaximumResolution` | `{ width: number; height: number }` | Preferred maximum video resolution. Android: applied as `maxVideoSize`. |
| `preferredPeakBitRateForExpensiveNetworks` | `number` | Bandwidth limit for expensive networks (e.g., cellular), in bits per second. |
| `preferredMaximumResolutionForExpensiveNetworks` | `{ width: number; height: number }` | Preferred maximum resolution on expensive networks. |
| `automaticallyWaitsToMinimizeStalling` | `boolean` | Whether the player may delay playback to avoid stalling. With `false`, playback starts as soon as `play()` is called and may stall while the buffer fills. iOS only. Default: `true`. |
| `livePlayback.targetOffsetMs` | `number` | Target live offset (ms) the player will try to maintain. |

### Loading Options

These go on the `VideoConfig` next to `uri`. They cover v6 source props that control how the media is loaded.

| Property | Type | Platform | Description |
|----------|------|----------|-------------|
| `minLoadRetryCount` | `number` | Android | How many times a failed load (manifest, segment or media file) is retried before the player reports an error. Default: 3. |
| `disableDisconnectError` | `boolean` | Android | Keep retrying once a second while the device has no connection, instead of reporting an error after `minLoadRetryCount` attempts. Default: `false`. |
| `type` | `string` | Android | The stream type, as a file extension, for a uri that does not show it: `m3u8` (HLS) or `mpd` (DASH). Without it the type is read from the uri. |
| `textTracksAllowChunklessPreparation` | `boolean` | Android | Whether an HLS stream may be prepared from its playlists alone. Set it to `false` when subtitle or audio renditions without a `CODECS` attribute do not show up. Not applied when `externalSubtitles` is set. Default: `true`. |
| `cmcd` | `boolean \| CmcdConfiguration` | Android | Send Common Media Client Data (CTA-5004) with the requests of an HLS or DASH stream. `true` sends the standard keys in the `CMCD` query parameter. An object picks the mode (`'query'` or `'header'`) and adds custom keys per group: `request`, `session`, `object`, `status`. Custom keys need a hyphenated prefix, for example `com.example-tenant`. |

## DRM

Protected content is supported via a plugin. See the full DRM guide: [DRM](./drm.md).

Quick notes:
- Install and enable the official plugin `@react-native-video/drm` and call `enable()` at app startup before creating players.
- Pass DRM configuration on the source using the `drm` property of `VideoConfig` (see the DRM guide for platform specifics and `getLicense` examples).
- If you defer initialization (`initializeOnCreation: false`), be sure to call `await player.initialize()` (or `preload()`) before expecting DRM license acquisition events.