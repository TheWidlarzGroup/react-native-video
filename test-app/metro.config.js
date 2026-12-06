const { makeMetroConfig } = require("@rnx-kit/metro-config");
const path = require("path");

// react-native-video resolves to the workspace package at ../packages/react-native-video
// (a real symlink via bun workspaces, hoisted into the repo root's node_modules) — Metro
// needs the monorepo root watched so its node_modules walk finds it and its own hoisted
// deps (react-native-nitro-modules etc).
const monorepoRoot = path.resolve(__dirname, "..");

// @react-native-video/drm (the ClearKey flow, Android) resolves to its source. Its package
// points Metro at lib/, which the e2e jobs do not build (the root postinstall builds only
// the core package), and unlike the core it has no "react-native" field to fall back on:
// Metro 0.87 stops there.
const drmPluginSource = path.resolve(
  monorepoRoot,
  "packages/drm-plugin/src/index.tsx"
);

module.exports = makeMetroConfig({
  watchFolders: [monorepoRoot],
  resolver: {
    resolveRequest: (context, moduleName, platform) =>
      moduleName === "@react-native-video/drm"
        ? { type: "sourceFile", filePath: drmPluginSource }
        : context.resolveRequest(context, moduleName, platform),
  },
  transformer: {
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: false,
      },
    }),
  },
});
