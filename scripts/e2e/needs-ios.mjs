// Decides whether a pull request needs the iOS E2E leg, from its changed files. It is a
// deny-list on purpose: the leg is skipped only when every file is known not to reach the
// iOS test app, so a path nobody thought of still runs it.
//
// Usage: git diff --name-only --no-renames <merge-base> <head> | needs-ios.mjs
//   (writes `ios=true|false` to $GITHUB_OUTPUT, or stdout)
import { appendFileSync, readFileSync } from 'node:fs';
import { runIfMain } from './is-main.mjs';

const IOS_UNRELATED = [
  /\.mdx?$/,
  /^LICENSE$/,
  // Not docs/package.json: docs is a workspace, its dependencies are installed with the app's.
  /^docs\/(?!package\.json$)/,
  /^skills\//,
  // Not example/package.json or example/patches: the root install applies both.
  /^example\/(src|ios|android|web)\//,
  /^packages\/[^/]+\/android\//,
  /^packages\/[^/]+\/nitrogen\/generated\/android\//,
  /^packages\/[^/]+\/__tests__\//,
  /^packages\/react-native-video\/src\/.*\.web\.tsx?$/,
  /^packages\/react-native-video\/src\/core\/web\//,
  /^scripts\/e2e\/android-/,
  /^\.github\/(ISSUE_TEMPLATE|DISCUSSION_TEMPLATE)\//,
  // Every workflow but the two that make up the iOS leg. Composite actions are not listed.
  /^\.github\/workflows\/(?!e2e\.yml$|_e2e-ios\.yml$)/,
];

export function needsIos(files) {
  // No files is not "nothing changed", it is a diff that went wrong: run the leg.
  if (files.length === 0) return true;
  return files.some((file) => !IOS_UNRELATED.some((re) => re.test(file)));
}

export function main({ env, stdout, input = () => readFileSync(0, 'utf8') }) {
  const files = input().split('\n').filter(Boolean);
  const line = `ios=${needsIos(files)}\n`;
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, line);
  stdout.write(line);
  return 0;
}

runIfMain(import.meta.url, main);
