import { expect, test } from 'bun:test';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The native view's config is required by the package name, because Metro with package exports
// loads the library from `lib/module`, where a relative path written for `src` stops one directory
// short, inside `lib`. These tests keep the specifier, the `exports` entry and the generated file
// in step.
const SPECIFIER =
  'react-native-video/nitrogen/generated/shared/json/ReactNativeVideoViewConfig.json';
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the view config resolves through the package exports', () => {
  // The package's own file, not a copy from somewhere else in node_modules.
  expect(realpathSync(require.resolve(SPECIFIER))).toBe(
    realpathSync(
      join(
        packageRoot,
        'nitrogen/generated/shared/json/ReactNativeVideoViewConfig.json'
      )
    )
  );

  const config = require(SPECIFIER);
  expect(config.uiViewClassName).toBe('ReactNativeVideoView');
  expect(config.validAttributes.hybridRef).toBe(true);
});

test('NativeVideoView requires the view config by the package name', () => {
  const source = readFileSync(
    join(packageRoot, 'src/core/video-view/NativeVideoView.tsx'),
    'utf8'
  );
  expect(source).toContain(`require('${SPECIFIER}')`);
  expect(source).not.toMatch(/require\(['"]\.\.?\//);
});
