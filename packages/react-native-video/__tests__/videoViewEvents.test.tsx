import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks, viewManagers } from './helpers/nativeMocks';
import { ALL_VIEW_EVENTS } from '../src/core/types/Events';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const player = { __getNativePlayer: () => ({}) } as any;
const adder = (event: string) =>
  `add${event[0]!.toUpperCase()}${event.slice(1)}Listener`;

// Native sends events from its main thread, so one can come at any moment of a render:
// `whenRemoved` is what happens right after a listener was taken off.
function mount(
  props: Record<string, unknown>,
  whenRemoved: () => void = () => {}
) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const view = (p: Record<string, unknown>) =>
    React.createElement(VideoView as any, { player, ...p });
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(view({}));
  });
  const native = renderer.root.findByType('RNCVideoView' as any);
  act(() => {
    native.props.onNitroIdChange({
      nativeEvent: { nitroId: native.props.nitroId },
    });
  });
  for (const event of ALL_VIEW_EVENTS) {
    viewManagers.created.at(-1)![adder(event)] = (
      fn: (...args: unknown[]) => void
    ) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(fn);
      return {
        remove: () => {
          set.delete(fn);
          whenRemoved();
        },
      };
    };
  }
  const update = (p: Record<string, unknown>) =>
    act(() => renderer.update(view(p)));
  update(props);
  return {
    update,
    unmount: () => act(() => renderer.unmount()),
    emit: (event: string, ...args: unknown[]) =>
      listeners.get(event)?.forEach((fn) => fn(...args)),
    count: (event: string) => listeners.get(event)?.size ?? 0,
  };
}

for (const event of ALL_VIEW_EVENTS) {
  test(`${event}: a render with a new callback keeps the native listener and calls the new one`, () => {
    const calls: string[] = [];
    let removed = 0;
    const h = mount({ [event]: () => calls.push('first') }, () => removed++);
    h.update({ [event]: () => calls.push('second') });
    expect(removed).toBe(0);
    h.emit(event);
    expect(calls).toEqual(['second']);
  });
}

test('an event that comes while the callbacks change is not lost', () => {
  const calls: string[] = [];
  let h!: ReturnType<typeof mount>;
  const props = () => ({
    willExitFullscreen: () => calls.push('willExitFullscreen'),
  });
  let sent = false;
  const send = () => {
    if (sent) return;
    sent = true;
    h.emit('willExitFullscreen');
  };
  h = mount(props(), () => send());
  h.update(props());
  send();
  expect(calls).toEqual(['willExitFullscreen']);
});

test('a callback that goes away is not called, and one that comes is', () => {
  const calls: unknown[] = [];
  const h = mount({ onFullscreenChange: (v: boolean) => calls.push(v) });
  h.emit('onFullscreenChange', true);
  h.update({});
  h.emit('onFullscreenChange', false);
  h.update({ onFullscreenChange: (v: boolean) => calls.push(v) });
  expect(h.count('onFullscreenChange')).toBe(1);
  h.emit('onFullscreenChange', true);
  expect(calls).toEqual([true, true]);
});

test('an unmount takes the listeners off', () => {
  const h = mount({ onFullscreenChange: () => {} });
  h.unmount();
  expect(h.count('onFullscreenChange')).toBe(0);
});
