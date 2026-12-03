import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

/** The part of HTMLVideoElement that the player uses. */
class FakeVideo extends EventTarget {
  paused = true;
  readyState = 4;
  HAVE_FUTURE_DATA = 3;
  currentTime = 0;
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
    delete this.attributes[name];
  }
  querySelectorAll() {
    return [];
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  load() {}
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

// `player.source` (and any VideoPlayerSourceBase) keeps the settings in `config`, as the native
// source object does. The web player read them from the top level, so a source handed from one
// player to another lost its start position, subtitles and metadata.
const sourceBase = {
  uri: 'https://x/b.mp4',
  config: {
    uri: 'https://x/b.mp4',
    startPosition: 3000,
    metadata: { title: 'Episode 2' },
  },
  getAssetInformationAsync: async () => ({}),
};

test('web: a source object keeps its config when another player takes it', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const video = videos[videos.length - 1]!;
  await player.replaceSourceAsync(sourceBase);
  expect(video.src).toBe('https://x/b.mp4');
  expect(player.source.config.metadata).toEqual({ title: 'Episode 2' });

  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(3);
});

test('web: a player created from a source object keeps its config', () => {
  const player = new VideoPlayer(sourceBase);
  const video = videos[videos.length - 1]!;
  expect(player.source.config.startPosition).toBe(3000);
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(3);
});

test('web: the source of one player plays in another with the same config', async () => {
  const first = new VideoPlayer({
    uri: 'https://x/c.mp4',
    metadata: { title: 'Shared' },
  });
  const second = new VideoPlayer('https://x/a.mp4');
  await second.replaceSourceAsync(first.source);
  expect(second.source.uri).toBe('https://x/c.mp4');
  expect(second.source.config.metadata).toEqual({ title: 'Shared' });
});
