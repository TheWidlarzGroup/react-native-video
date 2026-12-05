import {
  mergeContents,
  removeGeneratedContents,
} from '@expo/config-plugins/build/utils/generateCode';
import fs from 'node:fs';
import path from 'node:path';

export const writeToPodfile = (
  projectRoot: string,
  key: string,
  value: string
) => {
  const podfilePath = path.join(projectRoot, 'ios', 'Podfile');
  const podfileContent = fs.readFileSync(podfilePath, 'utf8');

  // A definition written by this plugin before (its generated block) is updated in place
  // by mergeContents, so a changed option takes effect on the next prebuild. Only a
  // definition written by hand is left alone.
  const withoutOwnBlock =
    removeGeneratedContents(
      podfileContent,
      `rn-video-set-${key.toLowerCase()}`
    ) ?? podfileContent;
  if (withoutOwnBlock.includes(`$${key} =`)) {
    console.warn(
      `RNV - Podfile already contains a definition for "$${key}". Skipping...`
    );
    return;
  }

  // mergeContents throws ERR_NO_MATCH when its anchor is missing rather than reporting
  // `didMerge: false`; a Podfile this plugin does not understand should warn, not abort
  // prebuild. Anything else (e.g. a Podfile that cannot be written) is a real failure.
  try {
    mergeExpoPodfile(podfileContent, podfilePath, key, value);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_NO_MATCH') {
      throw error;
    }
    console.warn(
      `RNV - Failed to write "$${key} = ${value}" to Podfile: could not find \`platform :ios\`. Add the line to ios/Podfile yourself.`
    );
  }
};

const mergeExpoPodfile = (
  podfileContent: string,
  podfilePath: string,
  key: string,
  value: string
) => {
  const newPodfileContent = mergeContents({
    tag: `rn-video-set-${key.toLowerCase()}`,
    src: podfileContent,
    newSrc: `$${key} = ${value}`,
    anchor: /platform :ios/,
    offset: 0,
    comment: '#',
  });

  if (newPodfileContent.didMerge) {
    fs.writeFileSync(podfilePath, newPodfileContent.contents);
  } else if (!podfileContent.includes(`$${key} = ${value}`)) {
    // Not merged because this exact block is already there is fine (a repeated prebuild).
    console.warn(`RNV - Failed to write "$${key} = ${value}" to Podfile`);
  }
};
