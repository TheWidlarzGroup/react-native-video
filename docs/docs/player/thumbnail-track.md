---
title: Thumbnail Track — Preview Images for a Seek Bar
sidebar_position: 8
sidebar_label: Thumbnail Track
description: Show preview images over a seek bar from a WebVTT storyboard or an HLS image playlist, without decoding the video, in React Native Video.
keywords: [video thumbnails, storyboard, WebVTT, trick play, seek preview, scrubbing, EXT-X-IMAGE-STREAM-INF, react native video]
---

# Thumbnail Track

Many video services prepare preview images together with the video: a **WebVTT storyboard** (a `.vtt` file that points into a sprite image) or an **image playlist** inside an HLS manifest (`EXT-X-IMAGE-STREAM-INF`). `loadThumbnailTrackAsync()` reads either one and tells you which image belongs to which part of the video. It does not decode the video and does not need a player, so it works on iOS, Android and web (on web, [CORS](#limits) applies).

## Quick start

```tsx
import { useEffect, useState } from 'react';
import { loadThumbnailTrackAsync, type ThumbnailTile } from 'react-native-video';

export function useThumbnailTrack(uri: string) {
  const [tiles, setTiles] = useState<ThumbnailTile[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setTiles(null);
    loadThumbnailTrackAsync({ uri, signal })
      .then((track) => {
        if (!signal.aborted) setTiles(track);
      })
      .catch((error) => {
        if (!signal.aborted) console.warn('No preview images:', error);
      });
    return () => controller.abort();
  }, [uri]);

  return tiles;
}
```

For HLS, pass the `uri` you give to the player. For a storyboard, pass the URL of the `.vtt` file. Do not pass a video file such as an MP4: it would be downloaded whole before it is rejected.

## Showing a tile

A tile is often a part of a sprite. Draw the whole image and move it, so that only the tile's `region` shows:

```tsx
import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { findThumbnailTile, type ThumbnailTile } from 'react-native-video';

export function Preview({ tiles, time }: { tiles: ThumbnailTile[]; time: number }) {
  const tile = findThumbnailTile(tiles, time);
  const uri = tile?.uri;
  const [sheet, setSheet] = useState<{ uri: string; width: number; height: number }>();

  useEffect(() => {
    if (!uri) return;
    let cancelled = false;
    Image.getSize(
      uri,
      (width, height) => {
        if (!cancelled) setSheet({ uri, width, height });
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [uri]);

  if (!tile || !sheet || sheet.uri !== tile.uri) return null;

  const { x, y, width, height } = tile.region ?? { x: 0, y: 0, ...sheet };
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      <Image
        source={{ uri: sheet.uri }}
        style={{ position: 'absolute', left: -x, top: -y, width: sheet.width, height: sheet.height }}
      />
    </View>
  );
}
```

## API

### `loadThumbnailTrackAsync(source): Promise<ThumbnailTile[] | null>`

| Option | Type | Description |
|--------|------|-------------|
| `uri` | `string` | A WebVTT storyboard, an HLS multivariant playlist or an HLS image playlist. |
| `headers` | `Record<string, string>` | Optional request headers. An image playlist on another host than `uri` is requested without them. |
| `signal` | `AbortSignal` | Optional. Aborting it stops the requests, and the promise rejects. |

Resolves to the tiles in order of time. For HLS it resolves to `null` when the playlist has no images that can be shown, or is live; a WebVTT file without such images gives an empty list. Rejects with a plain `Error` (not a `VideoRuntimeError`) when a file does not load, or is neither WebVTT nor HLS.

Only the text files are loaded. The images are loaded by whatever shows them, so images that need headers need them there too, for example in `source={{ uri, headers }}` and, in `Preview` above, `Image.getSizeWithHeaders` (iOS and Android). Relative image URLs do not get the query string of the file, so a signed URL has to be written into it.

### `findThumbnailTile(tiles, time): ThumbnailTile | undefined`

The tile for a position in **seconds**, or `undefined` when none covers it.

### `ThumbnailTile`

| Property | Type | Description |
|----------|------|-------------|
| `start`, `end` | `number` | The part of the video the image stands for, in seconds. |
| `uri` | `string` | Absolute URL of the image. |
| `region` | `{ x, y, width, height }` | The part of the image to show, in pixels. Not set when the whole image is the tile. |

## Limits

- **HLS**: finished videos (VOD) only, and the first image playlist of the manifest. Encrypted images, byte ranges, gaps, playlist variables (`EXT-X-DEFINE`) and sprites of more than 10,000 tiles are left out. I-frame playlists (`EXT-X-I-FRAME-STREAM-INF`) are video, not images, and are not read.
- **WebVTT**: one image URL per cue, with an optional `#xywh=x,y,width,height` in pixels. Percentages are left out.
- **DASH** image adaptation sets are not read. Use a WebVTT storyboard next to the manifest.
- **Web**: the files are read with `fetch`, so another host has to allow it with CORS headers, also when the video itself plays without them. With `headers` it has to answer the preflight request too.
- Times count from the start of the file. With [`cropStart`](./video-player.md), which is in milliseconds, add `cropStart / 1000` to the player's position before looking up a tile.
