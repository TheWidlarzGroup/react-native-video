import { test, expect } from 'bun:test';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AndroidConfig, type ConfigPlugin } from '@expo/config-plugins';
import { withBackgroundAudio } from '../src/expo-plugins/withBackgroundAudio';
import { withAndroidPictureInPicture } from '../src/expo-plugins/withAndroidPictureInPicture';
import { withAndroidExtensions } from '../src/expo-plugins/withAndroidExtensions';
import { withAndroidNotificationControls } from '../src/expo-plugins/withAndroidNotificationControls';
import { writeToPodfile } from '../src/expo-plugins/writeToPodfile';
import withReactNativeVideo from '../src/expo-plugins/withReactNativeVideo';
import { applyDesugaring, withAds } from '../src/expo-plugins/withAds';

// The config type the plugins are declared with, without depending on @expo/config-types
// directly (the package only depends on @expo/config-plugins).
type ExpoConfig = Parameters<ConfigPlugin>[0];

// Config plugins only register mod functions; prebuild runs them later with the parsed
// native file as `modResults`. This invokes one registered mod the way prebuild does.
async function runMod<T>(
  config: ExpoConfig,
  platform: 'ios' | 'android',
  mod: string,
  modResults: T
): Promise<T> {
  const fn = (config as any).mods?.[platform]?.[mod];
  if (!fn) throw new Error(`no ${platform}.${mod} mod registered`);
  const result = await fn({ ...config, modResults, modRequest: {} });
  return result.modResults;
}

const baseConfig = (): ExpoConfig => ({
  name: 'app',
  slug: 'app',
  android: { permissions: [] },
});

function manifest({ mainActivity = true, service = true } = {}) {
  return {
    manifest: {
      $: {},
      application: [
        {
          $: { 'android:name': '.MainApplication' },
          activity: mainActivity
            ? [{ $: { 'android:name': '.MainActivity' } }]
            : [],
          ...(service ? { service: [] as any[] } : {}),
        },
      ],
    },
  } as any;
}

test('withBackgroundAudio adds audio once and removes it when disabled', async () => {
  const on = withBackgroundAudio(baseConfig(), true);
  expect(await runMod(on, 'ios', 'infoPlist', {})).toEqual({
    UIBackgroundModes: ['audio'],
  });
  expect(
    await runMod(on, 'ios', 'infoPlist', {
      UIBackgroundModes: ['fetch', 'audio'],
    })
  ).toEqual({
    UIBackgroundModes: ['fetch', 'audio'],
  });
  const off = withBackgroundAudio(baseConfig(), false);
  expect(
    await runMod(off, 'ios', 'infoPlist', {
      UIBackgroundModes: ['fetch', 'audio'],
    })
  ).toEqual({
    UIBackgroundModes: ['fetch'],
  });
});

test('withAndroidPictureInPicture flags .MainActivity and tolerates its absence', async () => {
  const m = await runMod(
    withAndroidPictureInPicture(baseConfig(), true),
    'android',
    'manifest',
    manifest()
  );
  expect(
    m.manifest.application[0].activity[0].$['android:supportsPictureInPicture']
  ).toBe('true');

  const untouched = manifest();
  const off = await runMod(
    withAndroidPictureInPicture(baseConfig(), false),
    'android',
    'manifest',
    untouched
  );
  expect(
    off.manifest.application[0].activity[0].$[
      'android:supportsPictureInPicture'
    ]
  ).toBeUndefined();

  const noActivity = manifest({ mainActivity: false });
  await expect(
    runMod(
      withAndroidPictureInPicture(baseConfig(), true),
      'android',
      'manifest',
      noActivity
    )
  ).resolves.toBeDefined();
});

test('withAndroidExtensions writes both flags, defaults missing keys to true, and replaces stale entries', async () => {
  const props = (v: unknown) =>
    (v as { type: string; key: string; value: string }[]).filter(
      (p) => p.type === 'property'
    );

  const defaults = await runMod(
    withAndroidExtensions(baseConfig(), undefined),
    'android',
    'gradleProperties',
    []
  );
  expect(props(defaults)).toEqual([
    { type: 'property', key: 'RNVideo_useExoplayerDash', value: 'true' },
    { type: 'property', key: 'RNVideo_useExoplayerHls', value: 'true' },
  ]);

  const stale = [
    { type: 'property', key: 'RNVideo_useExoplayerDash', value: 'true' },
    { type: 'property', key: 'other', value: 'x' },
  ];
  const explicit = await runMod(
    withAndroidExtensions(baseConfig(), { useExoplayerHls: false }),
    'android',
    'gradleProperties',
    stale
  );
  // A key left out of a partial object keeps its documented default (true).
  expect(props(explicit)).toEqual([
    { type: 'property', key: 'other', value: 'x' },
    { type: 'property', key: 'RNVideo_useExoplayerDash', value: 'true' },
    { type: 'property', key: 'RNVideo_useExoplayerHls', value: 'false' },
  ]);

  // Idempotent: running the same mod twice yields the same properties.
  const again = await runMod(
    withAndroidExtensions(baseConfig(), { useExoplayerHls: false }),
    'android',
    'gradleProperties',
    explicit
  );
  expect(props(again)).toEqual(props(explicit));
});

