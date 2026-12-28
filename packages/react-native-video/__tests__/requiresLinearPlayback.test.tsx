import { beforeEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks, viewManagers } from './helpers/nativeMocks';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const player = { __getNativePlayer: () => ({ name: 'native-player' }) } as any;

const view = (props: Record<string, unknown> = {}) =>
  React.createElement(VideoView as any, { player, ...props });

// Mounts the view and lets native report its id, which is when the library creates the
// view manager and starts assigning props to it.
function mount(props: Record<string, unknown> = {}) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(view(props));
  });
  const native = renderer.root.findByType('RNCVideoView' as any);
  act(() => {
    native.props.onNitroIdChange({
      nativeEvent: { nitroId: native.props.nitroId },
    });
  });
  return renderer;
}

const manager = () => viewManagers.created.at(-1)!;

test('native gets false without the prop', () => {
  mount();
  expect(manager().requiresLinearPlayback).toBe(false);
});

test('true reaches native, and removing the prop turns it off again', () => {
  const r = mount({ requiresLinearPlayback: true });
  const first = manager();
  expect(first.requiresLinearPlayback).toBe(true);
  act(() => {
    r.update(view());
  });
  expect(manager()).toBe(first);
  expect(first.requiresLinearPlayback).toBe(false);
});

// The native side, read as source like the other native tests in this folder.
const source = (path: string) =>
  readFileSync(join(__dirname, '..', path), 'utf8');

test('Android controls hide every seeking button and keep the time bar from touch, focus and TalkBack', () => {
  const utils = source(
    'android/src/main/java/com/twg/video/core/utils/ControlsStylesUtils.kt'
  );
  for (const button of [
    'setShowFastForwardButton(!styles.hideForward && !requiresLinearPlayback)',
    'setShowRewindButton(!styles.hideRewind && !requiresLinearPlayback)',
    'setShowNextButton(!styles.hideNext && !requiresLinearPlayback)',
    'setShowPreviousButton(!styles.hidePrevious && !requiresLinearPlayback)',
  ]) {
    expect(utils).toContain(button);
  }
  expect(utils).toContain(
    'setOnTouchListener(if (requiresLinearPlayback) BLOCK_TOUCHES else null)'
  );
  expect(utils).toContain('isFocusable = !requiresLinearPlayback');
  expect(utils).toMatch(
    /importantForAccessibility =\s+if \(requiresLinearPlayback\) View\.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS/
  );
});

test('Android applies it inline and in fullscreen', () => {
  expect(
    source('android/src/main/java/com/twg/video/view/VideoView.kt')
  ).toContain(
    'ControlsStylesUtils.apply(playerView, controlsStyles, requiresLinearPlayback)'
  );
  expect(
    source(
      'android/src/main/java/com/twg/video/core/fragments/FullscreenVideoFragment.kt'
    )
  ).toContain(
    'ControlsStylesUtils.apply(videoView.playerView, videoView.controlsStyles, videoView.requiresLinearPlayback)'
  );
});

test('iOS sets it on a new controller and on the one already shown', () => {
  const ios = source('ios/view/VideoComponentView.swift');
  expect(ios).toContain(
    'controller.requiresLinearPlayback = self.requiresLinearPlayback'
  );
  expect(ios).toContain(
    'self.playerViewController?.requiresLinearPlayback = self.requiresLinearPlayback'
  );
});
