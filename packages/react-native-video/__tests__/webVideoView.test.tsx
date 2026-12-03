import { test, expect, mock, beforeEach, afterEach } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import './helpers/nativeMocks';

// The web VideoView (VideoView.web.tsx) with video.js replaced by fakes: the player's <video> goes
// into the view with the object-fit of resizeMode, `controls` wraps it in the video.js skin, and
// PlayerBridge hands the video.js store to the player while the view is mounted. The web sources
// need the DOM lib, which the test tsconfig leaves out, so the path is not a literal.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).__DEV__ = false;

const stores: any[] = [];
const fakeContainer = { id: 'container' };
mock.module('@videojs/react', () => ({
  createPlayer: () => ({
    Provider: ({ children }: any) => children,
    Container: React.forwardRef(({ children }: any, _ref) =>
      React.createElement('Container', null, children)
    ),
  }),
  videoFeatures: [],
  usePlayerContext: () => {
    const [store] = React.useState(() => {
      const created = {
        attached: [] as unknown[],
        detached: 0,
        attach(target: unknown) {
          this.attached.push(target);
          return () => this.detached++;
        },
      };
      stores.push(created);
      return created;
    });
    return { store, container: fakeContainer };
  },
  useMediaAttach: () => undefined,
}));
mock.module('@videojs/react/video', () => ({
  VideoSkin: ({ children }: any) =>
    React.createElement('VideoSkin', null, children),
}));
mock.module('@videojs/react/video/skin.css', () => ({}));

const viewPath: string = '../src/core/video-view/VideoView.web';
const { default: VideoView } = await import(viewPath);

const g = globalThis as any;
const saved = { document: g.document };
beforeEach(() => {
  stores.length = 0;
  g.document = {};
});
afterEach(() => {
  g.document = saved.document;
});

class FakeNode {
  children: unknown[] = [];
  appendChild(child: any) {
    child.parentNode = this;
    this.children.push(child);
  }
}

function fakePlayer() {
  const video = Object.assign(new EventTarget(), {
    style: {} as Record<string, string>,
    readyState: 0,
    parentNode: null as unknown,
    remove() {},
  });
  const setStores: unknown[] = [];
  return {
    video,
    setStores,
    status: 'idle',
    __getMedia: () => video,
    __getEmitter: () => ({ __addListener: () => ({ remove() {} }) }),
    __setStore: (store: unknown) => setStores.push(store),
    __removeStore: () => {}, // what the view calls on unmount once #5487 lands
    addEventListener: () => ({ remove() {} }),
  };
}

function render(props: Record<string, unknown>) {
  const node = new FakeNode();
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<VideoView {...props} />, {
      createNodeMock: () => Object.assign(node, { children: node.children }),
    });
  });
  return { renderer, node };
}

test('web: the player video goes into the view, with the object-fit of resizeMode', () => {
  const player = fakePlayer();
  const { renderer, node } = render({ player, resizeMode: 'cover' });
  expect(node.children).toContain(player.video);
  expect(player.video.style.objectFit).toBe('cover');
  for (const [mode, fit] of [
    ['contain', 'contain'],
    ['stretch', 'fill'],
    ['none', 'contain'],
  ]) {
    act(() => renderer.update(<VideoView player={player} resizeMode={mode} />));
    expect(player.video.style.objectFit).toBe(fit!);
  }
});

test('web: resizeMode defaults to none, shown as contain', () => {
  const player = fakePlayer();
  render({ player });
  expect(player.video.style.objectFit).toBe('contain');
});

test('web: controls wrap the video in the video.js skin', () => {
  const player = fakePlayer();
  const { renderer } = render({ player });
  expect(renderer.root.findAllByType('VideoSkin' as any)).toHaveLength(0);
  act(() => renderer.update(<VideoView player={player} controls />));
  expect(renderer.root.findAllByType('VideoSkin' as any)).toHaveLength(1);
});

// What the player does when a view unmounts (__setStore(null)) is left out: #5487 changes it.
test('web: the view attaches its store to the video and hands it to the player, and detaches it on unmount', () => {
  const player = fakePlayer();
  const { renderer } = render({ player });
  const store = stores[0];
  expect(store.attached).toEqual([
    { media: player.video, container: fakeContainer },
  ]);
  expect(player.setStores).toEqual([store]);
  act(() => renderer.unmount());
  expect(store.detached).toBe(1);
});

test('web: a new player on a mounted view gets the store, attached to its own video', () => {
  const a = fakePlayer();
  const b = fakePlayer();
  const { renderer } = render({ player: a });
  act(() => renderer.update(<VideoView player={b} />));
  expect(b.setStores).toEqual([stores[0]]);
  expect(stores[0].attached.at(-1).media).toBe(b.video);
  expect(stores[0].detached).toBe(1);
});
