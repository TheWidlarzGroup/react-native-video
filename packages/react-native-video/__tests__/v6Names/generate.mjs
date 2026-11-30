// Writes v6-names.json: every public name of react-native-video v6, read from its types.
// migrationSkill.test.ts checks that the migration table of the agent skill maps all of them.
//
// Usage: git fetch origin support/6.x.x && node generate.mjs [git ref]   (default origin/support/6.x.x)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ref = process.argv[2] ?? 'origin/support/6.x.x';
const git = (...args) =>
  execFileSync('git', args, {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

const files = new Map();
function parse(path) {
  if (!files.has(path)) {
    // "./" would be relative to the current directory, the path is from the root of the tree.
    const text = git('show', `${ref}:${path}`);
    files.set(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest));
  }
  return files.get(path);
}

const nameOf = (node) => node.name.text;
const isExported = (node) =>
  node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;

function declaration(path, name) {
  const found = parse(path).statements.find(
    (s) =>
      (ts.isInterfaceDeclaration(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isEnumDeclaration(s)) &&
      nameOf(s) === name
  );
  if (!found) throw new Error(`${name} is not in ${path} at ${ref}`);
  return found;
}

// Own members of an interface, or of the object literals a type alias is made of
// (`Readonly<{...}>`, `A & {...}`, `{...}[]`).
function members(path, name) {
  const node = declaration(path, name);
  const out = [];
  const collect = (list) => {
    for (const m of list) {
      if (ts.isPropertySignature(m) || ts.isMethodSignature(m)) {
        out.push(nameOf(m));
      }
    }
  };
  if (ts.isInterfaceDeclaration(node)) {
    collect(node.members);
    return out;
  }
  const visit = (type) => {
    if (ts.isTypeLiteralNode(type)) collect(type.members);
    else if (ts.isArrayTypeNode(type)) visit(type.elementType);
    else if (ts.isIntersectionTypeNode(type)) type.types.forEach(visit);
    else if (ts.isTypeReferenceNode(type)) type.typeArguments?.forEach(visit);
  };
  visit(node.type);
  return out;
}

const VIDEO = 'src/types/video.ts';
const EVENTS = 'src/types/events.ts';

// The payload fields of every event whose argument is a named type.
function eventPayloads() {
  const out = {};
  for (const m of declaration(EVENTS, 'ReactVideoEvents').members) {
    const type = m.type.parameters[0]?.type;
    if (!type) continue;
    const name = type.typeName.text;
    const path = parse(EVENTS).statements.some(
      (s) => ts.isTypeAliasDeclaration(s) && nameOf(s) === name
    )
      ? EVENTS
      : 'src/specs/VideoNativeComponent.ts';
    out[nameOf(m)] = members(path, name);
  }
  return out;
}

// Every name `import { … } from 'react-native-video'` can take, following `export * from`.
function exportedNames(path, seen = new Set()) {
  if (seen.has(path)) return [];
  seen.add(path);
  const out = [];
  for (const s of parse(path).statements) {
    if (ts.isExportDeclaration(s)) {
      if (s.exportClause) {
        out.push(...s.exportClause.elements.map(nameOf));
      } else {
        const target = posix.join(posix.dirname(path), s.moduleSpecifier.text);
        const file = [
          `${target}.ts`,
          `${target}.tsx`,
          `${target}/index.ts`,
        ].find((p) => tree.has(p));
        // The codegen spec also exports the native component's own types.
        out.push(
          ...exportedNames(file, seen).filter(
            (n) => !file.includes('/specs/') || /^On[A-Z]/.test(n)
          )
        );
      }
    } else if (
      (ts.isInterfaceDeclaration(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isEnumDeclaration(s)) &&
      isExported(s)
    ) {
      out.push(nameOf(s));
    }
  }
  return [...new Set(out)].sort();
}

const tree = new Set(
  git('ls-tree', '-r', '--name-only', '--full-tree', ref, 'src').split('\n')
);

const decoderInfo = [];
const visitDecoder = (node) => {
  if (ts.isMethodDeclaration(node)) decoderInfo.push(nameOf(node));
  else ts.forEachChild(node, visitDecoder);
};
visitDecoder(parse('src/VideoDecoderProperties.ts'));

const names = {
  from: git('rev-parse', ref).trim(),
  props: members(VIDEO, 'ReactVideoProps'),
  events: members(EVENTS, 'ReactVideoEvents'),
  eventPayloads: eventPayloads(),
  methods: members('src/types/video-ref.ts', 'VideoRef'),
  decoderInfo,
  source: members(VIDEO, 'ReactVideoSourceProperties'),
  bufferConfig: members(VIDEO, 'BufferConfig'),
  bufferConfigLive: members(VIDEO, 'BufferConfigLive'),
  drm: members(VIDEO, 'Drm'),
  textTracks: members(VIDEO, 'TextTracks'),
  cmcd: members(VIDEO, 'CmcdConfiguration'),
  subtitleStyle: members(VIDEO, 'SubtitleStyle'),
  controlsStyles: members(VIDEO, 'ControlsStyles'),
  exports: exportedNames('src/index.ts'),
  expoPlugin: members('src/expo-plugins/@types.ts', 'ConfigProps'),
};

writeFileSync(
  new URL('v6-names.json', import.meta.url),
  JSON.stringify(names, null, 2) + '\n'
);
