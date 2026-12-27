# Migrating v6 → v7

v7 replaces the `<Video>` component with a player object (`useVideoPlayer`) and a view (`VideoView`). This is a rewrite of every file that uses the library, not a version bump. This file has the procedure to follow and a table for **every** v6 prop, source field, event, ref method and type. Don't migrate from memory: look each name up here.

## Contents
- Procedure: gate, inventory, rewrite, check, report
- Behavior changes to check in every file
- Recipes (paused, source, style, tracks, fullscreen, wrapper components)
- Tables: Props · Source · Events · Ref methods · Types and enums · Build configuration

## Procedure

Work through the steps in order. Don't skip the report: a name that silently disappears is the most common migration bug.

### 1. Check that the app can migrate

Stop and tell the user (no code changes) if any of these is true. v6 is still maintained, staying on it is a valid result.

| Check | How | Stop when |
|---|---|---|
| React Native | `react-native` in `package.json` | below **0.84** (upgrade React Native first) |
| Architecture | `newArchEnabled=false`, `RCT_NEW_ARCH_ENABLED=0` | the app needs the Old Architecture |
| Platform minimums | iOS target, `minSdkVersion`, Xcode | below iOS 15.1 / API 24 / Xcode 16.4 |
| Ads | `grep -rnE -e adTagUrl -e adLanguage -e onReceiveAdEvent -e '\bad: *\{' -e GoogleIMA -e useExoplayerIMA -e enableADSExtension --exclude-dir=node_modules --exclude-dir=Pods .` | any hit (v7 has client-side ads: `ads`, see `v7/ads.md`) |
| TV, visionOS, Windows | `react-native-tvos`, `Platform.isTV`, `focusable`, visionOS/Windows targets | any of these targets is shipped |
| Streams v7 can't play | `rtsp://`, SmoothStreaming (`.ism`), TTML subtitles | any is used |
| `save()`, `localSourceEncryptionKeyScheme`, `filter`, `chapters` | grep | the feature can't be dropped: ask the user |

Migrate the whole app at once: v6 and v7 can't be installed side by side.

### 2. Take the inventory

1. Start from a clean git tree and note the current `npx tsc --noEmit` errors, so you can tell old errors from new ones.
2. List the files: `grep -rlE "['\"]react-native-video(/[^'\"]*)?['\"]" --include='*.ts' --include='*.tsx' --include='*.js' --include='*.jsx' .` (without `node_modules`). Include wrapper components and the files that use *them*.
3. For each file write down every prop, source field, event, ref method and imported type it uses. Spread props (`{...props}`) and objects built elsewhere (a `source` from an API, a `textTracks` constant) count too.
4. Look up each name in the tables below. The result is a checklist: name → v7 target, or "no v7 equivalent".

### 3. Install v7 and check what it has

```bash
npm install react-native-video@next react-native-nitro-modules
npm install @react-native-video/drm@next    # only if the app uses DRM
```

Names marked **†** are not in `7.0.0-beta.15`; they come with `7.0.0-rc.0`. The installed types decide: `grep -rn "progressUpdateInterval" node_modules/react-native-video/lib/typescript`. If a name is not there, treat it as "no v7 equivalent" and put it in the report. Never invent a name, and never silence an error with `any`, a cast or `@ts-ignore`.

### 4. Rewrite file by file

Order: app entry (DRM `enable()`), shared wrapper components, then screens. In each file:

1. `source` → the config argument of `useVideoPlayer` (the Source table).
2. Props that are constant → the `setup` callback (or an effect above the one that calls `play()`, see "Setup callback" below). Props driven by state → a `useEffect` (see Recipes).
3. Event props → `useEvent(player, …)`; fullscreen and Picture-in-Picture events stay props, on `VideoView`.
4. View props and the ref → `VideoView` and `VideoViewRef`.
5. Ref methods → the player, or the view ref.
6. Types and enums (the Types table). Remove imports that no longer exist.
7. Run `tsc`, then go through "Behavior changes" below for this file.

### 5. Check the whole app

- `npx tsc --noEmit` shows no new errors.
- Nothing from v6 is left: `grep -rnE "<Video[ />]|VideoRef\b|ResizeMode\.|DRMType\.|SelectedTrackType\.|onReadyForDisplay|onPlaybackStateChanged|presentFullscreenPlayer"` in the files of the inventory.
- Every line of the inventory has a v7 line in the code, or is in the report.
- Native setup: the Build configuration table, `pod install`, a Debug and a Release build.
- Play it on iOS **and** Android: start, pause, seek, source change, background, fullscreen, error.

### 6. Report

Finish with a report to the user: (1) the files changed, (2) the behavior changes that apply to this app, (3) **what could not be carried over**: name, file and line, what it did, and the options (drop it, do it another way, stay on v6), (4) what you did not check (devices, DRM, AirPlay, …).

## Behavior changes to check in every file

