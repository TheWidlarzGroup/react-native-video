# v7 — events

Events are **subscriptions on the player**, not JSX props. Two ways:

```tsx
// 1) hook — auto-removed on unmount (recommended)
useEvent(player, 'onProgress', ({ currentTime }) => {});

// 2) imperative — returns { remove() }
const sub = player.addEventListener('onEnd', () => {});
// later: sub.remove();
```

## Player events + payloads

| Event | Payload | Notes |
|---|---|---|
| `onLoad` | `{ currentTime, duration, width, height, orientation }` | Once per source: duration and size known. Comes before the status `readyToPlay` and before `onReadyToDisplay` (which come in either order), so hide a spinner on the status or `onBuffer`, not on `onLoad`. Up to `7.0.0-rc.0` Android sends `readyToPlay` just before it, and iOS can send `onReadyToDisplay` before it (HLS). |
| `onLoadStart` | `{ sourceType: 'local'\|'network', source }` | |
| `onProgress` | `{ currentTime, bufferDuration }` | Seconds. |
| `onPlaybackStateChange` | `{ isPlaying, isBuffering }` | |
| `onPlaybackRateChange` | `rate: number` | |
| `onBuffer` | `buffering: boolean` | |
| `onSeek` | `seekTime: number` | |
| `onVolumeChange` | `{ volume, muted }` | |
| `onEnd` | — | Reached the end. |
| `onReadyToDisplay` | — | First frame ready, after `onLoad`. |
| `onStatusChange` | `status: 'idle'\|'loading'\|'readyToPlay'\|'error'` | Only on a change. Each load goes `loading` (right after `onLoadStart`) → `onLoad` → `readyToPlay`; `replaceSourceAsync(null)` gives `idle`. At the end of the video web reports `idle`, iOS/Android stay `readyToPlay`. Use `isPlaying` / `onPlaybackStateChange` for playing vs paused. |
| `onError` | `error: VideoRuntimeError` | If you subscribe, errors from the synchronous methods (`play`, `pause`, `seekTo`, `seekBy`, `selectTextTrack`, …) are delivered here instead of thrown. The async methods (`initialize`, `preload`, `replaceSourceAsync`) deliver here **and** reject their promise, so always `await` them in a `try/catch`. A load superseded by a newer one rejects with `player/cancelled` / `source/cancelled` and does **not** reach `onError` (the same code after the player was released does). These throw/reject rules are for iOS/Android; web reports failures only through `onError` with `web/*` codes. Also fires when the source fails to load asynchronously (e.g. HTTP 404) or playback fails, with code `player/playback-failed` on iOS/Android and a `web/*` code on web (`web/aborted`, `web/network`, `web/decode`, `web/unsupported-source`); `onStatusChange('error')` fires as well. Always handle it. |
| `onTimedMetadata` | `{ metadata: { value, identifier }[] }` | iOS, Android and web (on web: the cues of the browser's `metadata` text tracks, which are not listed with the subtitles). iOS reports only items with a text value (no event for binary ID3 frames such as `PRIV`); Android sends those with an empty `value`. |
| `onTextTrackDataChanged` | `string[]` | Currently displayed subtitle text; `[]` when it goes away. |
| `onTrackChange` | `TextTrack \| null` | Selected text track changed. |
| `onAudioTrackChange` | `{ availableTracks, selectedTrackId? }` | The audio tracks became known, or the selection changed. |
| `onVideoTrackChange` | `{ availableTracks, selectedTrackId?, activeTrackId? }` | The renditions became known, or the selected or the playing one changed. |
| `onBandwidthUpdate` | `{ bitrate, width?, height? }` | Android: estimated bandwidth, with the size of the video. iOS: declared bitrate of the rendition. |
| `onControlsVisibleChange` | `visible: boolean` | Android only, after `7.0.0-rc.0`. The native controls appeared or are gone. |
| `onAudioBecomingNoisy` | — | In the types (Android), but not emitted yet. |
| `onAudioFocusChange` | `hasAudioFocus: boolean` | Android, iOS. Not with `mixAudioMode: 'mixWithOthers'` on Android. |
| `onExternalPlaybackChange` | `active: boolean` | iOS (AirPlay). |

## View events (on `<VideoView>` or its ref)

`onFullscreenChange(boolean)`, `onPictureInPictureChange(boolean)`, `willEnterFullscreen`, `willExitFullscreen`, `willEnterPictureInPicture`, `willExitPictureInPicture`. See `pip-fullscreen-controls.md`.

```tsx
<VideoView player={player} onFullscreenChange={(full) => {}} />
```

> Error handling: subscribing to `onError` switches the synchronous methods from "throw" to "callback" mode — wire it up so playback errors don't crash. `initialize()`, `preload()` and `replaceSourceAsync()` still reject on failure (with the same `VideoRuntimeError`), so `await` them in a `try/catch`.

> **Retry on error:** on `onError`, reload the source — `player.replaceSourceAsync(currentSource)` (or remount via a `key`) — with your own backoff and a retry button.
