import { test, expect, beforeEach, afterEach } from 'bun:test';
import './helpers/nativeMocks';

// A browser pauses a <video> that leaves the document, so on web a player stopped when its last
// VideoView unmounted. On iOS and Android it plays on without a view. A playing video now moves
// into a hidden holder in document.body, its Media Session goes on from the element, the next
// view takes it back, and release() takes it out. The web sources need the DOM lib, which the
// test tsconfig leaves out, so the paths are not literals.
const parkPath: string = '../src/core/web/parkVideo';
const sessionStorePath: string = '../src/core/web/elementSessionStore';
const webVideoPlayer: string = '../src/core/VideoPlayer.web';
const { parkVideo, unparkVideo } = await import(parkPath);
const { elementSessionStore } = await import(sessionStorePath);
const { VideoPlayer } = await import(webVideoPlayer);

const g = globalThis as any;
const saved = { window: g.window, document: g.document };

class FakeNode extends EventTarget {
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  ownerDocument: any;
  connected = false;
  get parentElement() {
    return this.parentNode;
  }
  get isConnected(): boolean {
    return this.connected || !!this.parentNode?.isConnected;
  }
  appendChild(child: FakeNode) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child: FakeNode) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
}

class FakeVideo extends FakeNode {
  paused = true;
  readyState = 4;
  currentTime = 0;
  duration = 8;
  playbackRate = 1;
  src = '';
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  removeAttribute() {}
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

let doc: any;
let video: FakeVideo;
const session = {
  metadata: null as any,
  playbackState: 'none',
  setActionHandler() {},
  setPositionState() {},
};

beforeEach(() => {
  const body = new FakeNode();
  body.connected = true;
  doc = {
    body,
    createElement: (tag: string) => {
      const node = tag === 'video' ? (video = new FakeVideo()) : new FakeNode();
      node.ownerDocument = doc;
      return node;
    },
  };
  session.metadata = null;
  g.document = doc;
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
  g.document = saved.document;
});

function viewWithPlayingVideo() {
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const v = doc.createElement('video') as FakeVideo;
  container.appendChild(v);
  v.paused = false;
  return { container, v };
}

const holderOf = (v: FakeVideo) =>
  v.parentNode?.hasAttribute('data-react-native-video-holder')
    ? v.parentNode
    : null;

test('web: a playing video of an unmounting view moves to a hidden holder in the document', () => {
  const { container, v } = viewWithPlayingVideo();
  parkVideo(v, container);
  expect(holderOf(v)).not.toBeNull();
  expect(v.isConnected).toBe(true);
  expect(holderOf(v)!.style.width).toBe('0');
});

test('web: a paused video, or one in another container, is left alone', () => {
  const { container, v } = viewWithPlayingVideo();
  v.paused = true;
  parkVideo(v, container);
  expect(v.parentNode).toBe(container);
  v.paused = false;
  parkVideo(v, doc.createElement('div'));
  expect(v.parentNode).toBe(container);
});

test('web: unparking takes the video out of the holder only', () => {
  const { container, v } = viewWithPlayingVideo();
  unparkVideo(v);
  expect(v.parentNode).toBe(container);
  parkVideo(v, container);
  unparkVideo(v);
  expect(v.parentNode).toBeNull();
});

test('web: the element session store reads and drives the element', async () => {
  const v = doc.createElement('video') as FakeVideo;
  const store = elementSessionStore(v);
  let changes = 0;
  const unsubscribe = store.subscribe(() => changes++);
  await store.play();
  v.dispatchEvent(new Event('play'));
  await store.seek(3);
  expect([store.paused, store.currentTime, store.duration]).toEqual([
    false,
    3,
    8,
  ]);
  unsubscribe();
  v.dispatchEvent(new Event('pause'));
  expect(changes).toBe(1);
});

test('web: the last view going away while the video plays keeps the Media Session', () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Keep' },
  });
  player.showNotificationControls = true;
  const storeLike = {
    destroyed: false,
    subscribe: () => () => {},
    loadSource: (s: string) => s,
  };
  player.__setStore(storeLike);
  expect(session.metadata?.title).toBe('Keep');
  // The view unmounted: the video plays on in the holder.
  doc.body.appendChild(video);
  video.paused = false;
  player.__setStore(null);
  expect(session.metadata?.title).toBe('Keep');
});

test('web: the last view going away while paused ends the Media Session, as before', () => {
  const player = new VideoPlayer({
    uri: 'https://x/a.mp4',
    metadata: { title: 'Keep' },
  });
  player.showNotificationControls = true;
  player.__setStore({ destroyed: false, subscribe: () => () => {} });
  player.__setStore(null);
  expect(session.metadata).toBeNull();
});

test('web: release() takes a parked video out of the document', () => {
  const player = new VideoPlayer('https://x/a.mp4');
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  container.appendChild(video);
  video.paused = false;
  parkVideo(video, container);
  player.release();
  expect(video.isConnected).toBe(false);
});
