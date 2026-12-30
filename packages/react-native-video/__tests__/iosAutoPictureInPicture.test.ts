import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// With pictureInPicture and autoEnterPictureInPicture, AVKit starts PiP from an inline view for a
// video that is playing as the app is left. applicationWillResignActive paused every player without
// playInBackground or playWhenInactive first, which can keep PiP from starting. A player whose view
// may start PiP on its own is left playing there; applicationDidEnterBackground still pauses it when
// PiP did not start. This test reads the Swift source: PiP needs AVKit and a device.
const MANAGER = readFileSync(
  join(__dirname, '../ios/core/VideoManager.swift'),
  'utf8'
);
const VIEW = readFileSync(
  join(__dirname, '../ios/view/VideoComponentView.swift'),
  'utf8'
);

/** The body of the first function or property whose declaration starts with `declaration`. */
function body(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  expect(start).toBeGreaterThan(-1);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`no end for ${declaration}`);
}

test('resigning active leaves a player playing whose view may start PiP on its own', () => {
  const resign = body(MANAGER, '@objc func applicationWillResignActive(');
  expect(resign).toContain(
    'self.mayEnterPictureInPictureAutomatically(player)'
  );
  // ...and only it: the check comes before the pause, in the same skip condition
  expect(resign.indexOf('mayEnterPictureInPictureAutomatically')).toBeLessThan(
    resign.indexOf('player.pauseForApp()')
  );
});

test('entering the background still pauses a player that is not in PiP', () => {
  const background = body(MANAGER, '@objc func applicationDidEnterBackground(');
  expect(background).not.toContain('mayEnterPictureInPictureAutomatically');
  expect(background).toContain('self.isInPictureInPicture(player)');
  expect(background).toContain('player.pauseForApp()');
});

test('the player is matched to a view that allows PiP, auto-enters it and is on screen', () => {
  const match = body(
    MANAGER,
    'private func mayEnterPictureInPictureAutomatically('
  );
  expect(match).toContain('view.mayStartPictureInPictureAutomatically');
  expect(match).toContain('(view.player as AnyObject?) === player');
  const view = body(VIEW, 'var mayStartPictureInPictureAutomatically: Bool');
  for (const part of [
    'allowsPictureInPicturePlayback',
    'autoEnterPictureInPicture',
    'window != nil',
    'AVPictureInPictureController.isPictureInPictureSupported()',
  ]) {
    expect(view).toContain(part);
  }
});