| What | v6 | v7 |
|---|---|---|
| Autoplay | Plays once loaded unless `paused` is set. | Stays paused until `player.play()`. A `<Video>` without `paused` needs `play()` in the setup callback. |
| No source | `source` may be `undefined` or an empty object. | `useVideoPlayer` needs a source with a `uri`; an empty one throws. Render the player component only when there is one. |
| Changing the source | Change the prop. | A changed argument (compared with `JSON.stringify`) gives a **new player**, and setup runs again. `player.replaceSourceAsync(source)` keeps the player. `replaceSourceAsync(null)` releases it: don't use it as "stop". |
| Values that change during playback | `maxBitRate` and `bufferConfig` can change on a playing video. | They are part of the config, so a value that follows state (a smaller buffer for inactive feed items) makes a new player and loads the video again. Keep the config constant; to limit the quality of a live player use `selectVideoTrack()`. |
| Setup callback | - | It runs when the load starts, which can be **after** the first effects. Set what must be in place before playback (`mixAudioMode`, `ignoreSilentSwitchMode`, …) where you call `play()`: both in setup, or both in effects, in that order. |
| Functions in the source | Read again on every change. | `JSON.stringify` drops functions, so a new `getLicense` alone doesn't give a new player and the first one stays in use. Read changing values (a token) from a ref, or make something serializable in the config change too. |
| Errors | Only `onError`. | `play()`, `pause()`, `seekTo()`, … **throw** when the player has no `onError` listener. Add `useEvent(player, 'onError', …)` to every player. `replaceSourceAsync()`, `preload()` and `initialize()` also reject: handle the promise. |
| `rate` on iOS | Doesn't start a paused video. | Setting `player.rate` above 0 starts playback. Set it only together with `play()`. |
| End of a looped video | `onEnd` on every pass on iOS, usually only on the first one on Android. | `onEnd` on every pass on iOS, never on Android. |
| Event payloads | Always an object. | Often a plain value (the Events table). |
| Text of an error | `e.error.errorString`, `e.error.localizedDescription` | `error.message`; compare `error.code`. |
| Android buffer | `minBufferMs` and `maxBufferMs` default to 50000. | 5000 and 10000. Set `bufferConfig` if the app relied on the larger buffer. |
| Android audio focus | Other apps pause. | `mixAudioMode: 'auto'` lowers their volume instead; `'doNotMix'` pauses them as in v6. (Up to `7.0.0-beta.15` no focus is taken.) |
| `onProgress` interval | 250 ms | 250 ms on Android and web, 500 ms on iOS; `player.progressUpdateInterval` †. |
| `playableDuration` | Position the buffer reaches. | `bufferDuration` is seconds ahead: the old value is `currentTime + bufferDuration`. |
| `fullscreen`, `pictureInPicture` state | Props and events. | Methods on the view ref, which can throw. `VideoView`'s `pictureInPicture` prop only shows the button. |
| Units | Positions in seconds, options in ms. | The same, except `preferredForwardBufferDuration` (seconds) → `preferredForwardBufferDurationMs`. |

## Recipes

**`paused` and `rate` driven by state** (for a player that starts on its own, `play()` in the setup callback is enough):

```tsx
const player = useVideoPlayer({ uri }, (p) => { p.loop = true; });
useEffect(() => {
  if (paused) player.pause();
  else { player.rate = rate; player.play(); }   // rate only together with play(); on iOS 15 play() resets it to 1, so set it again after
}, [player, paused, rate]);                     // player: a new source gives a new player
```

**Other props driven by state** (`muted`, `volume`, `repeat`, …): one effect per value with `player` in its dependencies, so it is applied to a new player too. On Android setting `volume` unmutes, so put `volume` and `muted` in one effect, in this order: `player.volume = volume; player.muted = muted;`.

**No source yet:** split the component: `return uri ? <Player uri={uri} /> : null`, with `useVideoPlayer` inside `Player`. A v6 `key={uri}` on `<Video>` is not needed for a reload, but it is harmless on `Player`.

**`style`:** `VideoView` takes one style object. `style={[a, b]}` → `style={StyleSheet.flatten([a, b])}`.

**`fullscreen` prop:** `useEffect(() => { fullscreen ? ref.current?.enterFullscreen() : ref.current?.exitFullscreen(); }, [fullscreen])` (skip the first run when it is `false`), plus `onFullscreenChange` to keep the state in sync.

**`selectedTextTrack` / `selectedAudioTrack` / `selectedVideoTrack`:** v7 selects from the list of the current source. Keep the v6 `{ type, value }` as your own state and resolve it:

```tsx
useEvent(player, 'onLoad', () => {
  const tracks = player.getAvailableTextTracks();
  if (selected.type === 'disabled') player.selectTextTrack(null);
  else if (selected.type === 'language') player.selectTextTrack(tracks.find((t) => t.language === selected.value) ?? null);
  else if (selected.type === 'title') player.selectTextTrack(tracks.find((t) => t.label === selected.value) ?? null);
  else if (selected.type === 'index') player.selectTextTrack(tracks[Number(selected.value)] ?? null);
  // 'system': select nothing, the player's default stays
});
```

