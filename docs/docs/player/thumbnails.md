---
title: Thumbnails — Frames from the Video as Images
sidebar_position: 6
sidebar_label: Thumbnails
description: Generate thumbnail images from a video at given times with player.generateThumbnails in React Native Video, for seek previews and covers.
keywords: [thumbnails, video thumbnail, frame, preview, seek preview, cover, react native video]
---

# Thumbnails

`player.generateThumbnails(options)` takes frames from the player's current source and saves them as JPEG images, one per time. Use them for a preview strip above a seek bar, a cover image, or a chapter list.

The player does not have to play or even be initialized: the frames are read from the source directly, with the source's headers, and playback is not affected.

## Quick start

```tsx
import React from 'react';
import { Image, View } from 'react-native';
import { useVideoPlayer, VideoView, type VideoThumbnail } from 'react-native-video';

export function Player() {
  const player = useVideoPlayer('https://example.com/video.mp4');
  const [thumbnails, setThumbnails] = React.useState<VideoThumbnail[]>([]);

  React.useEffect(() => {
    player
      .generateThumbnails({ times: [1, 5, 10], maxWidth: 160 })
      .then(setThumbnails)
      .catch((error) => console.warn(error.code, error.message));
  }, [player]);

  return (
    <View>
      <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9 }} />
      <View style={{ flexDirection: 'row' }}>
        {thumbnails.map((t) => (
          <Image key={t.uri} source={{ uri: t.uri }} style={{ width: t.width, height: t.height }} />
        ))}
      </View>
    </View>
  );
}
```

## API

```ts
generateThumbnails(options?: ThumbnailOptions): Promise<VideoThumbnail[]>
```

| Option | Type | Description |
|---|---|---|
| `times` | `number \| number[]` | Time or times in seconds. Default `0`, the first frame. One thumbnail per time, in the same order. A time at or past the end gives the last frame. For a source with `cropStart`/`cropEnd`, times count from `cropStart` (like `currentTime` and `seekTo`), and a time past `cropEnd` gives the last frame before it. |
| `maxWidth` | `number` | Largest width in pixels. |
| `maxHeight` | `number` | Largest height in pixels. |

The promise always resolves to an array, also for a single time:

```ts
const [cover] = await player.generateThumbnails(); // the first frame
const [atTen] = await player.generateThumbnails({ times: 10 });
```

The image keeps the aspect ratio of the video and is scaled down until it fits both limits; it is never scaled up. Without limits it has the size of the video.

Each `VideoThumbnail` has:

| Field | Type | Description |
|---|---|---|
| `uri` | `string` | `file://` URI of the JPEG on iOS and Android, a `data:` URI on the web. Works as an `Image` source. |
| `width`, `height` | `number` | Size of the image in pixels. |
| `requestedTime` | `number` | The time you asked for, in seconds. |
| `actualTime` | `number` | The time of the frame that was taken, in seconds: the closest frame, or the last one for a time past the end. On Android it is computed from the frame rate the file reports. |

### Speed

Each thumbnail decodes the video from the keyframe before the requested time to that exact frame, so a file with few keyframes is slow. On a low-end Android phone, 20 thumbnails at 120 px wide took about 14 s. For a seek-bar preview, ask for fewer frames (one every few seconds) and generate more only when needed.

### Where the files go

On iOS and Android the images are written to the app's cache directory and **deleted when the player is released**. Copy a file somewhere else if you need it after that. The system may also clear the cache directory when storage runs low.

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

The promise rejects with a [`VideoRuntimeError`](./errors.md) with code `player/thumbnail-failed` when a frame cannot be taken (an unsupported source, an invalid time or limit, or the file could not be written). The `message` carries the platform's reason. The error is **not** delivered to `onError`, because playback is not affected.

:::note
On Android, errors from `generateThumbnails` (and from the other async player methods) currently reach JavaScript without their code, as `Unknown N8facebook3jni12JniExceptionE error`. This is a known limit of how promise rejections cross from Kotlin to JavaScript and will be fixed separately.
:::
