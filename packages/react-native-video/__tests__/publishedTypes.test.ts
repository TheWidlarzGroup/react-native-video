import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// `stripInternal` removes every declaration marked `@internal` from the published .d.ts
// files, also one that another published type still uses. Apps with `skipLibCheck: false`
// then get an error, the others silently get `any`. This emits the declarations like the
// build does and looks for such dangling references (modules outside `src` are not needed).
const DANGLING = new Set([
  2304, // Cannot find name 'X'
  2305, // Module has no exported member 'X'
  2552, // Cannot find name 'X'. Did you mean 'Y'?
  2724, // Module has no exported member named 'X'. Did you mean 'Y'?
]);

const root = join(fileURLToPath(import.meta.url), '../..');

const emitDeclarations = (outDir: string) => {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(root, 'tsconfig.build.json'),
    { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  )!;
  ts.createProgram(config.fileNames, config.options).emit();
};

test('no published type refers to a declaration that stripInternal removed', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'rnv-types-'));
  try {
    emitDeclarations(outDir);
    const files = readdirSync(join(outDir, 'src'), { recursive: true })
      .map((name) => join(outDir, 'src', String(name)))
      .filter((name) => name.endsWith('.d.ts'));
    expect(files.length).toBeGreaterThan(20);

    const program = ts.createProgram(files, {
      noEmit: true,
      types: [],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ESNext,
      lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'],
      jsx: ts.JsxEmit.ReactJSX,
    });
    const dangling = files
      .flatMap((name) =>
        program.getSemanticDiagnostics(program.getSourceFile(name))
      )
      .filter(({ code }) => DANGLING.has(code))
      .map(
        ({ file, messageText }) =>
          `${file?.fileName.slice(outDir.length + 1)}: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`
      );
    expect(dangling).toEqual([]);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}, 60_000);