Audio is the same with `onAudioTrackChange`, `getAvailableAudioTracks()` and `selectAudioTrack(id)`; video with `onVideoTrackChange`, `getAvailableVideoTracks()` and `selectVideoTrack(id)` (`resolution` → match `height`, or the closest lower one as v6 did on Android; `index` → find the rendition again by `height`, the v7 list is best first; `auto` → `undefined`). `disabled` exists only for text tracks. Selecting later (from a menu) is a direct call.

**Wrapper components** that forward v6 props and a `VideoRef`: keep the wrapper's own props, call `useEvent(player, 'onEnd', () => onEnd?.())` for optional callbacks (hooks can't be conditional), and replace the forwarded ref with `useImperativeHandle` exposing the methods the callers really use.

**Feeds:** one component per item with its own `useVideoPlayer`, `active` in an effect (`play()` / `pause()`), mounted only near the viewport. See `shared/video-feeds.md`.

## How to read the tables

**Where** says what the v7 name belongs to: `player` (set it in the setup callback or later), `config` (the object passed to `useVideoPlayer`), `view` (a prop of `VideoView`), `ref` (`VideoViewRef`), `player event` (`useEvent(player, …)`), `view event` (a prop of `VideoView`), `export` (an import), `plugin` (the Expo config plugin). `-` means there is no v7 equivalent: put it in the report. **†** means not in `7.0.0-beta.15` (added in `7.0.0-rc.0`).

## Props

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `source` | config | `uri` | `useVideoPlayer({ uri, … })`, `useVideoPlayer(url)` or `useVideoPlayer(require('./a.mp4'))`. There is no `source` key. See Source. |
| `paused` | player | `play()` `pause()` | Read it with `player.isPlaying`. See Recipes. |
| `muted` | player | `muted` | |
| `volume` | player | `volume` | On Android it reads 0 while muted, and setting it unmutes (see Recipes). |
| `rate` | player | `rate` | Starts playback on iOS, see Behavior changes. |
| `repeat` | player | `loop` | `onEnd` differs, see Behavior changes. |
| `ignoreSilentSwitch` | player | `ignoreSilentSwitchMode` | iOS. `'inherit'` → `'auto'`; `'ignore'` and `'obey'` unchanged. |
| `mixWithOthers` | player | `mixAudioMode` | `'inherit'` → `'auto'`, `'mix'` → `'mixWithOthers'`, `'duck'` → `'duckOthers'`. v6: iOS only, v7: Android too. |
| `disableFocus` | player | `mixAudioMode` | `'mixWithOthers'`, only on Android (`Platform.OS`): on iOS it would change the audio session. |
| `playInBackground` | player | `playInBackground` | |
| `playWhenInactive` | player | `playWhenInactive` | iOS. |
| `showNotificationControls` | player | `showNotificationControls` | Set `metadata` in the config. |
| `audioOutput` | player | `audioOutput` | † Android: `'earpiece'` needs `MODIFY_AUDIO_SETTINGS`. |
| `allowsExternalPlayback` | player | `allowsExternalPlayback` | † iOS. |
| `progressUpdateInterval` | player | `progressUpdateInterval` | † Milliseconds. Set it when the app relied on v6's 250 ms on iOS. |
| `disableAudioSessionManagement` | player | `disableAudioSessionManagement` | iOS. Globally: the exported `setAudioSessionManagementDisabled(true)`. |
| `selectedTextTrack` | player | `selectTextTrack()` | A track from `getAvailableTextTracks()`, `null` = off. See Recipes. |
| `selectedAudioTrack` | player | `selectAudioTrack()` | An id from `getAvailableAudioTracks()`, `undefined` = default. `'disabled'` has no equivalent. |
| `selectedVideoTrack` | player | `selectVideoTrack()` | An id from `getAvailableVideoTracks()`, `undefined` = automatic. iOS: a cap, not a lock. `'disabled'` has no equivalent. |
| `reportBandwidth` | player event | `onBandwidthUpdate` | Drop the prop, the event is always emitted. |
| `drm` | config | `drm` | Plugin `@react-native-video/drm`. See drm. |
| `bufferConfig` | config | `bufferConfig` | Moved, new defaults. See bufferConfig. |
| `bufferingStrategy` | bufferConfig | `bufferingStrategy` | † Android. `'Default'` → `'default'`, `'DisableBuffering'` → `'disableBuffering'`, `'DependingOnMemory'` → `'dependingOnMemory'`. |
| `maxBitRate` | bufferConfig | `preferredPeakBitRate` | Bits per second. `0` is no limit, but on Android up to `7.0.0-rc.0` it limits to the lowest rendition: leave it out. |
| `preferredForwardBufferDuration` | bufferConfig | `preferredForwardBufferDurationMs` | iOS. **Seconds → milliseconds.** |
| `automaticallyWaitsToMinimizeStalling` | bufferConfig | `automaticallyWaitsToMinimizeStalling` | † iOS. |
| `minLoadRetryCount` | config | `minLoadRetryCount` | † Android. |
| `disableDisconnectError` | config | `disableDisconnectError` | † Android. |
| `textTracks` | config | `externalSubtitles` | See textTracks. |
| `style` | view | `style` | One object, no arrays. |
| `testID` | view | `testID` | So are all other view props. |
| `controls` | view | `controls` | |
| `resizeMode` | view | `resizeMode` | The same four values. |
| `enterPictureInPictureOnLeave` | view | `autoEnterPictureInPicture` | |
| `preventsDisplaySleepDuringVideoPlayback` | view | `keepScreenAwake` | Default `true`. |
| `viewType` | view | `surfaceType` | Android. `ViewType.SURFACE` → `'surface'`, `TEXTURE` → `'texture'`, `SURFACE_SECURE` → `'secureSurface'` †. |
| `useTextureView` | view | `surfaceType` | `'texture'` |
| `useSecureView` | view | `surfaceType` | † `'secureSurface'` |
| `fullscreen` | ref | `enterFullscreen()` `exitFullscreen()` | See Recipes. |
| `fullscreenOrientation` | view | `fullscreenOrientation` | † iOS and Android. |
| `fullscreenAutorotate` | view | `fullscreenAutorotate` | † iOS and Android. |
| `poster` | view | `poster` | † A URL or `Image` props with a `source`. |
| `posterResizeMode` | view | `posterResizeMode` | † |
| `renderLoader` | view | `renderLoader` | † The function gets `{ style, resizeMode }`, without `source`. |
| `shutterColor` | view | `shutterColor` | † |
| `hideShutterView` | view | `hideShutterView` | † |
| `controlsStyles` | view | `controlsStyles` | † Android. See controlsStyles. |
| `subtitleStyle` | view | `subtitleStyle` | † Different fields. See subtitleStyle. |
| `focusable` | - | - | TV, not in v7 yet. |
| `adTagUrl` | config | `ads` | `ads: { adTagUrl }`. Client-side IMA only, opt in per platform, see `v7/ads.md`. |
| `adLanguage` | config | `ads` | `ads.language`. |
| `contentStartTime` | - | - | Removed. It chose the DASH period whose tracks were listed. |
| `chapters` | - | - | Removed (tvOS only in v6). |
| `currentPlaybackTime` | - | - | Not in v7 yet. |
| `filter` | - | - | Removed. |
| `filterEnabled` | - | - | Removed. |
| `debug` | - | - | Removed. |
| `localSourceEncryptionKeyScheme` | - | - | Not in v7 yet. |

