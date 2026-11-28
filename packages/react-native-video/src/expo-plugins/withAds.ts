import {
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  type ConfigPlugin,
} from '@expo/config-plugins';
import {
  mergeContents,
  removeGeneratedContents,
} from '@expo/config-plugins/build/utils/generateCode';
import { writeToPodfile } from './writeToPodfile';

export const IMA_GRADLE_PROPERTY = 'RNVideo_useExoplayerIma';
export const IMA_PODFILE_KEY = 'RNVideoUseGoogleIMA';
// Same version as in the ads docs (docs/docs/player/ads.md).
const DESUGAR_DEPENDENCY = 'com.android.tools:desugar_jdk_libs:2.1.5';
const DESUGAR_OPTIONS_TAG = 'rn-video-ima-desugaring-options';
const DESUGAR_DEPENDENCY_TAG = 'rn-video-ima-desugaring-dependency';

type AdsProps = {
  enabled: boolean;
  reactNativeTestApp?: boolean;
};

/**
 * Links Google IMA on both platforms (`enableAds`), or unlinks it again.
 *
 * - iOS: `$RNVideoUseGoogleIMA = true|false` in the Podfile.
 * - Android: `RNVideo_useExoplayerIma` in `gradle.properties`, plus the core library
 *   desugaring the IMA SDK requires in the app module (the build fails without it).
 *
 * Every change is reversible: with `enableAds: false` the flags are written as `false` and
 * the desugaring blocks added here are removed again.
 */
export const withAds: ConfigPlugin<AdsProps> = (
  config,
  { enabled, reactNativeTestApp = false }
) => {
  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      writeToPodfile(
        c.modRequest.projectRoot,
        IMA_PODFILE_KEY,
        String(enabled),
        reactNativeTestApp
      );
      return c;
    },
  ]);

  config = withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter(
      (item) => !(item.type === 'property' && item.key === IMA_GRADLE_PROPERTY)
    );
    c.modResults.push({
      type: 'property',
      key: IMA_GRADLE_PROPERTY,
      value: String(enabled),
    });
    return c;
  });

  return withAppBuildGradle(config, (c) => {
    if (c.modResults.language !== 'groovy') {
      console.warn(
        'RNV - app/build.gradle is not Groovy: add core library desugaring for Google IMA yourself (see the ads docs).'
      );
      return c;
    }
    c.modResults.contents = applyDesugaring(c.modResults.contents, enabled);
    return c;
  });
};

/**
 * Adds (or, when disabled, removes) core library desugaring in an app's `build.gradle`.
 * A second `compileOptions {}` block is fine in Gradle: blocks configure the same object.
 */
export function applyDesugaring(contents: string, enabled: boolean): string {
  let result = contents;
  for (const tag of [DESUGAR_OPTIONS_TAG, DESUGAR_DEPENDENCY_TAG]) {
    result = removeGeneratedContents(result, tag) ?? result;
  }
  if (!enabled) {
    return result;
  }

  result = mergeIntoBlock(
    result,
    DESUGAR_OPTIONS_TAG,
    /^android\s*\{/m,
    '    compileOptions {\n        coreLibraryDesugaringEnabled true\n    }',
    'android'
  );
  return mergeIntoBlock(
    result,
    DESUGAR_DEPENDENCY_TAG,
    /^dependencies\s*\{/m,
    `    coreLibraryDesugaring '${DESUGAR_DEPENDENCY}'`,
    'dependencies'
  );
}

function mergeIntoBlock(
  src: string,
  tag: string,
  anchor: RegExp,
  newSrc: string,
  blockName: string
): string {
  // mergeContents throws ERR_NO_MATCH when the anchor is missing; an unusual build.gradle
  // should warn, not abort prebuild.
  try {
    return mergeContents({
      tag,
      src,
      newSrc,
      anchor,
      offset: 1, // the first line inside the block
      comment: '//',
    }).contents;
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_NO_MATCH') {
      throw error;
    }
    console.warn(
      `RNV - Could not find the top-level \`${blockName} {\` block in app/build.gradle: add core library desugaring for Google IMA yourself (see the ads docs).`
    );
    return src;
  }
}
