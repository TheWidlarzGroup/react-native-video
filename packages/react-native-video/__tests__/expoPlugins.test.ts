import { test, expect } from 'bun:test';
import { AndroidConfig, type ConfigPlugin } from '@expo/config-plugins';
import { withBackgroundAudio } from '../src/expo-plugins/withBackgroundAudio';
import { withAndroidPictureInPicture } from '../src/expo-plugins/withAndroidPictureInPicture';
import { withAndroidExtensions } from '../src/expo-plugins/withAndroidExtensions';
import { withAndroidNotificationControls } from '../src/expo-plugins/withAndroidNotificationControls';
import withReactNativeVideo from '../src/expo-plugins/withReactNativeVideo';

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
