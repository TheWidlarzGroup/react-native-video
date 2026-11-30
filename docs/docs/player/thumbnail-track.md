---
title: Thumbnail Track — Preview Images for a Seek Bar
sidebar_position: 8
sidebar_label: Thumbnail Track
description: Show preview images over a seek bar from a WebVTT storyboard or an HLS image playlist, without decoding the video, in React Native Video.
keywords: [video thumbnails, storyboard, WebVTT, trick play, seek preview, scrubbing, EXT-X-IMAGE-STREAM-INF, react native video]
---

# Thumbnail Track

Many video services prepare preview images together with the video: a **WebVTT storyboard** (a `.vtt` file that points into a sprite image) or an **image playlist** inside an HLS manifest (`EXT-X-IMAGE-STREAM-INF`). `loadThumbnailTrackAsync()` reads either one and tells you which image belongs to which part of the video. It does not decode the video and does not need a player, so it works the same on iOS, Android and web.

## Quick start

```tsx
import { useEffect, useState } from 'react';
import { loadThumbnailTrackAsync, type ThumbnailTile } from 'react-native-video';

export function useThumbnailTrack(uri: string) {
  const [tiles, setTiles] = useState<ThumbnailTile[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTiles(null);
    loadThumbnailTrackAsync({ uri })
      .then((track) => {
        if (!cancelled) setTiles(track);
      })
      .catch((error) => console.warn('No preview images:', error));
    return () => {
      cancelled = true;
    };
  }, [uri]);

  return tiles;
}
```

For HLS, pass the `uri` you give to the player. For a storyboard, pass the URL of the `.vtt` file.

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

Resolves to the tiles in order of time, or to `null` when an HLS playlist has no images or is live. Rejects when a file does not load, or is neither WebVTT nor HLS.

Only the text files are loaded. The images are loaded by whatever shows them, so images that need headers need them there too, for example in `source={{ uri, headers }}`.

### `findThumbnailTile(tiles, time): ThumbnailTile | undefined`

The tile for a position in **seconds**, or `undefined` when none covers it.

### `ThumbnailTile`

| Property | Type | Description |
|----------|------|-------------|
| `start`, `end` | `number` | The part of the video the image stands for, in seconds. |
| `uri` | `string` | Absolute URL of the image. |
| `region` | `{ x, y, width, height }` | The part of the image to show, in pixels. Not set when the whole image is the tile. |

## Limits

- **HLS**: finished videos (VOD) only, and the first image playlist of the manifest. Encrypted images, byte ranges, gaps and playlist variables (`EXT-X-DEFINE`) are left out.
- **WebVTT**: one image URL per cue, with an optional `#xywh=x,y,width,height` in pixels. Percentages are left out.
- **DASH** image adaptation sets are not read. Use a WebVTT storyboard next to the manifest.
- Times count from the start of the file. With [`cropStart`](./video-player.md) add it (in seconds) to the player's position before looking up a tile.
