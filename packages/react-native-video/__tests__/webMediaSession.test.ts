import { test, expect, beforeEach, afterEach } from 'bun:test';

// The web Media Session handler (MediaSession.ts): the system controls (keyboard media keys, the
// browser's media hub, a phone's lock screen) drive the player through the video.js store, and the
// store's state is published to navigator.mediaSession. The web sources need the DOM lib, which the
// test tsconfig leaves out, so the path is not a literal.
const sessionPath: string = '../src/core/web/MediaSession';
const { MediaSessionHandler } = await import(sessionPath);

const g = globalThis as any;
const saved = { window: g.window };

type Handler = ((details?: any) => void) | null;

function fakeSession() {
  return {
    handlers: new Map<string, Handler>(),
    metadata: null as any,
    playbackState: 'none',
    positions: [] as any[],
    setActionHandler(action: string, handler: Handler) {
      this.handlers.set(action, handler);
    },
    setPositionState(state: any) {
      this.positions.push(state);
    },
  };
}

function fakeStore() {
  let listener: (() => void) | null = null;
  return {
    paused: true,
    currentTime: 10,
    duration: 60,
    playbackRate: 1,
    calls: [] as unknown[][],
    play() {
      this.calls.push(['play']);
      return Promise.resolve();
    },
    pause() {
      this.calls.push(['pause']);
    },
    seek(t: number) {
      this.calls.push(['seek', t]);
      return Promise.resolve(t);
    },
    subscribe(fn: () => void) {
      listener = fn;
      return () => {
        listener = null;
      };
    },
    notify() {
      listener?.();
    },
    get subscribed() {
      return listener !== null;
    },
  };
}

let session: ReturnType<typeof fakeSession>;
beforeEach(() => {
  session = fakeSession();
  g.window = {
    navigator: { mediaSession: session },
    MediaMetadata: class {
      constructor(init: any) {
        Object.assign(this, init);
      }
    },
  };
});
afterEach(() => {
  g.window = saved.window;
});

test('web: the system play/pause/stop controls drive the store', () => {
  const store = fakeStore();
  new MediaSessionHandler(store).enable();
  session.handlers.get('play')!();
  session.handlers.get('pause')!();
  session.handlers.get('stop')!();
  expect(store.calls).toEqual([['play'], ['pause'], ['pause'], ['seek', 0]]);
});

test('web: skip back and forward use the offset (15 s by default) and stay within the video', () => {
  const store = fakeStore();
  new MediaSessionHandler(store).enable();
  session.handlers.get('seekbackward')!({});
  session.handlers.get('seekforward')!({ seekOffset: 5 });
  store.currentTime = 3;
  session.handlers.get('seekbackward')!({});
  store.currentTime = 58;
  session.handlers.get('seekforward')!({});
  session.handlers.get('seekto')!({ seekTime: 42 });
  session.handlers.get('seekto')!({});
  expect(store.calls).toEqual([
    ['seek', 0], // 10 - 15, kept at the start
    ['seek', 15],
    ['seek', 0],
    ['seek', 60],
    ['seek', 42],
  ]);
});

test('web: the store state is published as playback and position state', () => {
  const store = fakeStore();
  new MediaSessionHandler(store).enable();
  store.paused = false;
  store.notify();
  expect(session.playbackState).toBe('playing');
  expect(session.positions.at(-1)).toEqual({
    duration: 60,
    playbackRate: 1,
    position: 10,
  });
  store.paused = true;
  store.duration = NaN; // not known yet: no position state
  store.notify();
  expect(session.playbackState).toBe('paused');
  expect(session.positions).toHaveLength(1);
});

test('web: disable() removes the handlers, the subscription and the metadata', () => {
  const store = fakeStore();
  const handler = new MediaSessionHandler(store);
  handler.enable();
  handler.updateMediaSession({ title: 'Clip' });
  handler.disable();
  expect(handler.enabled).toBe(false);
  expect(store.subscribed).toBe(false);
  expect(session.metadata).toBeNull();
  expect([...session.handlers.values()].every((h) => h === null)).toBe(true);
});

test('web: enable() twice registers once', () => {
  const store = fakeStore();
  const handler = new MediaSessionHandler(store);
  handler.enable();
  const play = session.handlers.get('play');
  handler.enable();
  expect(session.handlers.get('play')).toBe(play);
});

test('web: metadata maps to MediaMetadata (subtitle as album, image as artwork), undefined clears it', () => {
  const handler = new MediaSessionHandler(fakeStore());
  handler.updateMediaSession({
    title: 'Clip',
    subtitle: 'Season 1',
    artist: 'Studio',
    imageUri: 'https://x/poster.jpg',
  });
  expect({ ...session.metadata }).toEqual({
    title: 'Clip',
    album: 'Season 1',
    artist: 'Studio',
    artwork: [{ src: 'https://x/poster.jpg' }],
  });
  handler.updateMediaSession(undefined);
  expect(session.metadata).toBeNull();
});

test("web: with two players, disabling the older one keeps the newer one's session", () => {
  const olderStore = fakeStore();
  const older = new MediaSessionHandler(olderStore);
  older.enable();
  older.updateMediaSession({ title: 'Older' });

  const newerStore = fakeStore();
  const newer = new MediaSessionHandler(newerStore);
  newer.enable();
  newer.updateMediaSession({ title: 'Newer' });
  const play = session.handlers.get('play');

  older.disable();
  expect(olderStore.subscribed).toBe(false);
  expect(session.metadata.title).toBe('Newer');
  expect(session.handlers.get('play')).toBe(play);
  session.handlers.get('pause')!();
  expect(newerStore.calls).toEqual([['pause']]);
  expect(olderStore.calls).toEqual([]);

  newer.disable();
  expect(session.metadata).toBeNull();
  expect([...session.handlers.values()].every((h) => h === null)).toBe(true);
});

test('web: a player that no longer owns the session does not write to it', () => {
  const olderStore = fakeStore();
  const older = new MediaSessionHandler(olderStore);
  older.enable();
  const newer = new MediaSessionHandler(fakeStore());
  newer.enable();
  newer.updateMediaSession({ title: 'Newer' });

  older.updateMediaSession(undefined);
  olderStore.paused = false;
  olderStore.notify();
  expect(session.metadata.title).toBe('Newer');
  expect(session.playbackState).toBe('none');
  expect(session.positions).toHaveLength(0);
});
