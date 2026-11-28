import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks } from './helpers/nativeMocks';
import type { VideoViewRef } from '../src/core/video-view/VideoViewProps';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const player = { __getNativePlayer: () => ({ name: 'native-player' }) } as any;

function mount(props: Record<string, unknown> = {}) {
  const ref = React.createRef<VideoViewRef>();
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(VideoView as any, { player, ref, ...props })
    );
  });
  return { renderer, ref };
}

// What the native view got: Nitro callbacks are `{ f }` wrappers.
const native = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findByType('ReactNativeVideoView' as any).props;

test('a native event reaches the prop callback and every ref listener', () => {
  const calls: string[] = [];
  const { renderer, ref } = mount({
    onFullscreenChange: (fullscreen: boolean) =>
      calls.push(`prop:${fullscreen}`),
  });
  const subscription = ref.current!.addEventListener(
    'onFullscreenChange',
    (fullscreen) => calls.push(`listener:${fullscreen}`)
  );

  act(() => native(renderer).onFullscreenChange.f(true));
  expect(calls).toEqual(['prop:true', 'listener:true']);

  subscription.remove();
  act(() => native(renderer).onFullscreenChange.f(false));
  expect(calls).toEqual(['prop:true', 'listener:true', 'prop:false']);
});

test('the latest prop callback is called, through the same native callback object', () => {
  const calls: string[] = [];
  const { renderer } = mount({
    willEnterFullscreen: () => calls.push('first'),
  });
  const before = native(renderer).willEnterFullscreen;

  act(() =>
    renderer.update(
      React.createElement(VideoView as any, {
        player,
        willEnterFullscreen: () => calls.push('second'),
      })
    )
  );
  // Same object, so Nitro does not set the prop on the native view again.
  expect(native(renderer).willEnterFullscreen).toBe(before);
  act(() => before.f());
  expect(calls).toEqual(['second']);
});

test('after unmount, an event the native view still sends reaches nobody', () => {
  const calls: string[] = [];
  const { renderer, ref } = mount({
    onFullscreenChange: () => calls.push('prop'),
  });
  ref.current!.addEventListener('onFullscreenChange', () =>
    calls.push('listener')
  );
  const lateEvent = native(renderer).onFullscreenChange.f;

  act(() => renderer.unmount());
  lateEvent(false);
  expect(calls).toEqual([]);
});

test('ref methods before the native view is mounted throw view/not-found', () => {
  const { ref } = mount();
  // The mock never calls hybridRef, like a native view that is not mounted yet.
  expect(() => ref.current!.enterFullscreen()).toThrow();
});

test('an unknown event name is refused', () => {
  const { ref } = mount();
  expect(() =>
    ref.current!.addEventListener('onNothing' as any, () => {})
  ).toThrow('Unsupported event');
});
