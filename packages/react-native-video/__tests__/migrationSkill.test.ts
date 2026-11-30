import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// The agent skill's v6 -> v7 table has to map every public v6 name (v6Names/v6-names.json, made
// by v6Names/generate.mjs from the types of support/6.x.x), and every v7 name in it has to exist.
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const SKILL = 'skills/react-native-video/references/migration-v6-to-v7.md';
const GUIDE = 'docs/docs/updating.md';
const SRC = 'packages/react-native-video/src';

const v6: Record<string, string[]> & {
  eventPayloads: Record<string, string[]>;
} = JSON.parse(
  read('packages/react-native-video/__tests__/v6Names/v6-names.json')
);

type Row = { v6: string[]; where: string; v7: string[]; text: string };

const codeSpans = (cell: string) =>
  [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
const identifier = (code: string) => /^[A-Za-z_]\w*/.exec(code)?.[0] ?? code;

// The rows of the tables under a heading, up to the next heading of any level.
function rowsUnder(markdown: string, heading: string): Row[] {
  const lines = markdown.split('\n');
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`no "${heading}" in ${SKILL}`);
  const rows: Row[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break;
    if (!line.startsWith('|')) continue;
    const cells = line
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells[0] === 'v6' || /^-+$/.test(cells[0]!)) continue;
    rows.push({
      v6: codeSpans(cells[0]!).map(identifier),
      where: cells[1]!,
      v7: codeSpans(cells[2]!),
      text: line,
    });
  }
  return rows;
}

const skill = read(SKILL);

const SECTIONS: [heading: string, names: string][] = [
  ['## Props', 'props'],
  ['### subtitleStyle', 'subtitleStyle'],
  ['### controlsStyles', 'controlsStyles'],
  ['## Source', 'source'],
  ['### bufferConfig', 'bufferConfig'],
  ['### bufferConfig.live', 'bufferConfigLive'],
  ['### textTracks', 'textTracks'],
  ['### cmcd', 'cmcd'],
  ['### drm', 'drm'],
  ['## Events', 'events'],
  ['## Ref methods', 'methods'],
  ['### VideoDecoderProperties', 'decoderInfo'],
  ['## Types and enums', 'exports'],
  ['## Build configuration', 'expoPlugin'],
];
const allRows = SECTIONS.flatMap(([heading]) => rowsUnder(skill, heading));

describe('the v6 names in the migration table', () => {
  for (const [heading, names] of SECTIONS) {
    test(heading, () => {
      const mapped = rowsUnder(skill, heading).flatMap((row) => row.v6);
      expect({
        missing: v6[names]!.filter((name) => !mapped.includes(name)),
        unknown: mapped.filter((name) => !v6[names]!.includes(name)),
        repeated: mapped.filter((name, i) => mapped.indexOf(name) !== i),
      }).toEqual({ missing: [], unknown: [], repeated: [] });
    });
  }

  test('every field of a v6 event payload is in the row of the event', () => {
    const rows = rowsUnder(skill, '## Events');
    const missing = Object.entries(v6.eventPayloads).flatMap(
      ([event, fields]) => {
        const text = rows.find((row) => row.v6.includes(event))?.text ?? '';
        return fields
          .filter((field) => !new RegExp(`\\b${field}\\b`).test(text))
          .map((field) => `${event}.${field}`);
      }
    );
    expect(missing).toEqual([]);
  });
});

test('the commands work when they are copied from the file', () => {
  // Inside a table cell a pipe is written \|, which grep -E reads as a plain character.
  const commands = skill
    .split('\n')
    .flatMap(codeSpans)
    .filter((code) => code.startsWith('grep -'));
  expect(commands.length > 2).toBe(true);
  expect(commands.filter((code) => code.includes('\\|'))).toEqual([]);
});

