import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks } from './helpers/nativeMocks';
import type { AirPlayButtonProps } from '../src/core/airplay/AirPlayButtonProps';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Metro picks the file by platform; bun does not, so each one is imported by its name.
const ios = await import('../src/core/airplay/AirPlayButton.ios');
const other = await import('../src/core/airplay/AirPlayButton');

beforeEach(resetNativeMocks);

function render(
  Button: React.ComponentType<AirPlayButtonProps>,
  props: AirPlayButtonProps = {}
) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<Button {...props} />);
  });
  return renderer.toJSON() as TestRenderer.ReactTestRendererJSON | null;
}

test('iOS: the native button has a size of its own', () => {
  const tree = render(ios.AirPlayButton)!;
  expect(tree.type).toBe('RNCAirPlayButton');
  expect(tree.props.style).toEqual([{ width: 44, height: 44 }, undefined]);
});

test('iOS: the style is applied over the default size and the props reach native', () => {
  const onWillPresentRoutes = () => {};
  const style = { width: 30 };
  const tree = render(ios.AirPlayButton, {
    style,
    tintColor: 'white',
    activeTintColor: 'red',
    prioritizesVideoDevices: false,
    onWillPresentRoutes,
    testID: 'airplay',
  })!;
  expect(tree.props).toEqual({
    style: [{ width: 44, height: 44 }, style],
    tintColor: 'white',
    activeTintColor: 'red',
    prioritizesVideoDevices: false,
    onWillPresentRoutes,
    testID: 'airplay',
  });
});

test('Android and web: nothing is rendered', () => {
  expect(render(other.AirPlayButton, { tintColor: 'white' })).toBeNull();
});
