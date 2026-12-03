import { test, expect } from 'bun:test';

// WebMediaProxy reads and writes through the video.js store while a VideoView has attached one,
// and through the <video> element otherwise, also once that store is destroyed. The web sources
// need the DOM lib, which the test tsconfig leaves out, so the path is not a literal.
const proxyPath: string = '../src/core/web/WebMediaProxy';
const { WebMediaProxy } = await import(proxyPath);

const element = () => ({
  paused: true,
  currentTime: 1,
  duration: 10,
  volume: 1,
  muted: false,
  playbackRate: 1,
  error: null,
  src: '',
  calls: [] as string[],
  play() {
    this.calls.push('play');
    return Promise.resolve();
  },
  pause() {
    this.calls.push('pause');
  },
  removeAttribute(name: string) {
    this.calls.push(`remove ${name}`);
  },
  load() {
    this.calls.push('load');
  },
});

const store = () => ({
  destroyed: false,
  paused: false,
  currentTime: 5,
  duration: 20,
  volume: 0.5,
  muted: true,
  playbackRate: 2,
  error: null,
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
  },
  setVolume(v: number) {
    this.calls.push(['setVolume', v]);
  },
  setPlaybackRate(v: number) {
    this.calls.push(['setPlaybackRate', v]);
  },
  loadSource(src: string) {
    this.calls.push(['loadSource', src]);
  },
});

test('web: without a store the element is read and written', () => {
  const video = element();
  const media = new WebMediaProxy(video);
  expect([media.currentTime, media.duration, media.volume]).toEqual([1, 10, 1]);
  media.seek(3);
  media.setVolume(0.2);
  media.setPlaybackRate(1.5);
  media.loadSource('https://x/a.mp4');
  media.pause();
  expect(video.currentTime).toBe(3);
  expect(video.volume).toBe(0.2);
  expect(video.playbackRate).toBe(1.5);
  expect(video.src).toBe('https://x/a.mp4');
  expect(video.calls).toEqual(['pause']);
});

test('web: with a store attached, reads and writes go to the store', () => {
  const video = element();
  const s = store();
  const media = new WebMediaProxy(video);
  media.setStore(s);
  expect([media.paused, media.currentTime, media.volume, media.muted]).toEqual([
    false,
    5,
    0.5,
    true,
  ]);
  media.seek(7);
  media.setVolume(0.9);
  media.setPlaybackRate(0.5);
  media.loadSource('https://x/b.mp4');
  media.play();
  expect(s.calls).toEqual([
    ['seek', 7],
    ['setVolume', 0.9],
    ['setPlaybackRate', 0.5],
    ['loadSource', 'https://x/b.mp4'],
    ['play'],
  ]);
  expect(video.calls).toEqual([]);
});

test('web: a destroyed store falls back to the element', () => {
  const video = element();
  const s = store();
  const media = new WebMediaProxy(video);
  media.setStore(s);
  s.destroyed = true;
  expect(media.currentTime).toBe(1);
  media.seek(2);
  expect(video.currentTime).toBe(2);
  expect(s.calls).toEqual([]);
});

test('web: unload() stops the element and drops its source, also with a store', () => {
  const video = element();
  const media = new WebMediaProxy(video);
  media.setStore(store());
  media.unload();
  expect(video.calls).toEqual(['pause', 'remove src', 'load']);
});
