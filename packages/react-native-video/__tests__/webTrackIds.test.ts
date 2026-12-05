import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// Web text track ids were `id || label`. Two tracks without an id and with the same label (two
// external subtitles both called "English") had the same id, and selecting one showed both. The web
// sources need the DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

const track = (label: string, id = '') =>
  Object.assign(new EventTarget(), {
    kind: 'subtitles',
    id,
    label,
    language: 'en',
    mode: 'disabled',
    activeCues: null,
  });

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  textTracks: any = Object.assign(new EventTarget(), { length: 0 });
  setTracks(tracks: ReturnType<typeof track>[]) {
    tracks.forEach((t, i) => (this.textTracks[i] = t));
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
  g.document = { createElement: () => (video = new FakeVideo()) };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

test('web: two tracks with the same label get different ids, and only the selected one shows', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const first = track('English');
  const second = track('English');
  video.setTracks([first, second, track('Spanish')]);

  const ids = player.getAvailableTextTracks().map((t: any) => t.id);
  expect(ids).toEqual(['English', 'English#1', 'Spanish']);

  player.selectTextTrack(player.getAvailableTextTracks()[1]);
  expect([first.mode, second.mode]).toEqual(['disabled', 'showing']);
  expect(player.selectedTrack.id).toBe('English#1');
});

test('web: a track with its own id keeps it, and one without id and label gets its index', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  video.setTracks([track('English', 'en-cc'), track('')]);
  expect(player.getAvailableTextTracks().map((t: any) => t.id)).toEqual([
    'en-cc',
    '1',
  ]);
});

test('web: onTrackChange reports the same id as the list', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const second = track('English');
  video.setTracks([track('English'), second]);
  const reported: (string | null)[] = [];
  player
    .__getEmitter()
    .addListener('onTrackChange', (t: any) => reported.push(t?.id ?? null));
  player.selectTextTrack(player.getAvailableTextTracks()[1]);
  video.textTracks.dispatchEvent(new Event('change'));
  expect(reported).toEqual(['English#1']);
});
