import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

// The ES module build (`lib/module`, `"type": "module"`) keeps imports without an extension, so
// that each bundler picks the platform file (`VideoPlayer.web.js` on web, `VideoPlayer.js` on
// native). webpack 5 resolves imports in such packages as fully specified and fails on them
// unless the app adds the rule from docs/docs/fundamentals/web-support.mdx. While the source
// has such imports, the docs have to keep that rule.
const SRC = join(__dirname, '../src');
const WEB_SUPPORT = readFileSync(
  join(__dirname, '../../../docs/docs/fundamentals/web-support.mdx'),
  'utf8'
);

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')
      ? [path]
      : [];
  });

const SPECIFIER = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

// Relative imports without an extension whose target has a `.web` variant.
const platformImports = sourceFiles(SRC).flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(SPECIFIER)]
    .map((match) => match[1]!)
    .filter((specifier) => {
      const target = join(dirname(file), specifier);
      return ['.web.ts', '.web.tsx'].some((ext) => existsSync(target + ext));
    })
    .map((specifier) => `${relative(SRC, file)} -> ${specifier}`)
);

test('the source imports files with a .web variant without an extension', () => {
  expect(platformImports).toContain('index.tsx -> ./core/VideoPlayer');
  expect(platformImports).toContain('index.tsx -> ./core/video-view/VideoView');
});

test('the web docs give webpack 5 the rule for those imports', () => {
  expect(platformImports.length).toBeGreaterThan(0);
  expect(WEB_SUPPORT).toContain('### webpack 5');
  expect(WEB_SUPPORT).toMatch(
    /test: \/\\\.m\?js\$\/,\s*resolve: \{ fullySpecified: false \}/
  );
  expect(WEB_SUPPORT).toContain("extensions: ['.web.js', '.js']");
});
