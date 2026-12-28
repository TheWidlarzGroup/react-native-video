---
title: VideoPlayer Class — Full API Reference
sidebar_position: 3
sidebar_label: VideoPlayer
description: Complete API reference for the VideoPlayer class — playback control, properties, buffering, DRM, and lifecycle management.
keywords: [VideoPlayer, API reference, playback control, buffering, player lifecycle, react native video]
---

# VideoPlayer

:::tip When to Use What
- **[`useVideoPlayer`](./use-video-player.md) hook** - Recommended for most cases. Automatically manages player lifecycle (creation, cleanup on unmount, source changes).
- **`VideoPlayer` class** - Use when you need manual lifecycle control, e.g., preloading videos before displaying them, managing multiple players with custom logic, or deferred initialization scenarios.
:::

The `VideoPlayer` class is the primary way to control video playback. It provides methods and properties to manage the video source, playback state, volume, and other aspects of the video.

## Initialization

To use the `VideoPlayer`, you first need to create an instance of it with a video source. By default the native media item is initialized asynchronously right after creation (unless you opt out with `initializeOnCreation: false`).

```typescript
import { VideoPlayer } from 'react-native-video';

// Using a URL string
const player = new VideoPlayer('https://example.com/video.mp4');

// Using a VideoSource object
const playerWithSource = new VideoPlayer({ uri: 'https://example.com/video.mp4' });

// Using a VideoConfig object
const playerWithConfig = new VideoPlayer({
  uri: 'https://example.com/video.mp4',
  // other configurations
});
```

:::warning
When using `VideoPlayer` class directly, you need to manually manage the player lifecycle. Once you no longer need the player, you need to call `release()` method to release the player's native resources. See the [Player Lifecycle](#player-lifecycle) section below for more details.
:::

## Core Functionality

The `VideoPlayer` class offers a comprehensive set of methods and properties to control video playback:

### Playback Control

