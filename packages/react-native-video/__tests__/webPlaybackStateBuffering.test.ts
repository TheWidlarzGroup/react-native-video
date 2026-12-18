import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

const HAVE_CURRENT_DATA = 2;
const HAVE_FUTURE_DATA = 3;

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  HAVE_FUTURE_DATA = HAVE_FUTURE_DATA;
  currentTime = 0;
  buffered = { length: 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  src = '';
  removeAttribute() {}
  querySelectorAll() {
    return [];
  }
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  load() {}
  // The element reaches a ready state and says so.
  reach(readyState: number, event: string) {
    this.readyState = readyState;
    this.dispatchEvent(new Event(event));
  }
}

let video: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = { createElement: () => (video = new FakeVideo()) };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

const record = (player: any) => {
  const states: string[] = [];
  player
    .__getEmitter()
    .addListener(
      'onPlaybackStateChange',
      (s: { isPlaying: boolean; isBuffering: boolean }) =>
        states.push(
          `${s.isPlaying ? 'playing' : 'not playing'}${s.isBuffering ? ', buffering' : ''}`
        )
    );
  return states;
};

test('web: play before the data comes is buffering, then playing (as on iOS and Android)', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const states = record(player);
  player.play();
  video.reach(HAVE_FUTURE_DATA, 'canplay');
  video.dispatchEvent(new Event('playing'));
  expect(states).toEqual(['not playing, buffering', 'playing']);
});

test('web: a stall while playing is reported, and the end of it', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.readyState = HAVE_FUTURE_DATA;
  const states = record(player);
  player.play();
  video.reach(HAVE_CURRENT_DATA, 'waiting');
  video.reach(HAVE_FUTURE_DATA, 'canplay');
  video.dispatchEvent(new Event('playing'));
  expect(states).toEqual(['playing', 'not playing, buffering', 'playing']);
});

test('web: the same state is not sent twice', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.readyState = HAVE_FUTURE_DATA;
  const states = record(player);
  player.play();
  video.dispatchEvent(new Event('playing'));
  video.dispatchEvent(new Event('canplay'));
  player.pause();
  video.dispatchEvent(new Event('canplay'));
  expect(states).toEqual(['playing', 'not playing']);
});
