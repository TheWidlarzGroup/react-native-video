#!/bin/bash

set -e

usage() {
  cat <<'USAGE'
Usage: bun run release [options] [release-it args]

  --pre <id>      prerelease id, e.g. beta or rc (default: beta)
  --stable        a stable release: no prerelease id, npm tag "latest"
  --tag <name>    npm dist-tag for both packages (default: the --pre id,
                  or "latest" with --stable)
  --skip <names>  skip steps: react-native-video, drm-plugin, github

Anything else goes to release-it as is, e.g. an exact version or --dry-run.

Examples:
  bun run release                          # next beta, npm tag beta
  bun run release --pre rc --tag next      # 7.0.0-beta.N -> 7.0.0-rc.0 on "next"
  bun run release 7.0.0-rc.1 --pre rc --tag next
  bun run release --stable                 # 7.0.0-rc.N -> 7.0.0 on "latest"
USAGE
}

PRE="beta"
STABLE=false
TAG=""
SKIP=()
PASS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --pre)
      [ -n "$2" ] || { echo "[React Native Video] Error: --pre needs a value" >&2; exit 1; }
      PRE="$2"; shift 2 ;;
    --stable)
      STABLE=true; shift ;;
    --tag)
      [ -n "$2" ] || { echo "[React Native Video] Error: --tag needs a value" >&2; exit 1; }
      TAG="$2"; shift 2 ;;
    --skip)
      shift
      while [ $# -gt 0 ] && [[ "$1" != --* ]]; do SKIP+=("$1"); shift; done ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      PASS+=("$1"); shift ;;
  esac
done

if [ "$STABLE" = true ]; then
  PRE_ARGS=()
  TAG="${TAG:-latest}"
else
  PRE_ARGS=(--preRelease "$PRE")
  TAG="${TAG:-$PRE}"
fi

skipped() {
  local name
  for name in "${SKIP[@]}"; do [ "$name" = "$1" ] && return 0; done
  return 1
}

echo "[React Native Video] Starting release process"
if [ "$STABLE" = true ]; then
  echo "[React Native Video] Stable release, npm tag: ${TAG}"
else
  echo "[React Native Video] Prerelease id: ${PRE}, npm tag: ${TAG}"
fi
[ ${#SKIP[@]} -gt 0 ] && echo "[React Native Video] Skipping: ${SKIP[*]}"
[ ${#PASS[@]} -gt 0 ] && echo "[React Native Video] release-it args: ${PASS[*]}"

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

if skipped react-native-video; then
  echo "[React Native Video] Skipping main package release"
else
  echo "[React Native Video] Publishing main package"
  cd packages/react-native-video
  bun run release "${PRE_ARGS[@]}" --npm.tag="$TAG" "${PASS[@]}"
  cd ../..
  clean_package_artifacts
fi

if skipped drm-plugin; then
  echo "[DRM Plugin] Skipping drm plugin release"
else
  echo "[DRM Plugin] Publishing drm plugin"
  cd packages/drm-plugin
  bun run release "${PRE_ARGS[@]}" --npm.tag="$TAG" "${PASS[@]}"
  cd ../..
  clean_package_artifacts
fi

if skipped github; then
  echo "[React Native Video] Skipping GitHub release"
else
  echo "[React Native Video] Making Github Release"
  bun run release:github "${PRE_ARGS[@]}" "${PASS[@]}"
fi

echo "[React Native Video] Done"