### subtitleStyle

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `fontSize` | subtitleStyle | `fontScale` | A factor, 1 = the platform's default size. Not points: choose it by eye. |
| `paddingBottom` | subtitleStyle | `bottomPadding` | A fraction of the video's height (0.08), not points. |
| `paddingTop` | - | - | |
| `paddingLeft` | - | - | |
| `paddingRight` | - | - | |
| `opacity` | - | - | Use an alpha in `foregroundColor` (`'#AARRGGBB'`); `0` → `selectTextTrack(null)`. |
| `subtitlesFollowVideo` | - | - | |

### controlsStyles

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `hideSeekBar` | controlsStyles | `hideSeekBar` | |
| `hideDuration` | controlsStyles | `hideDuration` | |
| `hidePosition` | controlsStyles | `hidePosition` | |
| `hidePlayPause` | controlsStyles | `hidePlayPause` | |
| `hideForward` | controlsStyles | `hideForward` | |
| `hideRewind` | controlsStyles | `hideRewind` | |
| `hideNext` | controlsStyles | `hideNext` | |
| `hidePrevious` | controlsStyles | `hidePrevious` | |
| `hideFullscreen` | controlsStyles | `hideFullscreen` | |
| `hideSettingButton` | controlsStyles | `hideSettingButton` | v6 hid it by default, v7 shows it. |
| `hideNavigationBarOnFullScreenMode` | controlsStyles | `hideNavigationBarOnFullScreenMode` | |
| `hideNotificationBarOnFullScreenMode` | controlsStyles | `hideNotificationBarOnFullScreenMode` | |
| `seekIncrementMS` | - | - | |
| `liveLabel` | - | - | |
| `hideLiveBadge` | - | - | |

## Source

