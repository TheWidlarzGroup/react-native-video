const { configureProjects } = require("react-native-test-app");

module.exports = {
  project: configureProjects({
    android: {
      sourceDir: "android",
    },
    ios: {
      sourceDir: "ios",
    },
  }),
  dependencies: {
    // ClearKey DRM flows run on Android only (iOS has FairPlay, no ClearKey), so the plugin is
    // linked there alone and the iOS app and its Podfile.lock stay as they are.
    "@react-native-video/drm": {
      platforms: { ios: null },
    },
  },
};
