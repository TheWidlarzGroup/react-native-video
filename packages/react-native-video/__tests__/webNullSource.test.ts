import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  tracks: Array<{ remove: () => void }> = [];
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  removeAttribute() {}
  querySelectorAll() {
    return [...this.tracks];
  }
  appendChild(track: { remove: () => void }) {
    const remove = () => {
      this.tracks = this.tracks.filter((t) => t !== track);
    };
    this.tracks.push(Object.assign(track, { remove }));
  }
  pause() {}
  load() {}
}

let video: FakeVideo;
let mediaSession: { metadata: unknown; [key: string]: unknown };
beforeEach(() => {
  mediaSession = { metadata: null, setActionHandler() {} };
  g.window = {
    navigator: { mediaSession },
    MediaMetadata: class {
      constructor(public init: unknown) {}
    },
  };
  g.document = {
    createElement: (tag: string) =>
      tag === 'video' ? (video = new FakeVideo()) : {},
  };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

test('web: replaceSourceAsync(null) drops the external subtitles of the old source', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    externalSubtitles: [{ uri: 'https://x/a.vtt', label: 'English' }],
  });
  expect(video.tracks).toHaveLength(1);
  await player.replaceSourceAsync(null);
  expect(video.tracks).toHaveLength(0);
});

test('web: replaceSourceAsync(null) clears the Media Session metadata', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Old' },
  });
  player.__setStore({
    destroyed: false,
    subscribe: () => () => {},
  } as any);
  player.showNotificationControls = true;
  expect(mediaSession.metadata).not.toBeNull();
  await player.replaceSourceAsync(null);
  expect(mediaSession.metadata).toBeNull();
});
