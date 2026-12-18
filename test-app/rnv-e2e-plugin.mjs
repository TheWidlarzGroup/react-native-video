// @ts-check
// Config plugin for the E2E test app: the rnvtest:// deep-link scheme and Android cleartext
// HTTP to the local fixture server. See e2e/CONTEXT.md ("Test app gotchas").
//
// react-native-test-app applies the Android mods to its own AndroidManifest.xml in
// node_modules and re-runs them on every Gradle build, so each transform must be idempotent.
// They are exported so rnv-e2e-plugin.test.mjs can check that.
import { withAndroidManifest, withInfoPlist } from "@expo/config-plugins";

const URL_SCHEME = "rnvtest";
const PLAYBACK_SERVICE = "com.twg.video.core.services.playback.VideoPlaybackService";
const PLAYBACK_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
];

export function applyInfoPlist(plist) {
  const urlTypes = (plist.CFBundleURLTypes ??= []);
  if (!urlTypes.some((t) => t.CFBundleURLSchemes?.includes(URL_SCHEME))) {
    urlTypes.push({ CFBundleURLSchemes: [URL_SCHEME] });
  }
  // `playInBackground` needs the audio background mode, as in any app that uses it
  // (smoke-background-play.yaml). Without it iOS suspends the app and its playback.
  const modes = (plist.UIBackgroundModes ??= []);
  if (!modes.includes('audio')) modes.push('audio');
  return plist;
}

export function applyAndroidManifest(manifest) {
  const app = manifest.manifest.application[0];
  app.$["android:usesCleartextTraffic"] = "true";

  // What the library's own config plugin adds for `showNotificationControls`. Without the
  // service the player has no media session, so no flow could send it a media key.
  const services = (app.service ??= []);
  if (!services.some((s) => s.$["android:name"] === PLAYBACK_SERVICE)) {
    services.push({
      $: {
        "android:name": PLAYBACK_SERVICE,
        "android:exported": "false",
        "android:foregroundServiceType": "mediaPlayback",
      },
      "intent-filter": [
        {
          action: [
            { $: { "android:name": "androidx.media3.session.MediaSessionService" } },
          ],
        },
      ],
    });
  }
  const permissions = (manifest.manifest["uses-permission"] ??= []);
  for (const name of PLAYBACK_PERMISSIONS) {
    if (!permissions.some((p) => p.$["android:name"] === name)) {
      permissions.push({ $: { "android:name": name } });
    }
  }

  // The OS routes rnvtest:// to the LAUNCHER activity; in singleApp mode it forwards the
  // link to ComponentActivity (see test-app/patches/).
  const launcher = (app.activity ?? []).find((a) =>
    (a["intent-filter"] ?? []).some((f) =>
      (f.category ?? []).some(
        (c) => c.$["android:name"] === "android.intent.category.LAUNCHER"
      )
    )
  );
  if (!launcher) {
    throw new Error(
      "rnv-e2e-plugin: react-native-test-app's AndroidManifest.xml has no LAUNCHER activity"
    );
  }

  // The scenario screens run in ComponentActivity (singleApp mode). Picture in Picture is
  // refused for an activity that does not declare it, so the PiP flows need this; its
  // configChanges already cover the size changes, so PiP does not recreate it.
  const component = (app.activity ?? []).find(
    (a) =>
      a.$["android:name"] ===
      "com.microsoft.reacttestapp.component.ComponentActivity"
  );
  if (component) {
    component.$["android:supportsPictureInPicture"] = "true";
  }

  const filters = (launcher["intent-filter"] ??= []);
  const hasUrlScheme = filters.some((f) =>
    (f.data ?? []).some((d) => d.$["android:scheme"] === URL_SCHEME)
  );
  if (!hasUrlScheme) {
    filters.push({
      action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
      category: [
        { $: { "android:name": "android.intent.category.DEFAULT" } },
        { $: { "android:name": "android.intent.category.BROWSABLE" } },
      ],
      data: [{ $: { "android:scheme": URL_SCHEME } }],
    });
  }

  return manifest;
}

export default function withRnvE2e(config) {
  config = withInfoPlist(config, (config) => {
    applyInfoPlist(config.modResults);
    return config;
  });
  return withAndroidManifest(config, (config) => {
    applyAndroidManifest(config.modResults);
    return config;
  });
}
