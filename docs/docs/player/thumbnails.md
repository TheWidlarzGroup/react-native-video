---
title: Thumbnails — Frames from the Video as Images
sidebar_position: 6
sidebar_label: Thumbnails
description: Generate thumbnail images from a video with player.generateThumbnail and player.generateThumbnails in React Native Video, for covers and seek-bar previews.
keywords: [thumbnails, video thumbnail, frame, preview, seek preview, cover, react native video]
---

# Thumbnails

Two methods take frames from the player's current source and keep them in memory as JPEG images:

- `player.generateThumbnail(options)`: one frame, for a cover, a poster or a chapter image.
- `player.generateThumbnails(options)`: one frame per time, decoded in one pass, for a preview strip above a seek bar.

Both share one implementation. The player does not have to play or even be initialized: the frames are read from the source directly, with the source's headers, and playback is not affected.

A thumbnail is a `VideoThumbnail` object that holds the encoded JPEG in memory. Nothing is written to disk unless you ask for it. Show it with `toDataUri()`, hand its bytes to another library with `getFileDataAsync()`, or save it to a file with `saveToTemporaryFileAsync()`. A thumbnail does not depend on the player: it stays usable after the player is released.

## Quick start: a cover

```tsx
import React from 'react';
import { Image } from 'react-native';
import { useVideoPlayer, type VideoThumbnail } from 'react-native-video';

export function Cover() {
  const player = useVideoPlayer('https://example.com/video.mp4');
  const [cover, setCover] = React.useState<VideoThumbnail>();

  React.useEffect(() => {
    player
      .generateThumbnail() // the first frame
      .then(setCover)
      .catch((error) => console.warn(error.code, error.message));
  }, [player]);

  return cover ? (
    <Image
      source={{ uri: cover.toDataUri() }}
      style={{ width: '100%', aspectRatio: cover.width / cover.height }}
    />
  ) : null;
}
```

```ts
const thumb = await player.generateThumbnail(); // one VideoThumbnail, full size
const atTen = await player.generateThumbnail({ time: 10, maxWidth: 320 });
const thumbs = await player.generateThumbnails({ times: [1, 4], maxWidth: 160 }); // VideoThumbnail[]
```

## API

```ts
generateThumbnail(options?: ThumbnailOptions): Promise<VideoThumbnail>
generateThumbnails(options: ThumbnailsOptions): Promise<VideoThumbnail[]>
```

| Option | Method | Type | Description |
|---|---|---|---|
| `time` | `generateThumbnail` | `number` | Time in seconds. Default `0`, the first frame. |
| `times` | `generateThumbnails` | `number[]` | Required. One thumbnail per time; the result is in the same order. |
| `maxWidth` | both | `number` | Largest width in pixels. No limit by default. |
| `maxHeight` | both | `number` | Largest height in pixels. No limit by default. |
| `exact` | both | `boolean` | Default `true`: the frame at the time. `false`: the nearest keyframe, much faster on long videos whose keyframes are far apart, and good enough for a seek-bar preview. `actualTime` tells which frame it is (on Android it stays the requested time, because the platform does not say). |
| `onThumbnailReady` | `generateThumbnails` | `(thumbnail, index) => void` | Called with each thumbnail as soon as it is ready. Calls come in the order frames finish, not always the order of `times`: `index` is the position in `times`. The promise still resolves with the whole array. |

A time at or past the end gives the last frame. For a source with `cropStart`/`cropEnd`, times count from `cropStart` (like `currentTime` and `seekTo`), and a time past `cropEnd` gives the last frame before it.

The image keeps the aspect ratio of the video and is scaled down until it fits both limits; it is never scaled up. Without limits it has the full size of the video: a 4K video gives 3840×2160 thumbnails. For a seek-bar preview or a list, set `maxWidth` (for example 160 to 320): the thumbnails are made faster and take much less memory.

### `VideoThumbnail`

| Member | Type | Description |
|---|---|---|
| `width`, `height` | `number` | Size of the image in pixels. |
| `requestedTime` | `number` | The time you asked for, in seconds. |
| `actualTime` | `number` | The time of the frame that was taken, in seconds: the closest frame, or the last one for a time past the end. On Android it is computed from the frame rate the file reports. |
| `toDataUri()` | `string` | The JPEG as a `data:image/jpeg;base64,…` URI, for `<Image source={{ uri }} />`. |
| `getFileData()` | `ArrayBuffer` | The JPEG bytes. On Android the buffer shares the thumbnail's memory (no copy); on iOS and the web it is a copy. |
| `getFileDataAsync()` | `Promise<ArrayBuffer>` | The same, off the JS thread. |
| `saveToFileAsync(path)` | `Promise<void>` | Writes the JPEG to `path`, a filesystem path (not a `file://` URL) to a file that does not exist yet. Not on the web. |
| `saveToTemporaryFileAsync()` | `Promise<string>` | Writes the JPEG to a new file in the app's temporary directory and resolves with its filesystem path. The system may delete temporary files; move the file if you need to keep it. Not on the web. |
| `dispose()` | `void` | Frees the image's memory now. Any method called after it throws. |

