import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  tryParseNativeVideoError,
  VideoComponentError,
  VideoRuntimeError,
} from '../src/core/types/VideoError';

// Every error code documented in docs/docs/player/errors.md, encoded the way native sends it, has
// to come out of tryParseNativeVideoError as the class the docs promise: view/* as
// VideoComponentError, the rest as VideoRuntimeError, with the code and the message intact.
// web/* codes are created on web directly and never go through this parser.

const ERRORS_MD = readFileSync(
  join(__dirname, '../../../docs/docs/player/errors.md'),
  'utf8'
);
const documented = [
  ...new Set(
    Array.from(
      ERRORS_MD.matchAll(/^\| `([a-z]+\/[a-z-]+)`/gm),
      (match) => match[1]!
    )
  ),
].filter((code) => !code.startsWith('web/'));

const encoded = (code: string, message: string) => `{%@${code}::${message}@%}`;

test('the docs list the error codes (the table was found)', () => {
  expect(documented.length).toBeGreaterThan(20);
  expect(documented).toContain('player/playback-failed');
  expect(documented).toContain('view/not-found');
});

for (const code of documented) {
  test(`${code} parses to the documented class with its code and message`, () => {
    const parsed = tryParseNativeVideoError(
      new Error(encoded(code, `message for ${code}`))
    ) as VideoRuntimeError | VideoComponentError;
    const expectedClass = code.startsWith('view/')
      ? VideoComponentError
      : VideoRuntimeError;
    expect(parsed).toBeInstanceOf(expectedClass);
    expect(parsed.code).toBe(code as never);
    expect(parsed.message).toBe(`message for ${code}`);
  });
}
