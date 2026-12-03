import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// FragmentManager saves the fragments of an activity and, when the activity is recreated (process
// death, "Don't keep activities", a configuration change the app does not handle), creates them again
// with the no-argument constructor. A fragment without one crashes the app with
// Fragment$InstantiationException (#4917). These tests read the Kotlin sources: the crash only shows
// when the activity is recreated while the fragment is added.
const FRAGMENTS = join(
  __dirname,
  '../android/src/main/java/com/twg/video/core/fragments'
);

for (const name of [
  'FullscreenVideoFragment',
  'PictureInPictureHelperFragment',
]) {
  const source = readFileSync(join(FRAGMENTS, `${name}.kt`), 'utf8');

  test(`${name} can be restored by FragmentManager`, () => {
    // The primary constructor takes no arguments, the VideoView comes through a secondary one.
    expect(source).toMatch(
      new RegExp(`class ${name}\\(\\)\\s*:\\s*Fragment\\(\\)`)
    );
    expect(source).toMatch(
      /constructor\(videoView: VideoView\)\s*:\s*this\(\)/
    );
  });

  test(`a restored ${name} removes itself`, () => {
    const onCreate = source.slice(
      source.indexOf('override fun onCreate('),
      source.indexOf(
        'override fun',
        source.indexOf('override fun onCreate(') + 1
      )
    );
    expect(onCreate).toMatch(/[=]= null/);
    expect(onCreate).toContain('.remove(this)');
  });
}