| Method | Description |
|--------|-------------|
| `play()` | Starts or resumes video playback. |
| `pause()` | Pauses video playback. |
| `seekBy(time: number)` | Seeks the video forward or backward by the specified number of seconds. The result is clamped to the video; `NaN` is ignored. On iOS it throws `player/not-initialized` while the source has no media item yet (before it has loaded); `seekTo()` waits for it instead. |
| `seekTo(time: number)` | Seeks the video to a specific time in seconds. Times out of range, including `±Infinity`, are clamped to the start or the end; `NaN` is ignored. |
| `seekToLiveEdge()` | Seeks a live stream back to the live edge, keeping `bufferConfig.livePlayback.targetOffsetMs`. Does nothing for a source that is not live. See [Live streams](#live-streams). |
| `replaceSourceAsync(source: VideoSource \| VideoConfig \| null)` | Replaces the current video source with a new one. Pass `null` to release the current source without replacing it. |
| `initialize()` | Manually initialize the underlying native player item when `initializeOnCreation` was set to `false`. On iOS a no-op if already initialized. On Android it builds the player again and loads the source from the start, paused. No effect on web. |
| `preload()` | Ensures the media source is set and prepared (buffering started) without starting playback. If not yet initialized it will initialize first. |
| `release()` | Releases the player's native resources. The player is no longer usable after calling this method. **Note:** on iOS and Android `replaceSourceAsync(null)` releases the native player the same way; to play another video, call `replaceSourceAsync(newSource)` on a live player or create a new one. |
| `addEventListener(event, callback)` | Subscribes to a player event and returns a subscription; call `remove()` on it to stop listening. See [Events](./events.md). |
| `getAvailableTextTracks()` | Returns the text tracks of the current source, embedded ones and those from `externalSubtitles`, as `TextTrack[]`. |
| `selectTextTrack(textTrack: TextTrack \| null)` | Shows the given text track, or hides subtitles with `null`. `onTrackChange` reports the change. |
| `getAvailableVideoTracks()` | Returns the video renditions of the current source, best first; empty until the manifest has loaded. See [Video quality](./video-quality.md). |
| `selectVideoTrack(trackId?: string)` | Pins playback to one rendition from `getAvailableVideoTracks()`, or returns to automatic selection with no argument. See [Video quality](./video-quality.md). |
| `getAvailableAudioTracks()` | Returns the alternate audio tracks of the current source (languages, commentary) as `AudioTrack[]`; empty until the source has loaded. See [Audio tracks](./audio-tracks.md). |
| `selectAudioTrack(trackId?: string)` | Plays the audio track with this id from `getAvailableAudioTracks()`, or the default track with no argument. `onAudioTrackChange` reports the change. See [Audio tracks](./audio-tracks.md). |

### Properties

| Property | Access | Type | Description |
|----------|--------|------|-------------|
| `source` | Read-only | `VideoPlayerSource` | Gets the current `VideoPlayerSource` object. |
| `status` | Read-only | `VideoPlayerStatus` | Gets the current status: `idle` (no source loaded), `loading`, `readyToPlay` or `error`. It stays `readyToPlay` after the video has played to the end, and `error` until a source is loaded again. Whether the video is playing is in `isPlaying` and the `onPlaybackStateChange` event. |
| `duration` | Read-only | `number` | Gets the total duration of the video in seconds. Returns `NaN` until metadata is loaded. |
| `volume` | Read/Write | `number` | Gets or sets the player volume (0.0 to 1.0). Values outside are clamped; `NaN` and `±Infinity` are ignored. On iOS and web it is independent of `muted`; on Android it reads `0` while muted, and setting it unmutes. |
| `currentTime` | Read/Write | `number` | Gets or sets the current playback time in seconds. Before the source has loaded it is `NaN` on iOS and `0` on Android and web. Setting it works like `seekTo()`. |
| `currentOffsetFromLive` | Read-only | `number` | How far playback is behind the live edge, in seconds. `NaN` when the source is not live. See [Live streams](#live-streams). |
| `currentLiveTimestamp` | Read-only | `number` | Wall-clock time of the current position in milliseconds since the Unix epoch, like `Date.now()`. `NaN` when the stream does not carry it. See [Live streams](#live-streams). |
| `muted` | Read/Write | `boolean` | Gets or sets whether the video is muted. |
| `loop` | Read/Write | `boolean` | Gets or sets whether the video should loop. |
| `rate` | Read/Write | `number` | Gets or sets the playback rate (e.g., 1.0 for normal speed, 0.5 for half speed, 2.0 for double speed). `0` pauses the video. `NaN` and `±Infinity` are ignored. |
| `mixAudioMode` | Read/Write | `MixAudioMode` | Controls how this player's audio mixes with other audio sources (see [MixAudioMode](../api-reference/type-aliases/MixAudioMode.md)). |
| `ignoreSilentSwitchMode` | Read/Write | `IgnoreSilentSwitchMode` | iOS-only. Determines how audio should behave when the hardware mute (silent) switch is on. |
| `playInBackground` | Read/Write | `boolean` | Whether playback should continue when the app goes to the background. |
| `playWhenInactive` | Read/Write | `boolean` | iOS-only. Whether playback should continue when the app is inactive (e.g., while Control Center is open). |
| `allowsExternalPlayback` | Read/Write | `boolean` | iOS-only. Whether the video can be sent to an AirPlay device. Defaults to `true`. With `false` the video stays on the device. |
| `usesExternalPlaybackWhileExternalScreenIsActive` | Read/Write | `boolean` | iOS-only. While the screen is mirrored to a TV (AirPlay or cable), play the video full screen on the TV instead of inside the mirrored app. Defaults to `false`. Has no effect while `allowsExternalPlayback` is `false`. |
| `audioOutput` | Read/Write | `'speaker' \| 'earpiece'` | Where the audio plays on a phone. `'earpiece'` uses the receiver, as in a phone call. Defaults to `'speaker'`. On iOS `'earpiece'` is ignored while any `VideoView` has `pictureInPicture` on, also before Picture in Picture starts, and while any player uses `playInBackground` or `showNotificationControls`. On Android, add the `MODIFY_AUDIO_SETTINGS` permission to your manifest so the player can switch the audio mode; the app's audio mode is then set to communication, as in a call, as long as any player has `'earpiece'`, also a paused one. No effect on web. |
| `progressUpdateInterval` | Read/Write | `number` | Time between two `onProgress` events in milliseconds. Defaults to `250` on Android and web and `500` on iOS. On web the browser limits it to about 250 ms at best. A value that is not a finite number above 0 is ignored, and one above 1e12 ms is cut to it. |
| `isPlaying` | Read-only | `boolean` | Returns `true` if the video is currently playing. |
| `selectedTrack` | Read-only | `TextTrack \| undefined` | Currently selected text track, or `undefined` when no track is selected. |
| `selectedVideoTrackId` | Read-only | `string \| undefined` | The id passed to the last `selectVideoTrack()` call, or `undefined` while selection is automatic. |
| `selectedAudioTrackId` | Read-only | `string \| undefined` | The id of the audio track that plays: the one passed to `selectAudioTrack()`, or the default track. `undefined` until the source's audio tracks are known. |
| `showNotificationControls` | Read/Write | `boolean` | Shows playback controls on the lock screen and in Control Center (iOS), in the media notification (Android) and through the Media Session API (web), with the `metadata` of the source. On Android, `playInBackground: true` shows the notification as well, because background playback runs in a foreground service that needs one. Default: `false`. |
| `disableAudioSessionManagement` | Read/Write | `boolean` | iOS-only. When `true`, this player does not configure or activate the `AVAudioSession`, so another library (for example an audio recorder) can manage it. To switch it off for every player, use [`setAudioSessionManagementDisabled`](./video-player.md#audio-session). Default: `false`. |

### Error Handling

Errors are delivered through the `onError` event: subscribe with `player.addEventListener('onError', (error) => …)` or the [`useEvent`](./events.md#using-the-useevent-hook) hook. The callback receives a `VideoRuntimeError` with a `code` and a `message`. Every code is listed in [Errors](./errors.md).

### Source configuration

`new VideoPlayer()`, `useVideoPlayer()` and `replaceSourceAsync()` take either a source (a URL string or a `require()`d asset) or a `VideoConfig` object:

| Field | Type | Platforms | Description |
|-------|------|-----------|-------------|
| `uri` | `string \| number` | all | The video: a URL, a local file path, or a `require()`d asset. Required. |
| `headers` | `Record<string, string>` | iOS, Android | HTTP headers sent with every request for the video. On iOS they are also used for the default FairPlay license request (see [DRM](./drm.md)). |
| `drm` | `DrmParams` | iOS, Android | DRM configuration; needs the DRM plugin. See [DRM](./drm.md). |
| `bufferConfig` | `BufferConfig` | iOS, Android | Buffering and network limits. See [Buffer Config](#buffer-config). |
| `metadata` | `CustomVideoMetadata` | all | Information shown by the system with `showNotificationControls` (on web through the Media Session API): `title`, `subtitle`, `description`, `artist` and `imageUri` (artwork URL). |
| `externalSubtitles` | `ExternalSubtitle[]` | all | Subtitle files loaded next to the video. Each entry has `uri`, `label`, `type` (`'vtt'`, `'srt'`, `'ssa'`, `'ass'` or `'auto'`, from the file extension) and optional `language` (ISO 639-1 or 639-2, default `'und'`). On iOS only WebVTT (`.vtt`) is supported, and the player may replace `label`. On web the browser loads the file, and browsers support only WebVTT. |
| `initializeOnCreation` | `boolean` | all | Whether the native player item is created right away. Default: `true`. On web `false` does not delay loading. See [Deferred Initialization](#deferred-initialization-advanced). |

```tsx
import { useVideoPlayer } from 'react-native-video';

const player = useVideoPlayer({
  uri: 'https://example.com/video.m3u8',
  headers: { Authorization: 'Bearer <token>' },
  metadata: {
    title: 'Big Buck Bunny',
    artist: 'Blender Foundation',
    imageUri: 'https://example.com/poster.jpg',
  },
  externalSubtitles: [
    { uri: 'https://example.com/subtitles_en.vtt', label: 'English', type: 'vtt', language: 'en' },
  ],
}, (instance) => {
  instance.showNotificationControls = true;
});
```

`player.source.getAssetInformationAsync()` reads information about the video from the source without playing it: `width`, `height`, `duration` (seconds, `-1` if unknown), `bitrate` (bits per second), `fileSize` (bytes, `-1` if unknown), `isHDR`, `isLive` and `orientation`. On iOS `bitrate` is that of the video track, or for HLS the `BANDWIDTH` of the first variant; on Android it is that of the whole file, and on web it is `NaN`.

### Audio

`mixAudioMode` controls how the player's audio coexists with other audio:

| Value | Description |
|-------|-------------|
| `'auto'` | Default. On iOS other audio stops, as with `'doNotMix'`. On Android other apps lower their volume, as with `'duckOthers'`. |
| `'mixWithOthers'` | Plays together with other audio. On Android the player takes no audio focus, so other apps do not pause it either. |
| `'doNotMix'` | Other audio stops while this player plays. |
| `'duckOthers'` | Other audio keeps playing at a lower volume. |

On Android the player takes audio focus when playback starts and gives it up on pause, at the end and when it goes idle. A buffering player keeps it, and a muted player does not take it. When another app takes the focus, the player pauses; when the other app only asks for ducking, the player plays on at half volume, or pauses with `'doNotMix'`. [`onAudioFocusChange`](./events.md) reports the loss with `false` and, after a loss for a moment such as a ringing call, the focus coming back with `true`; the player stays paused, so call `play()` there to resume. With several players playing, `'doNotMix'` wins over `'duckOthers'` and `'duckOthers'` over `'auto'`, and a single player with `'mixWithOthers'` makes all of them play without focus.

`ignoreSilentSwitchMode` (iOS only) decides what happens when the hardware silent switch is on:

| Value | Description |
|-------|-------------|
| `'auto'` | The default behavior of the player. Default. |
| `'ignore'` | Plays sound even with the silent switch on. |
| `'obey'` | Stays silent while the silent switch is on. |

#### Audio session

On iOS the library configures and activates the `AVAudioSession` for its players. When the user pauses with the app in front, it deactivates the session about one second later, so other apps can resume their audio. It keeps the session while lock screen controls or picture-in-picture are active, while the app is in the background, and after a pause the library made itself. When another library needs the session, for example to record audio, switch this off for one player with `player.disableAudioSessionManagement = true`, or for every player with `setAudioSessionManagementDisabled`:

```tsx
import { setAudioSessionManagementDisabled } from 'react-native-video';

// Before recording with another library
setAudioSessionManagementDisabled(true);

// After recording
setAudioSessionManagementDisabled(false);
```

On Android and web `setAudioSessionManagementDisabled` does nothing (in development it logs a warning).

### Start Position

Set `startPosition` (in **milliseconds**) on the `VideoConfig` to start playback of that source at a given position instead of at the beginning. It is applied whenever the source is loaded: on creation, by `initialize()` / `preload()`, and by `replaceSourceAsync()`. A value that is not greater than `0` is ignored.

```typescript
const player = new VideoPlayer({
  uri: 'https://example.com/video.mp4',
  startPosition: 30_000, // start 30 seconds in
});
```

:::note
`startPosition` uses milliseconds, like in v6, while `currentTime`, `seekTo()` and `seekBy()` use seconds. No `onSeek` event is emitted for it on iOS and Android. For live streams the position is relative to the start of the seekable window, so prefer `bufferConfig.livePlayback` there.
:::

### Playing Only a Part of the Video

Set `cropStart` and/or `cropEnd` (in **milliseconds** from the beginning of the source) on the `VideoConfig` to play only a part of it. Available on iOS and Android.

```typescript
const player = new VideoPlayer({
  uri: 'https://example.com/video.mp4',
  cropStart: 36_000,
  cropEnd: 48_500, // plays 12.5 seconds of the video
});
```

The player treats that part as the whole video: `currentTime` is `0` at `cropStart`, `duration` is the length of the part, `seekTo()` and `seekBy()` move inside it, `onEnd` is emitted at `cropEnd`, and `loop` restarts from `cropStart`. `startPosition` counts from `cropStart`.

:::note
A `cropStart` that is not greater than `0` and a `cropEnd` that is not greater than `cropStart` are ignored, as are `NaN` and `Infinity`. A seek past `cropEnd` stops at `cropEnd`. Cropping is not supported for live streams. On iOS the scrubber of the native controls still shows the whole video. On the web both options are ignored.
:::

### Live streams

A live stream starts `bufferConfig.livePlayback.targetOffsetMs` behind the live edge (see [Buffer Config](#buffer-config)). Three members tell where playback is and bring it back:

```tsx
const player = useVideoPlayer({
  uri: 'https://example.com/live/index.m3u8',
  bufferConfig: { livePlayback: { targetOffsetMs: 6000 } },
});

// For example in onProgress, or behind a "LIVE" badge:
const behindLive = player.currentOffsetFromLive > 10; // seconds
const shownAt = new Date(player.currentLiveTimestamp); // wall clock of the frame on screen

// The "LIVE" button:
player.seekToLiveEdge();
```

- `currentOffsetFromLive` grows while the player is paused or buffering, and drops back after `seekToLiveEdge()`.
- `currentLiveTimestamp` comes from `EXT-X-PROGRAM-DATE-TIME` in HLS and from the manifest's availability start time in DASH. Streams without it give `NaN`.
- When the stream carries that time, `currentOffsetFromLive` is the distance between the wall clock and the frame on screen, on every platform. Without it, iOS and web measure from the end of the seekable range and Android reports `NaN`.
- `seekToLiveEdge()` emits `onSeek` with the new `currentTime`. For a live stream that time is not the same on both platforms: on Android it counts from the start of the window, which moves as the window slides, and on iOS it is the time on the player item's timeline, which keeps growing. To tell how far behind live playback is, use `currentOffsetFromLive`.
- For a source that is not live, both properties are `NaN` and `seekToLiveEdge()` does nothing.
- On web, `seekToLiveEdge()` uses the element's seekable range, and `currentLiveTimestamp` is only available in Safari, so other browsers measure `currentOffsetFromLive` from the end of the seekable range.

### Buffer Config

You can fine‑tune buffering via `bufferConfig` on the `VideoConfig` you pass to `useVideoPlayer`/`VideoPlayer`. This controls how much data is buffered, live latency targets, and iOS network constraints.

Example

```ts
const player = new VideoPlayer({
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
| `preferredPeakBitRate` | `number` | Desired limit of network bandwidth for loading the current item (bits per second), on Android as well. `0` is no limit. |
| `preferredMaximumResolution` | `{ width: number; height: number }` | Preferred maximum video resolution. Android: applied as `maxVideoSize`. A width and height of `0` is no limit. |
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

## Player Lifecycle

Understanding the lifecycle of the `VideoPlayer` is crucial for managing resources effectively and ensuring a smooth user experience.

### Creation and Initialization

1. **Instantiation**: A `VideoPlayer` instance is created by calling its constructor with a video source (URL, `VideoSource`, or `VideoConfig`).
    ```typescript
    const player = new VideoPlayer('https://example.com/video.mp4');
    ```
2. **Native Player Allocation**: A lightweight native player object is allocated immediately.
3. **Asset Initialization**: By default (unless you opt out) the underlying media item is prepared **asynchronously right after creation**. You can control this with `initializeOnCreation` inside `VideoConfig`.

#### Deferred Initialization (Advanced)

If you pass a `VideoConfig` with `{ initializeOnCreation: false }`, the player will skip preparing the media item automatically. This is useful when:

- You need to batch‑create many players without incurring immediate decoding / network cost
- You want to attach event handlers before any network requests happen
- You want explicit control over when buffering begins (e.g. on user interaction)

To initialize later, call:
```ts
await player.initialize();
// or preload if you also want it prepared & ready
await player.preload();
```

#### Initialization Methods Comparison

| Method | When to use | What it does |
|--------|-------------|--------------|
| `initialize()` | You deferred initialization and now want to create the native player item / media source | Creates & attaches the underlying player item / media source without starting playback |
| `preload()` | You want the player item prepared (buffering kicked off) ahead of an upcoming `play()` call | Ensures the media source is set and prepared; resolves once the item is set up (iOS) or the source has loaded (Android), or at once if it is already loading or loaded |
| Implicit (default) | `initializeOnCreation` not set or `true` | Automatically schedules initialization after JS construction |

:::info
By default, the player initializes automatically after construction. If you need to defer initialization, set `initializeOnCreation: false` in the config. You can then call `player.initialize()` or `player.preload()` later to start the player.
:::

### Playing a Video

1.  **Loading**: When the player (auto) initializes, `preload()` is called, or after `replaceSourceAsync()`, the player starts loading the video metadata and buffering content.
    -   `onLoadStart`: Fired when the video starts loading.
    -   `onLoad`: Fired when the video metadata is loaded and the player is ready to play (duration, dimensions, etc., are available).
    -   `onBuffer`: Fired when buffering starts or ends.
2.  **Playback**: Once enough data is buffered, playback begins.
    -   `onPlaybackStateChange`: Fired when the playback state changes (e.g., from `buffering` to `playing`).
    -   `onProgress`: Fired periodically with the current playback time.
    -   `onReadyToDisplay`: Fired when the first frame is ready to be displayed.

### Controlling Playback

-   `pause()`: Pauses playback. `isPlaying` becomes `false`; `status` does not change.
-   `seekTo(time)`, `seekBy(time)`: Changes the current playback position. `onSeek` is fired when the seek operation completes.
-   `set volume(value)`, `set muted(value)`, `set loop(value)`, `set rate(value)`: Modify player properties. Corresponding events like `onVolumeChange` or `onPlaybackRateChange` might be fired. `onVolumeChange` is fired only when `volume` or `muted` changes, so read `player.volume` and `player.muted` for the starting values.

### Changing Source

-   `replaceSourceAsync(newSource)`: This method allows you to change the video source dynamically.
    1.  The current native player resources associated with the old source are released (similar to `release()` but specifically for the source).
    2.  A new native player instance (or reconfigured existing one) is prepared for the `newSource`.
    3.  The loading lifecycle events (`onLoadStart`, `onLoad`, etc.) will fire for the new source.
-   `replaceSourceAsync(null)`: Unloads the current video and releases its resources without loading a new one. On iOS and Android this releases the native player, exactly like `release()`: a later `replaceSourceAsync(newSource)` rejects with `player/cancelled` (also reported to `onError`), and no native events are delivered. On web it only unloads the media, and the player can load a new source later.

### Releasing Resources

-   `replaceSourceAsync(newSource)` is the way to switch videos on one player: the old source's resources are released and the new one loads.
-   `release()` frees the native player; the instance is unusable afterwards. `useVideoPlayer` calls it for you on unmount, so call it yourself only on players you created with `new VideoPlayer(...)`.
-   On iOS and Android a player that nothing refers to any more (no JavaScript reference, no mounted `VideoView`, no background playback or notification controls) is released when JavaScript collects it, so it goes silent then. Keep a reference to a player that plays on its own, and call `release()` when you are done with it.
-   `replaceSourceAsync(null)` releases the native player too (iOS and Android). It differs from `release()` only in that the JS object keeps answering (`status` reads `idle`) instead of throwing. There is no way to "park" a player without a source and load into it later: create a new one when it is needed again.

:::danger
After calling `release()`, the player instance becomes unusable. On iOS and Android calls to its methods and property access throw `player/released` once the native player is gone, up to 5 seconds later; until then they may still be accepted. On web they do not throw: the video stops and unloads, and later calls do nothing.
:::

### Error Handling

-   The `onError` callback, if provided, will be called when a `VideoRuntimeError` occurs. This allows you to handle issues like network errors, invalid source, or platform-specific playback problems.
-   Synchronous methods (`play()`, `pause()`, `seekTo()`, `seekBy()`, `selectTextTrack()`, …) throw the `VideoRuntimeError` when no `onError` listener is attached, and deliver it to `onError` instead of throwing when one is.
-   Asynchronous methods (`initialize()`, `preload()`, `replaceSourceAsync()`) reject their promise with the `VideoRuntimeError` (or with the raw error when native reports no error code). With an `onError` listener attached, the error is delivered to `onError` as well. Wrap these calls in `try/catch` (or attach `.catch`) so a failed load does not surface as an unhandled promise rejection.
-   A load superseded by a newer `initialize()`/`preload()`/`replaceSourceAsync()` call rejects with `player/cancelled` (or `source/cancelled`). This is not a failure, so it is not reported to `onError`. The same code after the native player was released (for example by `replaceSourceAsync(null)`) is a failure and does reach `onError`.
-   A load is superseded when the newer call comes before it has finished: on iOS before the new item is set up on the player, on Android before the source has loaded (`onLoad`). These are also the moments the promises resolve. On Android a playback failure while the source loads is reported once, through `onError`, and the load's promise resolves.
-   On Android a load from a server that accepts the connection and never answers stays pending: React Native's HTTP client has no timeouts, so no error comes. A newer load or `release()` rejects it. Set your own timeout if you wait for the promise.
-   These rules describe the iOS and Android players. The web player has its own implementation: it reports failures through `onError` with `web/*` codes (see [Web support](../fundamentals/web-support.mdx)).

### Using with Hooks (`useVideoPlayer`)

The `useVideoPlayer` hook simplifies managing the `VideoPlayer` lifecycle within React components.

```typescript
import { useVideoPlayer, VideoView } from 'react-native-video';

const MyComponent = () => {
  const player = useVideoPlayer('https://example.com/video.mp4', (playerInstance) => {
    // Optional setup function: configure the player instance after creation
    playerInstance.loop = true;
    playerInstance.play();
  });

  // ... use player ...

  return <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} />;
};
```

-   **Automatic Creation**: `useVideoPlayer` creates a `VideoPlayer` instance when the component mounts or when the source dependency changes.
-   **Automatic Cleanup**: It automatically cleanup resources when the component unmounts or before recreating the player due to a source change. This prevents resource leaks.
-   **Dependency Management**: If the `source` prop passed to `useVideoPlayer` changes, the hook will clean up the old player instance and create a new one with the new source.

:::tip
Using `useVideoPlayer` is the recommended way to manage `VideoPlayer` instances in functional components to ensure proper lifecycle management and resource cleanup. It will also respect `initializeOnCreation` (defaults to `true`). If you need deferred initialization with the hook:

```tsx
const player = useVideoPlayer({
    uri: 'https://example.com/video.mp4',
    initializeOnCreation: false,
}, (instance) => {
    // Attach listeners first
    instance.addEventListener('onLoad', () => console.log('Loaded'));
});

// Later (e.g. on user tap)
await player.initialize(); // or player.preload()
player.play();
```
:::
