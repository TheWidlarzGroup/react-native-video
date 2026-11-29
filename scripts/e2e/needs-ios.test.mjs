import { describe, expect, test } from 'bun:test';
import { main, needsIos } from './needs-ios.mjs';

describe('needsIos', () => {
  test.each([
    ['docs/docs/player/drm.md'],
    ['README.md'],
    ['e2e/CONTEXT.md'],
    ['docs/src/pages/index.tsx'],
    ['skills/react-native-video/SKILL.md'],
    ['example/src/App.tsx'],
    ['packages/react-native-video/android/src/main/java/com/twg/video/A.kt'],
    ['packages/react-native-video/nitrogen/generated/android/c++/A.hpp'],
    ['packages/react-native-video/__tests__/events.test.ts'],
    ['packages/react-native-video/src/core/VideoPlayer.web.ts'],
    ['packages/react-native-video/src/core/web/WebMediaProxy.ts'],
    ['scripts/e2e/android-run-flows.sh'],
    ['.github/workflows/unit.yml'],
    ['.github/workflows/_e2e-android.yml'],
  ])('%s alone does not', (file) => expect(needsIos([file])).toBe(false));

  test.each([
    ['packages/react-native-video/ios/hybrids/VideoPlayer/HybridVideoPlayer.swift'],
    ['packages/react-native-video/nitrogen/generated/ios/A.hpp'],
    ['packages/react-native-video/nitrogen/generated/shared/c++/A.hpp'],
    ['packages/react-native-video/src/core/VideoPlayer.ts'],
    ['packages/react-native-video/package.json'],
    ['packages/react-native-video/ReactNativeVideo.podspec'],
    ['packages/drm-plugin/ios/A.swift'],
    ['test-app/src/e2e/ScenarioScreen.tsx'],
    ['test-app/ios/Podfile.lock'],
    ['e2e/flows/smoke-seek.yaml'],
    ['e2e/fixtures/serve.mjs'],
    ['e2e/rn-matrix/0.87/bun.lock'],
    ['scripts/e2e/use-rn-version.mjs'],
    ['example/package.json'],
    ['example/patches/a+1.0.0.patch'],
    ['docs/package.json'],
    ['package.json'],
    ['bun.lock'],
    ['.github/actions/e2e-setup/action.yml'],
    ['.github/workflows/_e2e-ios.yml'],
    ['.github/workflows/e2e.yml'],
    ['some/new/place.txt'],
  ])('%s does', (file) => expect(needsIos([file])).toBe(true));

  test('one related file among unrelated ones is enough', () => {
    expect(needsIos(['README.md', 'example/src/App.tsx', 'e2e/flows/a.yaml'])).toBe(true);
    expect(needsIos(['README.md', 'example/src/App.tsx'])).toBe(false);
  });

  test('an empty list runs the leg', () => expect(needsIos([])).toBe(true));
});

test('main writes the output line', () => {
  let out = '';
  const run = (text) =>
    main({ env: {}, stdout: { write: (s) => (out = s) }, input: () => text });
  expect(run('README.md\ndocs/docs/a.md\n')).toBe(0);
  expect(out).toBe('ios=false\n');
  run('README.md\nbun.lock\n');
  expect(out).toBe('ios=true\n');
  run('');
  expect(out).toBe('ios=true\n');
});