## Showing and using a thumbnail

**In an `Image`**, use the data URI. It is about a third larger than the JPEG, so make it once, not on every render:

```tsx
const uri = React.useMemo(() => thumbnail.toDataUri(), [thumbnail]);
<Image source={{ uri }} style={{ width: thumbnail.width, height: thumbnail.height }} />;
```

**With [React Native Skia](https://shopify.github.io/react-native-skia/)**, decode the bytes:

```tsx
import { Skia } from '@shopify/react-native-skia';

const bytes = await thumbnail.getFileDataAsync();
const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(bytes)));
```

**With [react-native-nitro-image](https://github.com/mrousavy/react-native-nitro-image)**, load the bytes as an `Image`:

```tsx
import { Images } from 'react-native-nitro-image';

const image = await Images.loadFromEncodedImageDataAsync({
  buffer: await thumbnail.getFileDataAsync(),
  width: thumbnail.width,
  height: thumbnail.height,
  imageFormat: 'jpg',
});
```

**As a file**, for an upload or a share sheet, save it when you need it:

```ts
const path = await thumbnail.saveToTemporaryFileAsync(); // e.g. /…/tmp/rnv-thumbnail-….jpg
await upload(`file://${path}`);
```

### Memory

Each thumbnail holds its JPEG in memory until it is garbage-collected (a 160 px wide thumbnail is a few kB; a full-size 1080p frame is a few hundred kB). When you make many or large thumbnails, for example a new seek-bar strip for every video in a list, call `dispose()` on the ones you no longer show:

```ts
previousThumbnails.forEach((thumbnail) => thumbnail.dispose());
```

### Many frames: a seek-bar preview

Ask for all the times in one call, with a small `maxWidth`, and fill the bar as the thumbnails arrive. Make each data URI once:

```tsx
const [frames, setFrames] = React.useState<(string | undefined)[]>([]); // data URIs

React.useEffect(() => {
  const count = 50;
  const times = Array.from({ length: count }, (_, i) => (i * player.duration) / count);
  setFrames(new Array(count));
  player
    .generateThumbnails({
      times,
      maxWidth: 120,
      exact: false, // nearest keyframe: fast, fine for scrubbing
      onThumbnailReady: (thumbnail, index) =>
        setFrames((previous) => {
          const next = [...previous];
          next[index] = thumbnail.toDataUri();
          return next;
        }),
    })
    .catch((error) => console.warn(error.code, error.message));
}, [player]);
```

`player.duration` is known once the source has loaded (`onLoad`).

### Speed

With `exact: true` each thumbnail decodes the video from the keyframe before the requested time to that exact frame, so a file with few keyframes is slow: on a low-end Android phone, 20 exact thumbnails at 120 px wide took about 14 s. `exact: false` skips that decoding. On iOS all times are decoded in one pass (an 8 s, 30 fps clip at 160 px: about 2 ms per thumbnail for 200 thumbnails on a simulator); on Android up to three decoders work in parallel.

## Supported sources

| Source | iOS | Android | Web |
|---|---|---|---|
| Video files (MP4, MOV, ...), local or remote | ✅ | ✅ | ✅ |
| HLS (`.m3u8`) | ❌ | ❌ | Safari only |
| DASH | ❌ | ❌ | ❌ |
| DRM-protected | ❌ | ❌ | ❌ |

- **iOS** uses `AVAssetImageGenerator`, which needs a video track in the asset. An HLS stream exposes none, so the call rejects.
- **Android** uses `MediaMetadataRetriever`, which reads progressive files only, not HLS or DASH manifests.
- **Web** seeks a hidden `<video>` element and draws it on a canvas. The browser must play the source by itself, and a source from another origin must be served with CORS headers (`Access-Control-Allow-Origin`), otherwise the canvas cannot be read. Request headers from the source are not sent.

For HLS on iOS and Android, generate the images on your server, for example as a sprite or with an `EXT-X-I-FRAME-STREAM-INF` playlist, and show them with `Image`.

## Errors

On Android a remote source that does not answer, or answers with an error such as 404, fails only after `MediaMetadataRetriever` gives up, about 30 s later.

The promise rejects with a [`VideoRuntimeError`](./errors.md) with code `player/thumbnail-failed` when a frame cannot be taken (an unsupported source, an invalid time or limit, or the frame could not be encoded). The `message` carries the platform's reason. The error is **not** delivered to `onError`, because playback is not affected.

:::note
On Android, errors from `generateThumbnails` (and from the other async player methods) currently reach JavaScript without their code, as `Unknown N8facebook3jni12JniExceptionE error`. This is a known limit of how promise rejections cross from Kotlin to JavaScript and will be fixed separately.
:::
