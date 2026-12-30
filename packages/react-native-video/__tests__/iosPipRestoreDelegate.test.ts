import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// AVPlayerViewControllerDelegate is an @objc optional protocol, so Swift does not warn when a
// delegate method is misspelled. The previous name
// `playerViewControllerRestoreUserInterfaceForPictureInPictureStop(_:completionHandler:)`
// generated a selector AVKit never calls.
const OBSERVER = readFileSync(
  join(__dirname, '../ios/view/VideoComponentViewObserver.swift'),
  'utf8'
);

test('implements the AVPlayerViewControllerDelegate restore-UI selector', () => {
  expect(OBSERVER).toMatch(
    /func playerViewController\(\s*_\s+playerViewController:\s*AVPlayerViewController,\s*restoreUserInterfaceForPictureInPictureStopWithCompletionHandler\s+completionHandler:\s*@escaping\s*\(Bool\)\s*->\s*Void\s*\)/
  );
  expect(OBSERVER).not.toContain(
    'playerViewControllerRestoreUserInterfaceForPictureInPictureStop'
  );
});
