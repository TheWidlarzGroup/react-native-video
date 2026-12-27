import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A VideoView that goes away during picture in picture leaves its AVPlayerViewController in place,
// as a child of the nearest view controller, because picture in picture runs on it. Its delegate,
// the view's observer, goes with the view, so nothing took the controller (and its AVPlayer) off
// that parent when picture in picture ended. These tests read the Swift sources: the leak shows only
// in a memory graph, after a view was unmounted during picture in picture.
const IOS = join(__dirname, '../ios/view');
const read = (file: string) => readFileSync(join(IOS, file), 'utf8');

const VIEW = read('VideoComponentView.swift');
const CONTROLLER = read('VideoPlayerViewController.swift');

test('a view that goes during picture in picture hands the clean-up to its controller', () => {
  const from = VIEW.indexOf('private func detachPlayerViewController()');
  const detach = VIEW.slice(from, VIEW.indexOf('let detach = {', from));
  expect(detach).toContain('detachFromParentWhenPictureInPictureEnds()');
  expect(detach).toContain('isPictureInPictureActive');
});

test('the controller keeps the delegate that detaches it', () => {
  // AVKit holds its delegate weakly
  expect(CONTROLLER).toMatch(
    /private var pictureInPictureEndCleanup: PictureInPictureEndCleanup\?/
  );
  expect(CONTROLLER).toContain('delegate = cleanup');
});

test('the controller leaves its parent when picture in picture ends or fails', () => {
  const from = CONTROLLER.indexOf('class PictureInPictureEndCleanup');
  const cleanup = CONTROLLER.slice(from);
  expect(cleanup).toContain(
    'func playerViewControllerDidStopPictureInPicture('
  );
  expect(cleanup).toContain('failedToStartPictureInPictureWithError');
  expect(cleanup).toContain('controller.detachFromParent()');
  const detachFrom = CONTROLLER.indexOf('fileprivate func detachFromParent()');
  const detach = CONTROLLER.slice(detachFrom, detachFrom + 400);
  expect(detach).toContain('removeFromParent()');
  expect(detach).toContain('pictureInPictureEndCleanup = nil');
});
