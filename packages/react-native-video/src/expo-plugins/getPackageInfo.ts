export function getPackageInfo(): { name: string; version: string } {
  // src/expo-plugins/getPackageInfo.ts
  try {
    const packageJson = require('../../package.json');

    return {
      name: packageJson.name,
      version: packageJson.version,
    };
  } catch {}

  // lib/commonjs/expo-plugins/getPackageInfo.js
  try {
    const packageJson = require('../../../package.json');

    return {
      name: packageJson.name,
      version: packageJson.version,
    };
  } catch {}

  throw new Error('Failed to get (react-native-video) package info');
}
