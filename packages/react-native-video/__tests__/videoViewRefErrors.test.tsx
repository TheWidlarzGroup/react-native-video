import { beforeEach, expect, test } from 'bun:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeMocks, viewManagers } from './helpers/nativeMocks';
import { VideoComponentError, VideoError } from '../src/core/types/VideoError';

// The VideoView ref methods throw VideoComponentError for view/* codes (errors.md). Before native
// reported the view, the view/not-found error was a plain VideoError, so an app checking
// `instanceof VideoComponentError` missed it.

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: VideoView } = await import('../src/core/video-view/VideoView');

beforeEach(resetNativeMocks);

const player = { __getNativePlayer: () => ({}) } as any;

test('a ref method before native reported the view throws a VideoComponentError', () => {
  const ref = React.createRef<any>();
  act(() => {
    TestRenderer.create(React.createElement(VideoView as any, { player, ref }));
  });
  for (const call of [
    () => ref.current.enterFullscreen(),
    () => ref.current.exitPictureInPicture(),
    () => ref.current.canEnterPictureInPicture(),
    () => ref.current.addEventListener('onFullscreenChange', () => {}),
  ]) {
    try {
      call();
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(VideoComponentError);
      expect((e as VideoComponentError).code).toBe('view/not-found');
    }
  }
});

// setupViewManager's catch swallows a VideoComponentError view/not-found for its own id (the view
// was unmounted before native found it). A manager that native could not create is a real
// failure, so it is thrown as a plain VideoError and must reach the caller, not be swallowed.
test('a view manager native could not create reaches the caller as a VideoError', () => {
  viewManagers.createReturnsNull = true;
  let renderer: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(VideoView as any, { player })
    );
  });
  const native = renderer!.root.findByType('RNCVideoView' as any);
  let thrown: unknown;
  try {
    native.props.onNitroIdChange({
      nativeEvent: { nitroId: native.props.nitroId },
    });
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(VideoError);
  expect(thrown).not.toBeInstanceOf(VideoComponentError);
  expect((thrown as VideoError<any>).code).toBe('view/not-found');
  expect((thrown as Error).message).toContain('Failed to create View Manager');
});