describe('the v6 names in the migration guide', () => {
  // A name counts when it is in the first column of a table (the second one under "Not in v7
  // yet", where the first one names the area), or in the list of source fields that are gone.
  // The table of behavior changes does not map names.
  const [mapped, notYet] = read(GUIDE)
    .replace(/### 3\. Check the behavior changes[^]*?\n### /, '')
    .split('### Not in v7 yet');
  const cells = (markdown: string, columns: number) =>
    markdown
      .split('\n')
      .filter(
        (line) => line.startsWith('|') || line.includes('are gone as well')
      )
      .map((line) =>
        line.startsWith('|')
          ? line
              .split('|')
              .slice(1, 1 + columns)
              .join()
          : line
      )
      .join('\n');
  const guide = `${cells(mapped!, 1)}\n${cells(notYet!, 2)}`;
  for (const names of ['props', 'source', 'events', 'methods', 'decoderInfo']) {
    test(names, () => {
      const missing = v6[names]!.filter(
        (name) => !new RegExp(`\`[^\`\n]*\\b${name}\\b[^\`\n]*\``).test(guide)
      );
      expect(missing).toEqual([]);
    });
  }
});

describe('the v7 names in the migration table', () => {
  const parse = (path: string) =>
    ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest);

  // The members of interfaces and of the object literals a type alias is made of.
  function members(path: string, ...names: string[]): string[] {
    const out: string[] = [];
    const collect = (list: readonly ts.TypeElement[]) =>
      out.push(...list.map((m) => (m.name as ts.Identifier).text));
    const visit = (type: ts.TypeNode) => {
      if (ts.isTypeLiteralNode(type)) collect(type.members);
      if (ts.isIntersectionTypeNode(type)) type.types.forEach(visit);
    };
    for (const s of parse(path).statements) {
      if (ts.isInterfaceDeclaration(s) && names.includes(s.name.text)) {
        collect(s.members);
      } else if (ts.isTypeAliasDeclaration(s) && names.includes(s.name.text)) {
        visit(s.type);
      }
    }
    if (out.length === 0) throw new Error(`no ${names.join(', ')} in ${path}`);
    return out;
  }

  // Every name the package exports, following `export type * from`.
  function exportedNames(path: string): string[] {
    return parse(path).statements.flatMap((s) => {
      if (ts.isExportDeclaration(s)) {
        if (s.exportClause && ts.isNamedExports(s.exportClause)) {
          return s.exportClause.elements.map((e) => e.name.text);
        }
        const target = (s.moduleSpecifier as ts.StringLiteral).text;
        return exportedNames(join(dirname(path), `${target}.ts`));
      }
      return (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) &&
        s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        ? [s.name.text]
        : [];
    });
  }

  const types = `${SRC}/core/types`;

  // The fields of the object a player event gets, or undefined when it gets a plain value.
  function payloadFields(event: string): string[] | undefined {
    for (const s of parse(`${types}/Events.ts`).statements) {
      if (!ts.isInterfaceDeclaration(s)) continue;
      const m = s.members.find((x) => (x.name as ts.Identifier).text === event);
      const type = (m as ts.PropertySignature | undefined)?.type;
      if (!type || !ts.isFunctionTypeNode(type)) continue;
      const param = type.parameters[0]?.type;
      if (!param || !ts.isTypeReferenceNode(param)) return undefined;
      const name = (param.typeName as ts.Identifier).text;
      const here = parse(`${types}/Events.ts`).statements.some(
        (x) => ts.isInterfaceDeclaration(x) && x.name.text === name
      );
      return here ? members(`${types}/Events.ts`, name) : undefined;
    }
    throw new Error(`no event ${event}`);
  }
  const viewProps = `${SRC}/core/video-view/VideoViewProps.ts`;
  const known: Record<string, string[]> = {
    'player': [
      ...members(
        `${types}/VideoPlayerBase.ts`,
        'VideoPlayerSpecBase',
        'VideoPlayerBase'
      ),
      ...members(`${types}/WebVideoPlayer.ts`, 'WebVideoPlayer'),
    ],
    'config': members(`${types}/VideoConfig.ts`, 'VideoConfig'),
    'bufferConfig': members(`${types}/BufferConfig.ts`, 'BufferConfig'),
    'livePlayback': members(`${types}/BufferConfig.ts`, 'LivePlaybackParams'),
    'externalSubtitles': members(
      `${types}/VideoConfig.ts`,
      'ExternalSubtitleWithCustomType'
    ),
    'cmcd': members(`${types}/VideoConfig.ts`, 'CmcdConfiguration'),
    'drm': members(`${types}/DrmParams.ts`, 'DrmParams'),
    // testID and the other React Native view props are inherited.
    'view': [
      ...members(viewProps, 'VideoViewProps', 'VideoViewOverlayProps'),
      'testID',
    ],
    'subtitleStyle': members(`${types}/SubtitleStyle.ts`, 'SubtitleStyle'),
    'controlsStyles': members(`${types}/ControlsStyles.ts`, 'ControlsStyles'),
    'ref': members(viewProps, 'VideoViewRef'),
    'player event': members(
      `${types}/Events.ts`,
      'VideoPlayerEvents',
      'JSVideoPlayerEvents'
    ),
    'view event': members(`${types}/Events.ts`, 'VideoViewEvents'),
    'export': exportedNames(`${SRC}/index.tsx`),
    'plugin': members(`${SRC}/expo-plugins/@types.ts`, 'ConfigProps'),
    '-': [],
  };

  const everywhere = Object.values(known).flat();

  test('the v7 payloads of the events are in the types', () => {
    const wrong = rowsUnder(skill, '## Events').flatMap((row) => {
      if (row.where !== 'player event') return [];
      const payload = /→ `\{([^}]*)\}`/.exec(row.text)?.[1];
      const fields = payloadFields(identifier(row.v7[0]!));
      if (payload === undefined) return [];
      return payload
        .split(',')
        .map((field) => field.trim())
        .filter((field) => !fields?.includes(field))
        .map((field) => `${row.v7[0]}: ${field}`);
    });
    expect(wrong).toEqual([]);
  });

  test('exist in the v7 types', () => {
    const wrong = allRows.flatMap((row) => {
      const names = known[row.where];
      if (!names) return [`unknown place "${row.where}": ${row.text}`];
      // "-" has no v7 name, everything else has at least one.
      if ((row.where === '-') !== (row.v7.length === 0)) return [row.text];
      if (row.where === '-') {
        // Types and enums with the same name can mean something else in v7.
        return row.v6
          .filter((name) => everywhere.includes(name))
          .map((name) => `${name} is "-", but v7 has that name`);
      }
      return row.v7
        .filter((code) => !names.includes(identifier(code)))
        .map((code) => `${row.v6.join(', ')} -> ${row.where} ${code}`);
    });
    expect(wrong).toEqual([]);
  });
});
