import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks } from './helpers/nativeMocks';
import {
  DEFAULT_CONTROLS_STYLES,
  type ControlsStyles,
} from '../src/core/types/ControlsStyles';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const nativePlayer = { name: 'native-player' };
const player = { __getNativePlayer: () => nativePlayer } as any;

const view = (props: Record<string, unknown> = {}) =>
  React.createElement(VideoView as any, { player, ...props });

function mount(props: Record<string, unknown> = {}) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(view(props));
  });
  return renderer;
}

// The native video view is a Nitro Hybrid View: its props are the props of this element.
const native = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findByType('ReactNativeVideoView' as any);
const sent = (r: TestRenderer.ReactTestRenderer) =>
  native(r).props.controlsStyles as Record<string, boolean>;

test('without the prop native gets the complete defaults', () => {
  const r = mount();
  expect(sent(r)).toEqual(DEFAULT_CONTROLS_STYLES);
  expect(native(r).props.player).toBe(nativePlayer);
});

test('an empty object, undefined and null all mean the defaults', () => {
  for (const controlsStyles of [{}, undefined, null]) {
    expect(sent(mount({ controlsStyles }))).toEqual(DEFAULT_CONTROLS_STYLES);
  }
});

test('each field reaches native on its own and leaves the others at their defaults', () => {
  for (const key of Object.keys(
    DEFAULT_CONTROLS_STYLES
  ) as (keyof ControlsStyles)[]) {
    // Flip the default, so the two fields that default to true are covered as well.
    const value = !DEFAULT_CONTROLS_STYLES[key];
    const r = mount({ controlsStyles: { [key]: value } });
    expect(sent(r)).toEqual({ ...DEFAULT_CONTROLS_STYLES, [key]: value });
  }
});

test('native always gets all twelve fields as booleans', () => {
  const r = mount({
    controlsStyles: { hideSeekBar: true, hideNext: undefined },
  });
  const styles = sent(r);
  expect(Object.keys(styles).sort()).toEqual(
    Object.keys(DEFAULT_CONTROLS_STYLES).sort()
  );
  expect(Object.keys(styles)).toHaveLength(12);
  for (const value of Object.values(styles)) {
    expect(typeof value).toBe('boolean');
  }
});

test('a changed prop reaches the same native view, and removing it restores the defaults', () => {
  const r = mount({ controlsStyles: { hidePlayPause: true } });
  const first = native(r);
  expect(sent(r).hidePlayPause).toBe(true);

  act(() => {
    r.update(
      view({ controlsStyles: { hidePlayPause: false, hideSeekBar: true } })
    );
  });
  expect(native(r)).toBe(first);
  expect(sent(r)).toEqual({ ...DEFAULT_CONTROLS_STYLES, hideSeekBar: true });

  act(() => {
    r.update(view());
  });
  expect(sent(r)).toEqual(DEFAULT_CONTROLS_STYLES);
});

test('a new object with the same content is the same prop for native', () => {
  // Nitro sends a view prop again only when it is a different value (`!==`).
  const r = mount({
    controlsStyles: { hideFullscreen: true },
    controls: false,
  });
  const before = sent(r);

  act(() => {
    r.update(
      view({ controlsStyles: { hideFullscreen: true }, controls: true })
    );
  });
  expect(sent(r)).toBe(before);
  expect(native(r).props.controls).toBe(true);
});

test('the app object is not changed, and the defaults stay intact', () => {
  const controlsStyles = Object.freeze({ hideRewind: true });
  const r = mount({ controlsStyles });
  expect(controlsStyles).toEqual({ hideRewind: true });
  expect(sent(r)).not.toBe(DEFAULT_CONTROLS_STYLES);
  expect(DEFAULT_CONTROLS_STYLES.hideRewind).toBe(false);
});

test('the native view gets every prop on its first render', () => {
  const r = mount({ controlsStyles: { hideSeekBar: true } });
  const props = native(r).props;
  expect(props.controlsStyles.hideSeekBar).toBe(true);
  for (const name of [
    'controls',
    'pictureInPicture',
    'autoEnterPictureInPicture',
    'resizeMode',
    'keepScreenAwake',
    'surfaceType',
    'fullscreenOrientation',
    'fullscreenAutorotate',
  ]) {
    expect(props[name]).not.toBeUndefined();
  }
  // Event callbacks and the ref are wrapped for Nitro (`{ f }`), never raw functions.
  expect(typeof props.onFullscreenChange.f).toBe('function');
  expect(typeof props.hybridRef.f).toBe('function');
});
