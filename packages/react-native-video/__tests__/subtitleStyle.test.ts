import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSubtitleStyle } from '../src/core/video-view/subtitleStyle';

test('an empty color is left out, so the view keeps its default', () => {
  expect(
    resolveSubtitleStyle({
      foregroundColor: '',
      backgroundColor: '#80000000',
      windowColor: '',
      edgeColor: '',
      edgeType: 'outline',
      fontScale: 0,
      bottomPadding: 0,
    })
  ).toEqual({
    backgroundColor: '#80000000',
    edgeType: 'outline',
    fontScale: 0,
    bottomPadding: 0,
  });
  expect(resolveSubtitleStyle(undefined)).toEqual({});
});

// No Kotlin test runs in this package. Color.parseColor('') throws a
// StringIndexOutOfBoundsException, which is not the exception that is caught there.
test('Android does not parse an empty color', () => {
  const kotlin = readFileSync(
    join(
      __dirname,
      '../android/src/main/java/com/twg/video/core/utils/SubtitleStyleUtils.kt'
    ),
    'utf8'
  );
  const parse = kotlin.slice(kotlin.indexOf('fun parseColor('));
  const guard = parse.indexOf('if (color.isNullOrEmpty()) return null');
  expect(guard).toBeGreaterThan(0);
  expect(guard).toBeLessThan(parse.indexOf('Color.parseColor(color)'));
});
