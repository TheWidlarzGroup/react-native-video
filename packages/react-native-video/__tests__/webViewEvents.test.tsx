import { test, expect, beforeEach, afterEach } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

// The web view events (useViewEvents.web.ts): the container's fullscreenchange and the video's
// enter/leave Picture in Picture events become the VideoView callbacks, which always see the latest
// props and are removed on unmount. The web sources need the DOM lib, which the test tsconfig leaves
// out, so the path is not a literal.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).__DEV__ = false;

const viewEventsPath: string = '../src/core/video-view/useViewEvents.web';
const { useViewEvents, addViewEventListener } = await import(viewEventsPath);

const g = globalThis as any;
const saved = { document: g.document };

class FakeElement extends EventTarget {
  children: FakeElement[] = [];
  contains(el: unknown) {
    return el === this || this.children.includes(el as FakeElement);
  }
}

function fakePlayer() {
  const listeners = new Map<string, Set<(...a: any[]) => void>>();
  const emitter = {
    __addListener(event: string, cb: (...a: any[]) => void) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(cb);
      return { remove: () => set.delete(cb) };
    },
    __emit(event: string, ...args: any[]) {
      listeners.get(event)?.forEach((cb) => cb(...args));
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
  const video = new FakeElement();
  return {
    video,
    emitter,
    __getEmitter: () => emitter,
    __getMedia: () => video,
  };
}

let container: FakeElement;
beforeEach(() => {
  container = new FakeElement();
  g.document = { fullscreenElement: null };
});
afterEach(() => {
  g.document = saved.document;
});

function Host({ player, ...props }: any) {
  const ref = React.useRef(container);
  useViewEvents(player, ref, props);
  return null;
}

function render(player: ReturnType<typeof fakePlayer>, props: object) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<Host player={player} {...props} />);
  });
  return renderer;
}

const fullscreenProps = (log: unknown[]) => ({
  willEnterFullscreen: () => log.push('willEnter'),
  willExitFullscreen: () => log.push('willExit'),
  onFullscreenChange: (v: boolean) => log.push(['change', v]),
});

test('web: fullscreen of the view (or an element in it) reports enter, then exit', () => {
  const player = fakePlayer();
  const log: unknown[] = [];
  render(player, fullscreenProps(log));
  g.document.fullscreenElement = container;
  container.dispatchEvent(new Event('fullscreenchange'));
  g.document.fullscreenElement = null;
  container.dispatchEvent(new Event('fullscreenchange'));
  const inner = new FakeElement();
  container.children.push(inner);
  g.document.fullscreenElement = inner;
  container.dispatchEvent(new Event('fullscreenchange'));
  expect(log).toEqual([
    'willEnter',
    ['change', true],
    'willExit',
    ['change', false],
    'willEnter',
    ['change', true],
  ]);
});

test('web: Picture in Picture events of the video report enter and exit', () => {
  const player = fakePlayer();
  const log: unknown[] = [];
  render(player, {
    willEnterPictureInPicture: () => log.push('willEnter'),
    willExitPictureInPicture: () => log.push('willExit'),
    onPictureInPictureChange: (v: boolean) => log.push(['change', v]),
  });
  player.video.dispatchEvent(new Event('enterpictureinpicture'));
  player.video.dispatchEvent(new Event('leavepictureinpicture'));
  expect(log).toEqual([
    'willEnter',
    ['change', true],
    'willExit',
    ['change', false],
  ]);
});

test('web: a new callback prop is used without subscribing again', () => {
  const player = fakePlayer();
  const calls: string[] = [];
  const renderer = render(player, {
    onPictureInPictureChange: () => calls.push('first'),
  });
  const subscriptions = player.emitter.count();
  act(() => {
    renderer.update(
      <Host
        player={player}
        onPictureInPictureChange={() => calls.push('second')}
      />
    );
  });
  player.video.dispatchEvent(new Event('enterpictureinpicture'));
  expect(calls).toEqual(['second']);
  expect(player.emitter.count()).toBe(subscriptions);
});

test('web: unmount removes the DOM listeners and the subscriptions', () => {
  const player = fakePlayer();
  const log: unknown[] = [];
  const renderer = render(player, fullscreenProps(log));
  act(() => renderer.unmount());
  g.document.fullscreenElement = container;
  container.dispatchEvent(new Event('fullscreenchange'));
  player.video.dispatchEvent(new Event('enterpictureinpicture'));
  expect(log).toEqual([]);
  expect(player.emitter.count()).toBe(0);
});

test('web: addViewEventListener subscribes on the player emitter and can be removed', () => {
  const player = fakePlayer();
  const seen: boolean[] = [];
  const sub = addViewEventListener(player, 'onFullscreenChange', (v: boolean) =>
    seen.push(v)
  );
  player.emitter.__emit('onFullscreenChange', true);
  sub.remove();
  player.emitter.__emit('onFullscreenChange', false);
  expect(seen).toEqual([true]);
});