const SERVICE = 'com.twg.video.core.services.playback.VideoPlaybackService';
const services = (m: any) =>
  (m.manifest.application[0].service ?? []).filter(
    (s: any) => s.$['android:name'] === SERVICE
  );

const FOREGROUND_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
];
const permissions = (m: any): string[] =>
  (m.manifest['uses-permission'] ?? []).map((p: any) => p.$['android:name']);

test('withAndroidNotificationControls adds the playback service and its permissions to the manifest', async () => {
  const config = withAndroidNotificationControls(baseConfig());
  const m = await runMod(config, 'android', 'manifest', manifest());
  expect(services(m)).toHaveLength(1);
  expect(services(m)[0].$['android:foregroundServiceType']).toBe(
    'mediaPlayback'
  );
  expect(services(m)[0]['intent-filter'][0].action[0].$['android:name']).toBe(
    'androidx.media3.session.MediaSessionService'
  );
  // In the manifest, not only in config.android.permissions: expo prebuild runs its own
  // permissions mod before this plugin's manifest mod, so a permission added to the config
  // from inside that mod would be lost.
  expect(permissions(m)).toEqual(FOREGROUND_PERMISSIONS);
  // And in the config, so `expo config` and other plugins see what the manifest gets.
  expect(config.android?.permissions).toEqual(FOREGROUND_PERMISSIONS);
});

test('withAndroidNotificationControls adds the service to a manifest with no <service> yet', async () => {
  // The default Expo template manifest has no <service> element, so xml2js produces
  // no `service` array at all.
  const m = await runMod(
    withAndroidNotificationControls(baseConfig()),
    'android',
    'manifest',
    manifest({ service: false })
  );
  expect(services(m)).toHaveLength(1);
  expect(permissions(m)).toEqual(FOREGROUND_PERMISSIONS);
});

test('withAndroidNotificationControls does not duplicate the service or its permissions', async () => {
  const config = withAndroidNotificationControls(baseConfig());
  const once = await runMod(config, 'android', 'manifest', manifest());
  const twice = await runMod(config, 'android', 'manifest', once);
  expect(services(twice)).toHaveLength(1);
  expect(permissions(twice)).toEqual(FOREGROUND_PERMISSIONS);
});

test('the permissions survive Expo registering its own permissions mod after this plugin', async () => {
  // expo prebuild applies the app's plugins first and its built-in mods afterwards, and a
  // mod registered later runs earlier. Expo's permissions mod therefore runs before this
  // plugin's manifest mod; the permissions must already be in config.android.permissions
  // by then, which is what withPermissions at plugin level guarantees.
  let config = withAndroidNotificationControls(baseConfig());
  config = AndroidConfig.Permissions.withPermissions(config, []);
  const m = await runMod(
    config,
    'android',
    'manifest',
    manifest({ service: false })
  );
  expect(permissions(m)).toEqual(FOREGROUND_PERMISSIONS);
  expect(services(m)).toHaveLength(1);
});

test('withReactNativeVideo registers only the mods its props ask for', () => {
  const none = withReactNativeVideo(baseConfig(), {}) as any;
  expect(none.mods.ios?.infoPlist).toBeUndefined();
  expect(none.mods.android?.gradleProperties).toBeUndefined();
  expect(none.mods.android?.manifest).toBeDefined(); // playback service by default
  expect(none.android?.permissions).toEqual(FOREGROUND_PERMISSIONS);

  const all = withReactNativeVideo(baseConfig(), {
    enableBackgroundAudio: true,
    enableAndroidPictureInPicture: true,
    androidExtensions: { useExoplayerDash: false },
  }) as any;
  expect(all.mods.ios.infoPlist).toBeDefined();
  expect(all.mods.android.gradleProperties).toBeDefined();
  expect(all.mods.android.manifest).toBeDefined();

  // Opting out of the playback service leaves the manifest and the permissions alone.
  const noService = withReactNativeVideo(baseConfig(), {
    enableAndroidPlaybackService: false,
  }) as any;
  expect(noService.mods?.android?.manifest).toBeUndefined();
  expect(noService.android?.permissions).toEqual([]);
});

