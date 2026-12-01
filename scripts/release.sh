#!/bin/bash

set -e

echo "[React Native Video] Starting release process"
echo "[React Native Video] Options: $@"

echo "[React Native Video] Checking if we are in the correct directory"
if [ ! -d "packages/react-native-video" ]; then
  echo "[React Native Video] Error: Not in the correct directory"
  exit 1
fi

# Each package's release-it bumps its package.json and copies LICENSE (and
# README.md) into the package, but does not commit. The next release-it step
# requires a clean working dir, and the root step bumps every package.json and
# makes the release commit, so drop these leftovers between steps and on exit.
clean_package_artifacts() {
  git checkout -- packages/react-native-video/package.json packages/drm-plugin/package.json
  rm -f packages/react-native-video/LICENSE packages/react-native-video/README.md packages/drm-plugin/LICENSE
}
trap clean_package_artifacts EXIT

clean_package_artifacts

# The root step runs `bun install` and `pod install` for the example (its
# before:git:beforeRelease hook) only after both packages are on npm, so a local
# problem there, such as stale pods, left the release half done. Run them here
# first, then drop what they changed: the package steps need a clean working dir.
if [[ " $@ " =~ " --skip " ]] && [[ " $@ " =~ " github " ]]; then
  echo "[React Native Video] Skipping the install check (no GitHub release)"
else
  echo "[React Native Video] Checking that bun install and pod install work"
  if ! (bun install && bun example pods); then
    echo "[React Native Video] Error: bun install or pod install failed, nothing was published."
    echo "[React Native Video] Fix it first (for a hermes-engine mismatch: cd example/ios && pod update hermes-engine --no-repo-update)."
    exit 1
  fi
  git checkout -- bun.lock example/ios/Podfile.lock
fi

# Check if options include --skip react-native-video
if [[ " $@ " =~ " --skip " ]] && [[ " $@ " =~ " react-native-video " ]]; then
  echo "[React Native Video] Skipping main package release"
else
  echo "[React Native Video] Publishing main package"
  cd packages/react-native-video
  bun run release $@
  cd ../..
  clean_package_artifacts
fi

# Check if options include --skip drm-plugin
if [[ " $@ " =~ " --skip " ]] && [[ " $@ " =~ " drm-plugin " ]]; then
  echo "[DRM Plugin] Skipping drm plugin release"
else
  echo "[DRM Plugin] Publishing drm plugin"

  cd packages/drm-plugin
  bun run release $@
  cd ../..
  clean_package_artifacts
fi

# Check if options include --skip github
if [[ " $@ " =~ " --skip " ]] && [[ " $@ " =~ " github " ]]; then
  echo "[React Native Video] Skipping GitHub release"
else
  echo "[React Native Video] Making Github Release"
  bun run release:github $@
fi

echo "[React Native Video] Done"