import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

const textTrack = (kind: string, label: string, mode: string) => ({
  kind,
  label,
  language: 'en',
  id: '',
  mode,
});

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  textTracks: any = Object.assign(new EventTarget(), { length: 0 });
  setTracks(tracks: any[]) {
    tracks.forEach((track, i) => (this.textTracks[i] = track));
    this.textTracks.length = tracks.length;
  }
  removeAttribute() {}
  querySelectorAll() {
    return [];
  }
  pause() {}
  load() {}
}

let video: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = {
    createElement: () => (video = new FakeVideo()),
  };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

test('web: timed metadata is not listed as a text track', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.setTracks([
    textTrack('metadata', 'ID3', 'hidden'),
    textTrack('subtitles', 'English', 'showing'),
  ]);
  expect(player.getAvailableTextTracks().map((t: any) => t.label)).toEqual([
    'English',
  ]);
});

test('web: turning subtitles off leaves timed metadata on', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const metadata = textTrack('metadata', 'ID3', 'hidden');
  const english = textTrack('subtitles', 'English', 'showing');
  video.setTracks([metadata, english]);
  player.selectTextTrack(null);
  expect(english.mode).toBe('disabled');
  expect(metadata.mode).toBe('hidden');
});
