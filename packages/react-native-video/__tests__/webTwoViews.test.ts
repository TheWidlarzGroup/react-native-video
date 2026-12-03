import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// Two VideoViews on one web player (a list item and the screen it opens): each view attaches its
// own video.js store. When the first view unmounted, it cleared the player's store and Media
// Session although the second view still showed the player. The web sources need the DOM lib,
// which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  removeAttribute() {}
  querySelectorAll() {
    return [];
  }
  pause() {}
  load() {}
}

const session = {
  metadata: null as any,
  playbackState: 'none',
  handlers: new Map<string, unknown>(),
  setActionHandler(action: string, handler: unknown) {
    this.handlers.set(action, handler);
  },
  setPositionState() {},
};

const fakeStore = (name: string) => ({
  name,
  destroyed: false,
  paused: true,
  currentTime: 0,
  duration: 10,
  playbackRate: 1,
  played: [] as string[],
  play() {
    this.played.push(name);
    return Promise.resolve();
  },
  pause() {},
  seek: (t: number) => Promise.resolve(t),
  loadSource: (src: string) => src,
  subscribe: () => () => {},
});

beforeEach(() => {
  session.metadata = null;
  session.handlers.clear();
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

function playerWithTwoViews() {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Clip' },
  });
  player.showNotificationControls = true;
  const first = fakeStore('first');
  const second = fakeStore('second');
  player.__setStore(first);
  player.__setStore(second);
  return { player, first, second };
}

test('web: the first of two views unmounting keeps the Media Session of the other', () => {
  const { player, first, second } = playerWithTwoViews();
  player.__removeStore(first);
  expect(session.metadata?.title).toBe('Clip');
  player.play();
  expect(second.played).toEqual(['second']);
  expect(first.played).toEqual([]);
});

test('web: removing a store the player does not use changes nothing', () => {
  const { player, second } = playerWithTwoViews();
  player.__removeStore(fakeStore('never attached'));
  player.play();
  expect(session.metadata?.title).toBe('Clip');
  expect(second.played).toEqual(['second']);
});

test('web: the last view unmounting clears the Media Session', () => {
  const { player, first, second } = playerWithTwoViews();
  player.__removeStore(second);
  player.play();
  expect(first.played).toEqual(['first']);
  player.__removeStore(first);
  expect(session.metadata).toBeNull();
  expect([...session.handlers.values()].every((h) => h === null)).toBe(true);
});

test('web: a destroyed store is not used again', () => {
  const { player, first, second } = playerWithTwoViews();
  first.destroyed = true;
  player.__removeStore(second);
  expect(session.metadata).toBeNull();
});
