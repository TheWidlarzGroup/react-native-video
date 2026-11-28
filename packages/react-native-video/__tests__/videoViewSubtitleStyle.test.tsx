import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks } from './helpers/nativeMocks';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const player = { __getNativePlayer: () => ({ name: 'native-player' }) } as any;

const view = (props: Record<string, unknown> = {}) =>
  React.createElement(VideoView as any, { player, ...props });

// The native video view is a Nitro Hybrid View: its props are the props of this element.
const sent = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findByType('ReactNativeVideoView' as any).props.subtitleStyle;

test('without the prop native gets an empty style', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(view());
  });
  expect(sent(r)).toEqual({});
});

test('the style reaches native as given', () => {
  const subtitleStyle = { fontScale: 1.5, foregroundColor: '#ffff00' };
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(view({ subtitleStyle }));
  });
  expect(sent(r)).toEqual(subtitleStyle);
});

test('a new object with the same content is not a new value for native', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(view({ subtitleStyle: { fontScale: 2 } }));
  });
  const first = sent(r);

  act(() => {
    r.update(view({ subtitleStyle: { fontScale: 2 } }));
  });
  expect(sent(r)).toBe(first);

  act(() => {
    r.update(view({ subtitleStyle: { fontScale: 3 } }));
  });
  expect(sent(r)).toEqual({ fontScale: 3 });
});