Fields of v6 `source` → the config object of `useVideoPlayer`.

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `uri` | config | `uri` | Required, a string or a `require()` number. |
| `headers` | config | `headers` | On iOS also sent with the default license request. |
| `metadata` | config | `metadata` | The same fields. |
| `drm` | config | `drm` | See drm. |
| `bufferConfig` | config | `bufferConfig` | See bufferConfig. |
| `textTracks` | config | `externalSubtitles` | See textTracks. |
| `startPosition` | config | `startPosition` | † Milliseconds. |
| `cropStart` | config | `cropStart` | † Milliseconds. iOS, Android. |
| `cropEnd` | config | `cropEnd` | † Milliseconds. iOS, Android. |
| `shouldCache` | config | `shouldCache` | † iOS, Android, progressive files only, 500 MB by default. v6: iOS only, so in v7 it also turns the cache on in Android. |
| `type` | config | `type` | † A file extension such as `'m3u8'` or `'mpd'`. Android; on iOS only for `shouldCache` and (after `7.0.0-rc.0`) `externalSubtitles`. |
| `minLoadRetryCount` | config | `minLoadRetryCount` | † Android. |
| `textTracksAllowChunklessPreparation` | config | `textTracksAllowChunklessPreparation` | † Android. |
| `cmcd` | config | `cmcd` | † Android. See cmcd. |
| `ad` | config | `ads` | `adTagUrl`, `language` and `ppid`, see `v7/ads.md`. |
| `contentStartTime` | - | - | Removed. |
| `isNetwork` | - | - | Remove it. |
| `isAsset` | - | - | Remove it. |
| `isLocalAssetFile` | - | - | Remove it. |
| `mainVer` | - | - | Removed (expansion files). |
| `patchVer` | - | - | Removed (expansion files). |

### bufferConfig

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `minBufferMs` | bufferConfig | `minBufferMs` | Android. Default 50000 → 5000. From `7.0.0-rc.0` a `maxBufferMs` left out follows it; up to 7.0.0-beta.15 `minBufferMs` above 10000 alone throws, so set `maxBufferMs` too. |
| `maxBufferMs` | bufferConfig | `maxBufferMs` | Android. Default 50000 → 10000. |
| `bufferForPlaybackMs` | bufferConfig | `bufferForPlaybackMs` | Android. |
| `bufferForPlaybackAfterRebufferMs` | bufferConfig | `bufferForPlaybackAfterRebufferMs` | Android. |
| `backBufferDurationMs` | bufferConfig | `backBufferDurationMs` | Android. |
| `maxHeapAllocationPercent` | bufferConfig | `maxHeapAllocationPercent` | † Only with `bufferingStrategy: 'dependingOnMemory'`. |
| `minBufferMemoryReservePercent` | bufferConfig | `minBufferMemoryReservePercent` | † Only with `bufferingStrategy: 'dependingOnMemory'`. |
| `live` | bufferConfig | `livePlayback` | The same fields, below. |
| `minBackBufferMemoryReservePercent` | - | - | |
| `initialBitrate` | - | - | |
| `cacheSizeMB` | export | `setVideoCacheSizeAsync(bytes)` | † A function exported by the package, not a config field: bytes, not stored, so call it at every start, before the first player; until then the default limit applies. On Android this option also turned the v6 cache on: set `shouldCache: true` on the source. HLS is not cached any more. |

### bufferConfig.live

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `maxPlaybackSpeed` | livePlayback | `maxPlaybackSpeed` | |
| `minPlaybackSpeed` | livePlayback | `minPlaybackSpeed` | |
| `maxOffsetMs` | livePlayback | `maxOffsetMs` | |
| `minOffsetMs` | livePlayback | `minOffsetMs` | |
| `targetOffsetMs` | livePlayback | `targetOffsetMs` | |

### textTracks

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `title` | externalSubtitles | `label` | |
| `language` | externalSubtitles | `language` | |
| `type` | externalSubtitles | `type` | `'text/vtt'` → `'vtt'`, `'application/x-subrip'` → `'srt'`, TTML is not supported. Needed when the URL has no such extension. iOS plays only `'vtt'`. |
| `uri` | externalSubtitles | `uri` | |

External subtitles start off in v7 on both platforms: select one with `selectTextTrack()`.

### cmcd

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `mode` | cmcd | `mode` | `CmcdMode.MODE_REQUEST_HEADER` → `'header'`, `MODE_QUERY_PARAMETER` → `'query'`. |
| `request` | cmcd | `request` | |
| `session` | cmcd | `session` | |
| `object` | cmcd | `object` | |
| `status` | cmcd | `status` | |

### drm

Install `@react-native-video/drm` and call `enable()` once, before the first player (see `v7/drm.md`).

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `type` | drm | `type` | A string: `DRMType.WIDEVINE` → `'widevine'`, `FAIRPLAY` → `'fairplay'`, `CLEARKEY` → `'clearkey'`, `PLAYREADY` → `'playready'`. |
| `licenseServer` | drm | `licenseUrl` | |
| `headers` | drm | `licenseHeaders` | **Android only.** On iOS put the headers into `headers` of the config. |
| `contentId` | drm | `contentId` | iOS. |
| `certificateUrl` | drm | `certificateUrl` | iOS. |
| `multiDrm` | drm | `multiSession` | Android. |
| `getLicense` | drm | `getLicense` | iOS. `(spcBase64, contentId, licenseUrl, loadedLicenseUrl)` → one object `{ spc, contentId, licenseUrl, keyUrl }`; `keyUrl` is the old `loadedLicenseUrl` (`skd://…`). Needs `licenseUrl`. Must resolve to a base64 string. |
| `base64Certificate` | - | - | No option: the plugin decodes a base64 certificate on its own. |
| `localSourceEncryptionKeyScheme` | - | - | Not in v7 yet. |

