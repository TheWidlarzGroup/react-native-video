import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web player's source handling (VideoPlayer.web.ts): external subtitles become <track>
// elements, a new source replaces them, startPosition is applied once the metadata of that source
// is there, and invalid sources and calls after release change nothing. The web sources need the
// DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeTrack {
  kind = '';
  src = '';
  srclang = '';
  label = '';
  parent: FakeVideo | null = null;
  remove() {
    if (!this.parent) return;
    this.parent.tracks = this.parent.tracks.filter((t) => t !== this);
    this.parent = null;
  }
}

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  networkState = 0;
  preload = '';
  currentTime = 0;
  buffered = { length: 0 };
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  src = '';
  tracks: FakeTrack[] = [];
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  querySelectorAll(selector: string) {
    return selector === 'track' ? [...this.tracks] : [];
  }
  appendChild(track: FakeTrack) {
    track.parent = this;
    this.tracks.push(track);
  }
  pause() {}
  load() {}
}

let video: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = {
    createElement: (tag: string) =>
      tag === 'track' ? new FakeTrack() : (video = new FakeVideo()),
  };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

const subtitles = (...labels: string[]) =>
  labels.map((label) => ({
    uri: `https://x/${label}.vtt`,
    label,
    language: label.slice(0, 2).toLowerCase(),
    type: 'vtt' as const,
  }));

test('web: external subtitles become <track> elements with kind, src, language and label', () => {
  new VideoPlayer({
    uri: 'https://x/a.mp4',
    externalSubtitles: [
      ...subtitles('English'),
      { uri: 'https://x/x.vtt', label: 'Other', type: 'vtt' },
    ],
  });
  expect(video.tracks.map((t) => [t.kind, t.src, t.srclang, t.label])).toEqual([
    ['subtitles', 'https://x/English.vtt', 'en', 'English'],
    ['subtitles', 'https://x/x.vtt', 'und', 'Other'], // no language: und
  ]);
});

test('web: a new source replaces the tracks of the old one', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    externalSubtitles: subtitles('English', 'Spanish'),
  });
  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    externalSubtitles: subtitles('German'),
  });
  expect(video.src).toBe('https://x/b.mp4');
  expect(video.tracks.map((t) => t.label)).toEqual(['German']);
  await player.replaceSourceAsync('https://x/c.mp4');
  expect(video.tracks).toEqual([]);
});

test('web: startPosition is applied when the metadata of that source is there', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    startPosition: 4000,
  });
  expect(video.currentTime).toBe(0);
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(4);
});

test('web: the startPosition of a source replaced before it loaded is not applied', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  await player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    startPosition: 4000,
  });
  await player.replaceSourceAsync('https://x/c.mp4');
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(0);
});

test('web: rapid A → B → C keeps only C: its source, its tracks, no earlier startPosition', async () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    startPosition: 4000,
    externalSubtitles: subtitles('English'),
  });
  player.replaceSourceAsync({
    uri: 'https://x/b.mp4',
    startPosition: 2000,
    externalSubtitles: subtitles('Spanish'),
  });
  await player.replaceSourceAsync({
    uri: 'https://x/c.mp4',
    externalSubtitles: subtitles('German'),
  });
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.src).toBe('https://x/c.mp4');
  expect(video.tracks.map((t) => t.label)).toEqual(['German']);
  expect(video.currentTime).toBe(0);
  expect(player.source.uri).toBe('https://x/c.mp4');
});

test('web: a number source (a require() asset) is refused and the current source stays', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const error = console.error;
  const errors: string[] = [];
  console.error = (message: string) => errors.push(message);
  try {
    await player.replaceSourceAsync(42);
  } finally {
    console.error = error;
  }
  expect(video.src).toBe('https://x/a.mp4');
  expect(errors).toHaveLength(1);
});

test('web: replaceSourceAsync(null) unloads, and a later source loads again', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  await player.replaceSourceAsync(null);
  expect(video.src).toBe('');
  expect(player.source.uri).toBe('');
  await player.replaceSourceAsync('https://x/b.mp4');
  expect(video.src).toBe('https://x/b.mp4');
});

test('web: after release, sources and play() change nothing', async () => {
  const player = new VideoPlayer('https://x/a.mp4');
  player.release();
  await player.replaceSourceAsync('https://x/b.mp4');
  player.play();
  expect(video.src).toBe('');
  expect(video.paused).toBe(true);
});