function podfileProject(content: string) {
  const root = mkdtempSync(join(tmpdir(), 'rnv-podfile-'));
  mkdirSync(join(root, 'ios'));
  writeFileSync(join(root, 'ios', 'Podfile'), content);
  return {
    root,
    read: () => readFileSync(join(root, 'ios', 'Podfile'), 'utf8'),
    rm: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('writeToPodfile inserts the variable above `platform :ios` in an Expo Podfile', () => {
  const p = podfileProject(
    "require 'x'\nplatform :ios, '15.1'\ntarget 'App' do\nend\n"
  );
  try {
    writeToPodfile(p.root, 'RNVideoUseVideoCaching', 'true');
    const lines = p.read().split('\n');
    const idx = lines.indexOf('$RNVideoUseVideoCaching = true');
    expect(idx).toBeGreaterThan(-1);
    expect(lines.indexOf("platform :ios, '15.1'")).toBeGreaterThan(idx);
    expect(p.read()).toContain(
      '@generated begin rn-video-set-rnvideousevideocaching'
    );
  } finally {
    p.rm();
  }
});

test('writeToPodfile targets `use_test_app!` in react-native-test-app mode', () => {
  const p = podfileProject("require 'test_app'\n\nuse_test_app!\n");
  try {
    writeToPodfile(p.root, 'RNVideoUseVideoCaching', 'true', true);
    const content = p.read();
    const idx = content.indexOf('$RNVideoUseVideoCaching = true');
    expect(idx).toBeGreaterThan(-1);
    expect(idx).toBeLessThan(content.indexOf('use_test_app!'));
  } finally {
    p.rm();
  }
});

test('writeToPodfile skips a key that is already defined and a Podfile without an anchor', () => {
  const defined = podfileProject(
    "$RNVideoUseVideoCaching = false\nplatform :ios, '15.1'\n"
  );
  const noAnchor = podfileProject("target 'App' do\nend\n");
  try {
    writeToPodfile(defined.root, 'RNVideoUseVideoCaching', 'true');
    expect(defined.read()).toBe(
      "$RNVideoUseVideoCaching = false\nplatform :ios, '15.1'\n"
    );
    writeToPodfile(noAnchor.root, 'RNVideoUseVideoCaching', 'true');
    expect(noAnchor.read()).toBe("target 'App' do\nend\n");
  } finally {
    defined.rm();
    noAnchor.rm();
  }
});

// Root ignores file permissions, so the read-only Podfile would be written anyway.
test.skipIf(process.getuid?.() === 0)(
  'writeToPodfile still throws when the Podfile cannot be written',
  () => {
    // Only a missing anchor is downgraded to a warning; a Podfile that cannot be written is
    // a real failure that must stop prebuild.
    const p = podfileProject("platform :ios, '15.1'\n");
    const podfile = join(p.root, 'ios', 'Podfile');
    chmodSync(podfile, 0o444);
    try {
      expect(() =>
        writeToPodfile(p.root, 'RNVideoUseVideoCaching', 'true')
      ).toThrow(/EACCES|EPERM/);
    } finally {
      chmodSync(podfile, 0o644);
      p.rm();
    }
  }
);

// An Expo SDK app/build.gradle, trimmed to the parts withAds touches.
const APP_BUILD_GRADLE = `apply plugin: "com.android.application"

android {
    ndkVersion rootProject.ext.ndkVersion
    namespace 'com.example.app'
    defaultConfig {
        applicationId 'com.example.app'
    }
}

dependencies {
    implementation("com.facebook.react:react-android")
}
`;

const gradleProps = (v: unknown) =>
  (v as { type: string; key: string; value: string }[]).filter(
    (p) => p.type === 'property' && p.key === 'RNVideo_useExoplayerIma'
  );

test('withAds writes RNVideo_useExoplayerIma once, true or false, replacing a stale entry', async () => {
  const stale = [
    { type: 'property', key: 'RNVideo_useExoplayerIma', value: 'false' },
    { type: 'property', key: 'other', value: 'x' },
  ];
  const on = await runMod(
    withAds(baseConfig(), { enabled: true }),
    'android',
    'gradleProperties',
    stale
  );
  expect(gradleProps(on)).toEqual([
    { type: 'property', key: 'RNVideo_useExoplayerIma', value: 'true' },
  ]);
  expect(
    (on as { key: string; value: string }[]).filter((p) => p.key === 'other')
  ).toEqual([{ type: 'property', key: 'other', value: 'x' }]);

  const off = await runMod(
    withAds(baseConfig(), { enabled: false }),
    'android',
    'gradleProperties',
    on
  );
  expect(gradleProps(off)).toEqual([
    { type: 'property', key: 'RNVideo_useExoplayerIma', value: 'false' },
  ]);
});

test('applyDesugaring adds desugaring inside android {} and dependencies {}, idempotently, and removes it when disabled', () => {
  const on = applyDesugaring(APP_BUILD_GRADLE, true);
  const lines = on.split('\n');
  const androidAt = lines.indexOf('android {');
  const optionsAt = lines.indexOf('        coreLibraryDesugaringEnabled true');
  const dependenciesAt = lines.indexOf('dependencies {');
  const depAt = lines.indexOf(
    "    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.5'"
  );
  expect(optionsAt).toBeGreaterThan(androidAt);
  expect(optionsAt).toBeLessThan(dependenciesAt);
  expect(depAt).toBeGreaterThan(dependenciesAt);

  // A second prebuild changes nothing.
  expect(applyDesugaring(on, true)).toBe(on);
  // `false` gives the original file back.
  expect(applyDesugaring(on, false)).toBe(APP_BUILD_GRADLE);
  expect(applyDesugaring(APP_BUILD_GRADLE, false)).toBe(APP_BUILD_GRADLE);
});

test('applyDesugaring leaves a build.gradle without the expected blocks unchanged', () => {
  const odd = 'apply plugin: "com.android.application"\n';
  expect(applyDesugaring(odd, true)).toBe(odd);
});

test('withAds patches a Groovy app/build.gradle and skips a Kotlin one', async () => {
  const groovy = await runMod(
    withAds(baseConfig(), { enabled: true }),
    'android',
    'appBuildGradle',
    { language: 'groovy', contents: APP_BUILD_GRADLE }
  );
  expect(groovy.contents).toContain('coreLibraryDesugaringEnabled true');

  const kotlin = await runMod(
    withAds(baseConfig(), { enabled: true }),
    'android',
    'appBuildGradle',
    { language: 'kt', contents: 'android {\n}\n' }
  );
  expect(kotlin.contents).toBe('android {\n}\n');
});

test('withAds sets $RNVideoUseGoogleIMA in the Podfile and a later prebuild can turn it off', async () => {
  const p = podfileProject("platform :ios, '15.1'\ntarget 'App' do\nend\n");
  const runPodfileMod = async (enabled: boolean) => {
    const config = withAds(baseConfig(), { enabled }) as any;
    await config.mods.ios.dangerous({
      ...config,
      modRequest: { projectRoot: p.root },
    });
  };
  try {
    await runPodfileMod(true);
    expect(p.read()).toContain('$RNVideoUseGoogleIMA = true');

    await runPodfileMod(false);
    expect(p.read()).toContain('$RNVideoUseGoogleIMA = false');
    expect(p.read()).not.toContain('$RNVideoUseGoogleIMA = true');
    expect(p.read().match(/\$RNVideoUseGoogleIMA =/g)).toHaveLength(1);
  } finally {
    p.rm();
  }
});

test('writeToPodfile does not warn when its block is already up to date', () => {
  const p = podfileProject("platform :ios, '15.1'\n");
  const warnings: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    writeToPodfile(p.root, 'RNVideoUseGoogleIMA', 'true');
    const once = p.read();
    writeToPodfile(p.root, 'RNVideoUseGoogleIMA', 'true');
    expect(p.read()).toBe(once);
    expect(warnings).toEqual([]);
  } finally {
    console.warn = warn;
    p.rm();
  }
});

test('withReactNativeVideo adds the ads mods only when enableAds is set', () => {
  const none = withReactNativeVideo(baseConfig(), {}) as any;
  expect(none.mods.ios?.dangerous).toBeUndefined();
  expect(none.mods.android?.appBuildGradle).toBeUndefined();

  for (const enableAds of [true, false]) {
    const withFlag = withReactNativeVideo(baseConfig(), { enableAds }) as any;
    expect(withFlag.mods.ios.dangerous).toBeDefined();
    expect(withFlag.mods.android.gradleProperties).toBeDefined();
    expect(withFlag.mods.android.appBuildGradle).toBeDefined();
  }
});