## Events

The last column is the v6 payload → the v7 payload.

| v6 | Where | v7 | Payload |
|---|---|---|---|
| `onLoadStart` | player event | `onLoadStart` | `{ isNetwork, type, uri }` → `{ sourceType, source }`: `sourceType` is `'local'` or `'network'`, the URL is `source.uri`. |
| `onLoad` | player event | `onLoad` | `{ currentTime, duration, naturalSize: { width, height, orientation }, audioTracks, textTracks, videoTracks }` → `{ currentTime, duration, width, height, orientation }`. Read the tracks with the `getAvailable…Tracks()` methods. |
| `onReadyForDisplay` | player event | `onReadyToDisplay` | No payload. |
| `onProgress` | player event | `onProgress` | `{ currentTime, playableDuration, seekableDuration, currentPlaybackTime }` → `{ currentTime, bufferDuration }`. `seekableDuration` → `player.duration`. |
| `onBuffer` | player event | `onBuffer` | `{ isBuffering }` → `boolean` |
| `onPlaybackStateChanged` | player event | `onPlaybackStateChange` | `{ isPlaying, isSeeking }` → `{ isPlaying, isBuffering }`. No `isSeeking`: set it when you call `seekTo()` and clear it in `onSeek`. From `7.0.0-rc.0` it fires only when a value changes. |
| `onPlaybackRateChange` | player event | `onPlaybackRateChange` | `{ playbackRate }` → `number` |
| `onVolumeChange` | player event | `onVolumeChange` | `{ volume }` → `{ volume, muted }` |
| `onSeek` | player event | `onSeek` | `{ currentTime, seekTime }` → `number` (the new position). From `7.0.0-rc.0` on iOS when the seek is done; an interrupted seek sends none. |
| `onEnd` | player event | `onEnd` | No payload. |
| `onError` | player event | `onError` | `{ error: { errorString, errorCode, localizedDescription, … }, cause, target }` → an `Error` with `code` and `message`. |
| `onIdle` | player event | `onStatusChange` | No payload → `'idle'`, `'loading'`, `'readyToPlay'` or `'error'`. |
| `onBandwidthUpdate` | player event | `onBandwidthUpdate` | `{ bitrate, width, height, trackId }` → `{ bitrate, width, height }` |
| `onTimedMetadata` | player event | `onTimedMetadata` | `{ metadata }`, unchanged. |
| `onTextTrackDataChanged` | player event | `onTextTrackDataChanged` | `{ subtitleTracks }` → `string[]` |
| `onAudioTracks` | player event | `onAudioTrackChange` | `{ audioTracks }` → `{ availableTracks, selectedTrackId }`. Track: `{ index, title, language, selected }` → `{ id, label, language, selected, channels }`. |
| `onVideoTracks` | player event | `onVideoTrackChange` | `{ videoTracks }` → `{ availableTracks, selectedTrackId, activeTrackId }`. Track: `{ index, trackId, codecs, width, height, bitrate, selected }` → `{ id, label, width, height, bitrate, selected }`. Also on iOS in v7. |
| `onTextTracks` | player | `getAvailableTextTracks()` | `{ textTracks }` → no event with the list: read it in `onLoad`. `onTrackChange` reports the selected track. |
| `onAudioBecomingNoisy` | player event | `onAudioBecomingNoisy` | No payload. In the types, but not emitted yet: put it in the report. |
| `onAudioFocusChanged` | player event | `onAudioFocusChange` | `{ hasAudioFocus }` → `boolean`. From `7.0.0-rc.0` also on iOS; in `7.0.0-beta.15` it never fires there. |
| `onExternalPlaybackChange` | player event | `onExternalPlaybackChange` | `{ isExternalPlaybackActive }` → `boolean`. iOS. |
| `onFullscreenPlayerWillPresent` | view event | `willEnterFullscreen` | No payload. |
| `onFullscreenPlayerDidPresent` | view event | `onFullscreenChange` | No payload → `true` |
| `onFullscreenPlayerWillDismiss` | view event | `willExitFullscreen` | No payload. |
| `onFullscreenPlayerDidDismiss` | view event | `onFullscreenChange` | No payload → `false` |
| `onPictureInPictureStatusChanged` | view event | `onPictureInPictureChange` | `{ isActive }` → `boolean` |
| `onAspectRatio` | player event | `onLoad` | `{ width, height }` → `width` and `height` of `onLoad`. Not emitted again when the size changes mid-stream. |
| `onControlsVisibilityChange` | player event | `onControlsVisibleChange` | `{ isVisible }` → `boolean`. Android, as in v6, after `7.0.0-rc.0`; before that it never fires. |
| `onRestoreUserInterfaceForPictureInPictureStop` | - | - | Remove it, v7 restores the interface natively. |
| `onReceiveAdEvent` | player event | `onAdEvent` | One `AdEvent` (`{ type, data }`) for all ad events, and one `onAd*` event each. See `v7/ads.md`. |

