import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// selectAudioTrack(undefined) and selectVideoTrack(undefined) mean the default track on iOS and
// Android. On web they turned every track off: no sound, or no picture. The web sources need the
// DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

const audio = (id: string, kind: string, enabled = false) => ({
  id,
  kind,
  label: id,
  language: '',
  enabled,
});
const video = (id: string, kind: string, selected = false) => ({
  id,
  kind,
  label: id,
  language: '',
  selected,
});

const list = (items: object[]): any =>
  Object.assign(new EventTarget(), { ...items, length: items.length });

class FakeVideo extends EventTarget {
  paused = true;
  readyState = 0;
  src = '';
  textTracks: any = list([]);
  audioTracks: any = list([]);
  videoTracks: any = list([]);
  removeAttribute() {}
  querySelectorAll() {
    return [];
  }
  pause() {}
  load() {}
}

let element: FakeVideo;
beforeEach(() => {
  g.window = {};
  g.document = { createElement: () => (element = new FakeVideo()) };
});
afterEach(() => {
  g.window = saved.window;
  g.document = saved.document;
});

const enabled = () =>
  Array.from({ length: element.audioTracks.length }, (_, i) => {
    return element.audioTracks[i].enabled;
  });
const selected = () =>
  Array.from({ length: element.videoTracks.length }, (_, i) => {
    return element.videoTracks[i].selected;
  });

test('web: selectAudioTrack(undefined) goes back to the main track', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  element.audioTracks = list([
    audio('commentary', 'commentary'),
    audio('en', 'main'),
    audio('de', 'translation'),
  ]);
  player.selectAudioTrack('de');
  expect(enabled()).toEqual([false, false, true]);
  player.selectAudioTrack(undefined);
  expect(enabled()).toEqual([false, true, false]);
  expect(player.selectedAudioTrackId).toBe('en');
});

test('web: without a main track, undefined picks the first one', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  element.audioTracks = list([audio('a', ''), audio('b', '', true)]);
  player.selectAudioTrack(undefined);
  expect(enabled()).toEqual([true, false]);
});

test('web: an audio id that is not in the list leaves the selection alone', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  element.audioTracks = list([audio('en', 'main', true), audio('de', '')]);
  player.selectAudioTrack('fr');
  expect(enabled()).toEqual([true, false]);
});

test('web: selectVideoTrack(undefined) keeps a picture', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  element.videoTracks = list([video('main', 'main'), video('sign', 'sign')]);
  player.selectVideoTrack('sign');
  expect(selected()).toEqual([false, true]);
  player.selectVideoTrack(undefined);
  expect(selected()).toEqual([true, false]);
  player.selectVideoTrack('missing');
  expect(selected()).toEqual([true, false]);
});

test('web: selectTextTrack(null) still turns subtitles off', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const track = { id: 'en', kind: 'subtitles', label: 'en', mode: 'showing' };
  element.textTracks = list([track]);
  player.selectTextTrack(null);
  expect(track.mode).toBe('disabled');
});

test('web: the second of two audio tracks with the same label can be picked (ids from #5483)', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const english = (kind: string, enabled = false) => ({
    id: '',
    kind,
    label: 'English',
    language: 'en',
    enabled,
  });
  element.audioTracks = list([english('main', true), english('commentary')]);
  const ids = player.getAvailableAudioTracks().map((t: any) => t.id);
  expect(ids).toEqual(['English', 'English#1']);
  player.selectAudioTrack(ids[1]);
  expect(enabled()).toEqual([false, true]);
  expect(player.selectedAudioTrackId).toBe('English#1');
  player.selectAudioTrack(undefined);
  expect(enabled()).toEqual([true, false]);
});
