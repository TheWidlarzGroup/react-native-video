import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// There are no Kotlin unit tests, so this reads the source; smoke-buffer-config.yaml runs a
// dependingOnMemory player. Gradle gives an app the newest Media3 any dependency asks for,
// and an app may set media3Version itself, so the library must not depend on the parts of
// DefaultLoadControl that change between releases (#4895).
const ANDROID = join(__dirname, '../android');
const SOURCES = join(ANDROID, 'src/main/java');
const LOAD_CONTROL = readFileSync(
  join(SOURCES, 'com/twg/video/core/player/BufferingStrategyLoadControl.kt'),
  'utf8'
);

function kotlinFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return kotlinFiles(path);
    return name.endsWith('.kt') ? [path] : [];
  });
}

test('a DefaultLoadControl is only made by its builder', () => {
  for (const file of kotlinFiles(SOURCES)) {
    const source = readFileSync(file, 'utf8');
    // The protected constructor is gone since 1.9 (NoSuchMethodError when the app runs it).
    expect({
      file,
      constructed: /DefaultLoadControl\s*\(/.test(source),
    }).toEqual({
      file,
      constructed: false,
    });
  }
});

test('the bufferingStrategy load control is a proxy, not a LoadControl class', () => {
  // A class implementing LoadControl misses the abstract methods of other releases:
  // getAllocator() before 1.9, getAllocator(PlayerId) since (AbstractMethodError).
  expect(LOAD_CONTROL).not.toMatch(
    /class\s+\w+[^{]*:\s*(Default)?LoadControl\b/
  );
  expect(LOAD_CONTROL).toContain('Proxy.newProxyInstance');
  expect(LOAD_CONTROL).toContain('arrayOf(LoadControl::class.java)');
});

test('apps that shrink their code keep the method the proxy looks up by name', () => {
  expect(LOAD_CONTROL).toContain('getMethod(\n      "shouldContinueLoading"');
  const gradle = readFileSync(join(ANDROID, 'build.gradle'), 'utf8');
  expect(gradle).toContain('consumerProguardFiles "proguard-rules.pro"');
  const rules = readFileSync(join(ANDROID, 'proguard-rules.pro'), 'utf8');
  expect(rules).toContain('interface androidx.media3.exoplayer.LoadControl');
  expect(rules).toContain(
    'boolean shouldContinueLoading(androidx.media3.exoplayer.LoadControl$Parameters);'
  );
});