## Ref methods

`VideoRef` is split: playback goes to the player, the rest to `VideoViewRef`.

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `seek()` | player | `seekTo()` | Seconds. No `tolerance` argument. `seekBy()` is relative. Past the end it stops at the end (iOS: from `7.0.0-rc.0`). |
| `pause()` | player | `pause()` | |
| `resume()` | player | `play()` | |
| `setVolume()` | player | `volume` | Assign it. |
| `getCurrentPosition()` | player | `currentTime` | A property, not a promise. |
| `setSource()` | player | `replaceSourceAsync()` | A promise. Call `play()` after it if the new source should start. It resolves when the item is set up (iOS) or the source has loaded (Android, from `7.0.0-rc.0`), and a newer load rejects it with `player/cancelled` (on iOS also `source/cancelled`); so do `initialize()` and `preload()`. |
| `presentFullscreenPlayer()` | ref | `enterFullscreen()` | |
| `dismissFullscreenPlayer()` | ref | `exitFullscreen()` | |
| `setFullScreen()` | ref | `enterFullscreen()` `exitFullscreen()` | |
| `enterPictureInPicture()` | ref | `enterPictureInPicture()` | Ask `canEnterPictureInPicture()` first. |
| `exitPictureInPicture()` | ref | `exitPictureInPicture()` | |
| `nativeHtmlVideoRef` | player | `nativeHtmlVideoElement` | † Web. |
| `restoreUserInterfaceForPictureInPictureStopCompleted()` | - | - | Remove it. |
| `save()` | - | - | iOS "save to Photos". For downloads see `shared/streaming-sources.md`. |

### VideoDecoderProperties

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `getWidevineLevel()` | - | - | Not in v7 yet. |
| `isCodecSupported()` | - | - | Not in v7 yet. |
| `isHEVCSupported()` | - | - | Not in v7 yet. |

## Types and enums

