import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks, viewManagers } from './helpers/nativeMocks';
import { VideoComponentError } from '../src/core/types/VideoError';

// What VideoView hands to the native view manager: the prop defaults, the ref methods and the view
// event listeners (from props and from ref.addEventListener).

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const nativePlayer = { name: 'native-player' };
const player = { __getNativePlayer: () => nativePlayer } as any;
const encoded = (code: string, message: string) => `{%@${code}::${message}@%}`;

function mount(props: Record<string, unknown> = {}, reportId = true) {
  const ref = React.createRef<any>();
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(VideoView as any, { player, ref, ...props })
    );
  });
  if (reportId) {
    const native = renderer.root.findByType('RNCVideoView' as any);
    act(() => {
      native.props.onNitroIdChange({
        nativeEvent: { nitroId: native.props.nitroId },
      });
    });
  }
  return { renderer, ref };
}

const manager = () => viewManagers.created.at(-1)! as any;
const listenerCount = (method: string) =>
  manager().listeners.get(method)?.size ?? 0;

test('native gets the documented defaults when no prop is set', () => {
  mount();
  const m = manager();
  expect(m.player).toBe(nativePlayer);
  expect({
    controls: m.controls,
    pictureInPicture: m.pictureInPicture,
    autoEnterPictureInPicture: m.autoEnterPictureInPicture,
    resizeMode: m.resizeMode,
    keepScreenAwake: m.keepScreenAwake,
    surfaceType: m.surfaceType,
    fullscreenOrientation: m.fullscreenOrientation,
    fullscreenAutorotate: m.fullscreenAutorotate,
    subtitleStyle: m.subtitleStyle,
  }).toEqual({
    controls: false,
    pictureInPicture: false,
    autoEnterPictureInPicture: false,
    resizeMode: 'none',
    keepScreenAwake: true,
    surfaceType: 'surface',
    fullscreenOrientation: 'all',
    fullscreenAutorotate: true,
    subtitleStyle: {},
  });
});

test('set props reach native as given', () => {
  mount({
    controls: true,
    pictureInPicture: true,
    autoEnterPictureInPicture: true,
    resizeMode: 'cover',
    keepScreenAwake: false,
    surfaceType: 'texture',
    fullscreenOrientation: 'landscape',
    fullscreenAutorotate: false,
  });
  const m = manager();
  expect([
    m.controls,
    m.pictureInPicture,
    m.autoEnterPictureInPicture,
    m.resizeMode,
    m.keepScreenAwake,
    m.surfaceType,
    m.fullscreenOrientation,
    m.fullscreenAutorotate,
  ]).toEqual([true, true, true, 'cover', false, 'texture', 'landscape', false]);
});

test('the ref methods call the view manager', () => {
  const { ref } = mount();
  const calls: string[] = [];
  for (const name of [
    'enterFullscreen',
    'exitFullscreen',
    'enterPictureInPicture',
    'exitPictureInPicture',
  ]) {
    manager()[name] = () => calls.push(name);
  }
  manager().canEnterPictureInPicture = () => true;
  ref.current.enterFullscreen();
  ref.current.exitFullscreen();
  ref.current.enterPictureInPicture();
  ref.current.exitPictureInPicture();
  expect(ref.current.canEnterPictureInPicture()).toBe(true);
  expect(calls).toEqual([
    'enterFullscreen',
    'exitFullscreen',
    'enterPictureInPicture',
    'exitPictureInPicture',
  ]);
});

test('a ref method before native reported the view throws view/not-found', () => {
  const { ref } = mount({}, false);
  try {
    ref.current.enterFullscreen();
    throw new Error('expected throw');
  } catch (e) {
    // The class is a separate fix: this one is thrown as a plain VideoError.
    expect((e as VideoComponentError).code).toBe('view/not-found');
  }
});

test('a native error from a ref method is parsed', () => {
  const { ref } = mount();
  manager().enterPictureInPicture = () => {
    throw new Error(
      encoded('view/picture-in-picture-not-supported', 'no PiP here')
    );
  };
  try {
    ref.current.enterPictureInPicture();
    throw new Error('expected throw');
  } catch (e) {
    expect(e).toBeInstanceOf(VideoComponentError);
    expect((e as VideoComponentError).code).toBe(
      'view/picture-in-picture-not-supported'
    );
  }
});

test('ref.addEventListener subscribes each view event at native, and remove() drops it', () => {
  const { ref } = mount();
  for (const [event, method] of [
    ['onPictureInPictureChange', 'addOnPictureInPictureChangeListener'],
    ['onFullscreenChange', 'addOnFullscreenChangeListener'],
    ['willEnterFullscreen', 'addWillEnterFullscreenListener'],
    ['willExitFullscreen', 'addWillExitFullscreenListener'],
    ['willEnterPictureInPicture', 'addWillEnterPictureInPictureListener'],
    ['willExitPictureInPicture', 'addWillExitPictureInPictureListener'],
  ] as const) {
    const sub = ref.current.addEventListener(event, () => {});
    expect(listenerCount(method)).toBe(1);
    sub.remove();
    expect(listenerCount(method)).toBe(0);
  }
  expect(() => ref.current.addEventListener('onLoad', () => {})).toThrow(
    'Unsupported event: onLoad'
  );
});

test('view event props are subscribed while mounted and removed on unmount', () => {
  const props = {
    onFullscreenChange: () => {},
    willEnterFullscreen: () => {},
    onPictureInPictureChange: () => {},
  };
  const { renderer } = mount(props);
  const m = manager();
  expect([
    listenerCount('addOnFullscreenChangeListener'),
    listenerCount('addWillEnterFullscreenListener'),
    listenerCount('addOnPictureInPictureChangeListener'),
    listenerCount('addWillExitFullscreenListener'),
  ]).toEqual([1, 1, 1, 0]);
  act(() => renderer.unmount());
  expect(m.listeners.size).toBe(0);
});
