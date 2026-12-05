# Web (browser) support

react-native-video **v7** supports the **web** platform via **video.js v10** — the **same** `useVideoPlayer` + `VideoView` API as native (through react-native-web). No extra CSS or config beyond a standard RN-Web setup.

```tsx
import { useVideoPlayer, VideoView } from 'react-native-video';

function Player() {
  const player = useVideoPlayer({ uri: 'https://example.com/video.mp4' });
  return <VideoView player={player} controls style={{ width: '100%', aspectRatio: 16 / 9 }} />;
}
```

- Sources must be **URL strings** — `require('./video.mp4')` is not supported on web.
- Audio-only works the same way (create the player, no `VideoView`).
- **Server rendering** (expo-router static export, Next.js, `renderToString`) works: on the server the player has no `<video>` and plays nothing (`status` reads `loading` once a source is set); the browser makes its own player when the page hydrates. No `typeof window` guard is needed around `useVideoPlayer`.

## Supported on web
Play/pause/seek, volume/mute, loop, playback rate, **text tracks** (incl. external subtitles), `resizeMode`, **fullscreen** (on iPhone Safari the video goes into Safari's own fullscreen player; the ref methods and `onFullscreenChange` work there too), **Picture-in-Picture** (browser-dependent; Safari through its presentation mode), **Media Session** (lock-screen controls), `preload`, core playback events, **HLS** where the browser plays it itself (Safari, recent Chrome; no hls.js inside).

## Web-only extra: `WebVideoPlayer`
`nativeHtmlVideoElement` is the underlying `<video>` element. Cast the player for typed access:

```tsx
import { useVideoPlayer, type WebVideoPlayer } from 'react-native-video';

const player = useVideoPlayer(source) as unknown as WebVideoPlayer;
player.nativeHtmlVideoElement.setAttribute('crossorigin', 'anonymous');
```

Audio and video **track selection** is the same API as on native (`getAvailableAudioTracks()`, `selectAudioTrack(id)` and the video pair) and needs no cast. On web it works in Safari only and is experimental elsewhere, where the lists are empty. A web track's id is its own id, else its label; when two tracks share a label (two external subtitles both called "English"), the later ones get `English#1`, `English#2`, … — always take ids from the `getAvailable*Tracks()` list.

> Web support evolves — for the **current** matrix of what is and isn't supported on web yet, check the official web-support docs: https://docs.thewidlarzgroup.com/react-native-video/docs/v7/fundamentals/web-support