v7 has no enums: use the string. "Infer" means: remove the import, `useEvent` types the argument.

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `Video` | export | `VideoView` `useVideoPlayer` | Also the default import. |
| `VideoRef` | export | `VideoViewRef` `VideoPlayer` | |
| `ReactVideoProps` | export | `VideoViewProps` | Only the view's props. |
| `ReactVideoEvents` | export | `AllPlayerEvents` `VideoViewEvents` | |
| `ReactVideoSource` | export | `VideoConfig` `VideoSource` | |
| `ReactVideoSourceProperties` | export | `VideoConfig` | `uri` is required in v7. |
| `VideoMetadata` | export | `VideoConfig` | `VideoConfig['metadata']` |
| `BufferConfig` | export | `VideoConfig` | `VideoConfig['bufferConfig']` |
| `BufferConfigLive` | export | `VideoConfig` | `NonNullable<VideoConfig['bufferConfig']>['livePlayback']` |
| `Drm` | export | `VideoConfig` | `VideoConfig['drm']` |
| `TextTracks` | export | `VideoConfig` | `VideoConfig['externalSubtitles']` |
| `Cmcd` `CmcdConfiguration` `CmcdData` | export | `VideoConfig` | † `VideoConfig['cmcd']` |
| `Headers` | - | - | `Record<string, string>` |
| `ReactVideoPoster` `ReactVideoPosterSource` | export | `VideoPoster` | † |
| `ReactVideoRenderLoaderProps` | export | `VideoLoaderProps` | † |
| `AudioTrack` | export | `AudioTrack` | Other fields, see `onAudioTracks`. |
| `TextTrack` | export | `TextTrack` | `{ id, label, language, selected }` |
| `VideoTrack` | export | `VideoTrack` | Other fields, see `onVideoTracks`. |
| `SubtitleStyle` | export | `SubtitleStyle` | † Other fields. |
| `ControlsStyles` | export | `ControlsStyles` | † |
| `AudioOutput` | export | `AudioOutput` | † |
| `OnLoadData` | export | `OnLoadData` | † In `7.0.0-beta.15`: `onLoadData`. |
| `OnLoadStartData` | export | `OnLoadStartData` | † In `7.0.0-beta.15`: `onLoadStartData`. |
| `OnProgressData` | export | `OnProgressData` | † In `7.0.0-beta.15`: `onProgressData`. |
| `OnVolumeChangeData` | export | `OnVolumeChangeData` | † In `7.0.0-beta.15`: `onVolumeChangeData`. |
| `OnPlaybackStateChangedData` | export | `OnPlaybackStateChangeData` | † In `7.0.0-beta.15`: `onPlaybackStateChangeData`. |
| `OnAudioTracksData` | export | `AudioTrackChangeData` | |
| `OnVideoTracksData` | export | `VideoTrackChangeData` | |
| `OnTextTracksData` | export | `TextTrack` | `TextTrack[]` from `getAvailableTextTracks()` |
| `OnBandwidthUpdateData` | export | `BandwidthData` | |
| `OnTimedMetadataData` | export | `TimedMetadata` | |
| `OnVideoErrorData` | export | `VideoRuntimeError` | A type only: compare `error.code`, no `instanceof`. |
| `OnBufferData` `OnSeekData` `OnPlaybackRateChangeData` `OnAudioFocusChangedData` `OnTextTrackDataChangedData` `OnExternalPlaybackChangeData` `OnPictureInPictureStatusChangedData` | - | - | Infer: plain values now. |
| `OnVideoAspectRatioData` `OnControlsVisibilityChange` `OnGetLicenseData` | - | - | Infer. |
| `ResizeMode` | export | `ResizeMode` | Now a type: `ResizeMode.COVER` → `'cover'`. |
| `ViewType` | - | - | `surfaceType` strings. |
| `DRMType` | - | - | `'widevine'`, `'fairplay'`, … |
| `SelectedTrackType` `SelectedTrack` `SelectedAudioTrack` `SelectedTextTrack` `AudioTrackSelectionType` `TextTrackSelectionType` | - | - | v7 selects a track or its id, see Recipes. Keep your own type if the app stores `{ type, value }`. |
| `SelectedVideoTrackType` `SelectedVideoTrack` | - | - | The same. |
| `TextTrackType` | - | - | `'vtt'`, `'srt'`, `'ssa'`, `'ass'` |
| `BufferingStrategyType` | - | - | `'default'`, `'disableBuffering'`, `'dependingOnMemory'` |
| `IgnoreSilentSwitchType` | export | `IgnoreSilentSwitchMode` | A type with `'auto'`, `'ignore'`, `'obey'`. |
| `MixWithOthersType` | export | `MixAudioMode` | A type with `'mixWithOthers'`, `'doNotMix'`, `'duckOthers'`, `'auto'`. |
| `FullscreenOrientationType` | export | `FullscreenOrientation` | † A type with `'all'`, `'landscape'`, `'portrait'`. |
| `PosterResizeModeType` | export | `VideoPosterResizeMode` | † A type. |
| `CmcdMode` | - | - | `'query'`, `'header'` |
| `Orientation` | - | - | `'landscape'`, `'portrait'`, … in `onLoad`'s `orientation`. |
| `VideoDecoderProperties` | - | - | Not in v7 yet. |
| `Chapters` `FilterType` `DebugConfig` `VideoSaveData` `EnumValues` `ISO639_1` | - | - | Removed with their features; `language` is a `string`. |
| `AdConfig` `AdConfigCSAI` | export | `VideoAdsConfig` | Client-side ads only. |
| `AdEvent` | export | `AdEvent` | The same name, a different union: `{ type, data }`. |
| `AdConfigDAI` `AdConfigDAILive` `AdConfigDAIVod` `DaiFormat` `DaiStreamType` `OnReceiveAdEventData` | - | - | Server-side insertion (DAI) is not in v7. Infer the payloads from `AdEvent`. |

## Build configuration

Options of the Expo config plugin:

| v6 | Where | v7 | Notes |
|---|---|---|---|
| `enableNotificationControls` | plugin | `enableAndroidPlaybackService` | On by default. |
| `enableAndroidPictureInPicture` | plugin | `enableAndroidPictureInPicture` | |
| `enableBackgroundAudio` | plugin | `enableBackgroundAudio` | |
| `androidExtensions` | plugin | `androidExtensions` | Only `useExoplayerDash` and `useExoplayerHls`. |
| `reactNativeTestApp` | - | - | Not in v7; the plugin ignores it. Leave it out. |
| `enableADSExtension` | plugin | `enableAds` | Links Google IMA on both platforms. |
| `enableCacheExtension` | - | - | Not needed for `shouldCache` †. |

Without Expo, remove the Podfile flag `$RNVideoUseVideoCaching` and the Gradle flags `useExoplayerRtsp` and `useExoplayerSmoothStreaming`. Ads keep a flag in v7: `$RNVideoUseGoogleIMA` in the Podfile and `RNVideo_useExoplayerIma` (not `useExoplayerIMA`) in `gradle.properties`. DASH and HLS on Android are `RNVideo_useExoplayerDash` and `RNVideo_useExoplayerHls` in `gradle.properties`.

## More detail

Both versions are documented side by side in this skill: `v6/*.md` and `v7/*.md` (the same topic names). The guide for people is https://docs.thewidlarzgroup.com/react-native-video/docs/v7/updating, and the installed types are in `node_modules/react-native-video/lib/typescript`.

> Want hands-on help? TheWidlarzGroup's **v7 Migration** service (`extensions.md`).
