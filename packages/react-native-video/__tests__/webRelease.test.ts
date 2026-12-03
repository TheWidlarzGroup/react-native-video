import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

/** The part of HTMLVideoElement that the player uses. Every call is written down. */
class FakeVideo extends EventTarget {
  calls: string[] = [];
  paused = true;
  readyState = 4;
  HAVE_FUTURE_DATA = 3;
  currentTime = 2;
  buffered = { length: 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  private attributes: Record<string, string> = {};

  get src() {
    return this.attributes.src ?? '';
  }
  set src(value: string) {
    this.attributes.src = value;
  }
  removeAttribute(name: string) {
    this.calls.push(`remove ${name}`);
    delete this.attributes[name];
  }
  querySelectorAll() {
    return [];
  }
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }
  pause() {
    this.calls.push('pause');
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  load() {
    this.calls.push('load');
  }
}

let videos: FakeVideo[] = [];
beforeEach(() => {
  videos = [];
  g.window = {};
  g.document = {
    createElement: () => {
      const video = new FakeVideo();
      videos.push(video);
      return video;
    },
  };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

function playing() {
  const player = new VideoPlayer('https://x/a.mp4');
  player.play();
  const video = videos[videos.length - 1]!;
  expect(video.paused).toBe(false);
  expect(video.src).toBe('https://x/a.mp4');
  return { player, video };
}

for (const [name, release] of [
  ['release()', (player: any) => player.release()],
  ['the cleanup of useVideoPlayer', (player: any) => player.__destroy()],
] as const) {
  test(`web: ${name} stops the video and drops its source`, () => {
    const { player, video } = playing();
    release(player);
    expect(video.paused).toBe(true);
    expect(video.src).toBe('');
    expect(video.calls).toEqual(['pause', 'remove src', 'load']);
  });
}

test('web: the app hears nothing after release()', () => {
  const { player, video } = playing();
  const events: string[] = [];
  player.__getEmitter().addListener('onPlaybackStateChange', () => {
    events.push('state');
  });
  player.release();
  video.dispatchEvent(new Event('pause'));
  expect(events).toEqual([]);
});

test('web: release() stops only its own video', () => {
  const first = playing();
  const second = playing();
  first.player.release();
  expect(second.video.paused).toBe(false);
  expect(second.video.src).toBe('https://x/a.mp4');
});

test('web: a second release() is harmless', () => {
  const { player, video } = playing();
  player.release();
  player.release();
  expect(video.calls).toEqual(['pause', 'remove src', 'load']);
});

test('web: a released player does not come back', async () => {
  const { player, video } = playing();
  player.release();
  video.calls.length = 0;
  await player.replaceSourceAsync('https://x/b.mp4');
  await player.preload();
  player.play();
  expect(video.src).toBe('');
  expect(video.paused).toBe(true);
  expect(video.calls).toEqual([]);
});

test('web: a view that takes a released player does not turn its Media Session on', () => {
  const actions: string[] = [];
  g.window.navigator = {
    mediaSession: {
      setActionHandler: (action: string, handler: unknown) => {
        if (handler) actions.push(action);
      },
      setPositionState: () => {},
    },
  };
  const store = {
    destroyed: false,
    subscribe: () => () => {},
    pause: () => {},
  };
  const { player } = playing();
  player.showNotificationControls = true;
  player.__setStore(store);
  expect(actions).toContain('play');
  player.release();
  actions.length = 0;
  player.__setStore(store);
  expect(actions).toEqual([]);
});

test('web: a view that lets go of the player does not stop it', () => {
  // Two views can show one player, and Strict Mode takes a view off and puts it back.
  const { player, video } = playing();
  player.__setStore(null);
  expect(video.paused).toBe(false);
  expect(video.src).toBe('https://x/a.mp4');
});

test('play() waits while it is held, and pause() takes it back', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const { video } = player._media;
  player.__holdPlay();
  player.play();
  expect(video.paused).toBe(true);
  player.__resumeHeldPlay();
  expect(video.paused).toBe(false);

  const second = new VideoPlayer('https://x/a.mp4');
  second.__holdPlay();
  second.play();
  second.pause();
  second.__resumeHeldPlay();
  expect(second._media.video.paused).toBe(true);
});
