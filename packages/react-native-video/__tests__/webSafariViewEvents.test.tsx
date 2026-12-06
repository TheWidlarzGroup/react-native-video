import { test, expect, beforeEach, afterEach } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

// Safari's fullscreen and picture in picture events on a web VideoView (useViewEvents.web.ts):
// the iPhone puts only the <video> in fullscreen (webkitbeginfullscreen/webkitendfullscreen),
// older desktop Safari has webkitfullscreenchange, and Safari reports picture in picture through
// webkitpresentationmodechanged, next to the standard events. Each change reaches the view once.
// The web sources need the DOM lib, which the test tsconfig leaves out, so the path is not a
// literal.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).__DEV__ = false;

const viewEventsPath: string = '../src/core/video-view/useViewEvents.web';
const { useViewEvents } = await import(viewEventsPath);

const g = globalThis as any;
const saved = { document: g.document };

class FakeElement extends EventTarget {
  children: FakeElement[] = [];
  webkitPresentationMode = 'inline';
  webkitDisplayingFullscreen = false;
  contains(el: unknown) {
    return el === this || this.children.includes(el as FakeElement);
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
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
  };
  const video = new FakeElement();
  return { video, __getEmitter: () => emitter, __getMedia: () => video };
}

let container: FakeElement;
beforeEach(() => {
  container = new FakeElement();
  g.document = { fullscreenElement: null, pictureInPictureElement: null };
});
afterEach(() => {
  g.document = saved.document;
});

function Host({ player, ...props }: any) {
  const ref = React.useRef(container);
  useViewEvents(player, ref, props);
  return null;
}

function mount() {
  const player = fakePlayer();
  const log: unknown[] = [];
  act(() => {
    TestRenderer.create(
      <Host
        player={player}
        willEnterFullscreen={() => log.push('willEnterFullscreen')}
        willExitFullscreen={() => log.push('willExitFullscreen')}
        onFullscreenChange={(v: boolean) => log.push(['fullscreen', v])}
        willEnterPictureInPicture={() => log.push('willEnterPip')}
        willExitPictureInPicture={() => log.push('willExitPip')}
        onPictureInPictureChange={(v: boolean) => log.push(['pip', v])}
      />
    );
  });
  return { player, video: player.video, log };
}

test('web (iPhone Safari): the video entering and leaving fullscreen reaches the view', () => {
  const { video, log } = mount();
  video.webkitDisplayingFullscreen = true;
  video.fire('webkitbeginfullscreen');
  video.webkitDisplayingFullscreen = false;
  video.fire('webkitendfullscreen');
  expect(log).toEqual([
    'willEnterFullscreen',
    ['fullscreen', true],
    'willExitFullscreen',
    ['fullscreen', false],
  ]);
});

test('web (older desktop Safari): webkitfullscreenchange with the prefixed element', () => {
  const { log } = mount();
  g.document.webkitFullscreenElement = container;
  container.fire('webkitfullscreenchange');
  g.document.webkitFullscreenElement = null;
  container.fire('webkitfullscreenchange');
  expect(log).toEqual([
    'willEnterFullscreen',
    ['fullscreen', true],
    'willExitFullscreen',
    ['fullscreen', false],
  ]);
});

test('web (Safari): standard and webkit fullscreen events for one change report it once', () => {
  const { log } = mount();
  g.document.fullscreenElement = container;
  g.document.webkitFullscreenElement = container;
  container.fire('fullscreenchange');
  container.fire('webkitfullscreenchange');
  expect(log).toEqual(['willEnterFullscreen', ['fullscreen', true]]);
});

test('web (Safari): picture in picture by presentation mode, once even with the standard events', () => {
  const { video, log } = mount();
  video.webkitPresentationMode = 'picture-in-picture';
  video.fire('webkitpresentationmodechanged');
  video.fire('enterpictureinpicture');
  video.webkitPresentationMode = 'inline';
  video.fire('leavepictureinpicture');
  video.fire('webkitpresentationmodechanged');
  expect(log).toEqual([
    'willEnterPip',
    ['pip', true],
    'willExitPip',
    ['pip', false],
  ]);
});

test('web (Safari): the video going fullscreen by presentation mode is not picture in picture', () => {
  const { video, log } = mount();
  video.webkitPresentationMode = 'fullscreen';
  video.fire('webkitpresentationmodechanged');
  expect(log).toEqual([]);
});

test('web: the standard events alone still work', () => {
  const { video, log } = mount();
  g.document.fullscreenElement = container;
  container.fire('fullscreenchange');
  video.fire('enterpictureinpicture');
  expect(log).toEqual([
    'willEnterFullscreen',
    ['fullscreen', true],
    'willEnterPip',
    ['pip', true],
  ]);
});
