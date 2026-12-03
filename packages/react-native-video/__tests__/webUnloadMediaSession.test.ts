import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// replaceSourceAsync(null) unloads the web player, but the Media Session kept the old title, so the
// browser's media controls (and a phone's lock screen) still showed a video that was gone. The web
// sources need the DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  querySelectorAll() {
    return [];
  }
  pause() {}
  load() {}
}

const session = {
  metadata: null as any,
  playbackState: 'none',
  setActionHandler() {},
  setPositionState() {},
};

const store = {
  destroyed: false,
  paused: true,
  currentTime: 0,
  duration: 10,
  playbackRate: 1,
  play: () => Promise.resolve(),
  pause() {},
  seek: (t: number) => Promise.resolve(t),
  loadSource: (src: string) => src,
  subscribe: () => () => {},
};

beforeEach(() => {
  session.metadata = null;
  g.window = {
    navigator: { mediaSession: session },
    MediaMetadata: class {
      constructor(init: any) {
        Object.assign(this, init);
      }
    },
  };
  g.document = { createElement: () => new FakeVideo() };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

test('web: unloading the source clears the Media Session title', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Clip A' },
  });
  player.__setStore(store);
  player.showNotificationControls = true;
  expect(session.metadata?.title).toBe('Clip A');
  await player.replaceSourceAsync(null);
  expect(session.metadata).toBeNull();
});

test('web: a new source after unloading shows its own title', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Clip A' },
  });
  player.__setStore(store);
  player.showNotificationControls = true;
  await player.replaceSourceAsync(null);
  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    metadata: { title: 'Clip B' },
  });
  expect(session.metadata?.title).toBe('Clip B');
});
