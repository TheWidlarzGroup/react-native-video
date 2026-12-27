import { describe, test, expect } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLEARKEY_KID } from './clearkey.mjs';
import { CLEARKEY_SYSTEM_ID, tencKeyIds, uuidOf, withClearKeyProtection } from './dash-clearkey.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'media/dash-clearkey');
const manifest = readFileSync(join(dir, 'manifest.mpd'), 'utf8');

// The committed fixture is not reproducible byte for byte (ffmpeg draws new IVs), so these
// check that what is committed still belongs to the key the license server hands out.
describe('media/dash-clearkey', () => {
  test('every AdaptationSet names the ClearKey test key id', () => {
    const sets = manifest.split('<AdaptationSet').slice(1);
    expect(sets).toHaveLength(2);
    for (const set of sets) {
      expect(set).toContain(`cenc:default_KID="${uuidOf(CLEARKEY_KID)}"`);
      expect(set).toContain(`schemeIdUri="urn:uuid:${CLEARKEY_SYSTEM_ID}"`);
    }
    expect(manifest).toContain('xmlns:cenc="urn:mpeg:cenc:2013"');
  });

  test('both tracks are encrypted under that key id', () => {
    for (const init of ['init-0.mp4', 'init-1.mp4']) {
      expect([init, tencKeyIds(readFileSync(join(dir, init)))]).toEqual([init, [CLEARKEY_KID]]);
    }
  });

  test('every segment the manifest lists is there and carries sample encryption', () => {
    // 8 s in 2 s segments, numbered from 1, for representations 0 (video) and 1 (audio).
    expect(manifest).toContain('mediaPresentationDuration="PT8.0S"');
    expect(manifest.match(/duration="2000000"/g)).toHaveLength(2);
    for (const rep of [0, 1]) {
      for (let n = 1; n <= 4; n += 1) {
        const file = join(dir, `seg-${rep}-${String(n).padStart(3, '0')}.m4s`);
        expect([file, existsSync(file)]).toEqual([file, true]);
        expect(readFileSync(file).includes(Buffer.from('senc'))).toBe(true);
      }
    }
  });
});

describe('withClearKeyProtection', () => {
  const plain =
    '<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">\n\t<Period>\n' +
    '\t\t<AdaptationSet id="0">\n\t\t</AdaptationSet>\n\t</Period>\n</MPD>\n';

  test('adds both ContentProtection elements and the cenc namespace', () => {
    const out = withClearKeyProtection(plain, CLEARKEY_KID);
    expect(out).toContain('<MPD xmlns:cenc="urn:mpeg:cenc:2013" xmlns=');
    expect(out).toContain(
      `\t\t<AdaptationSet id="0">\n\t\t\t<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="${uuidOf(CLEARKEY_KID)}" />\n`
    );
    expect(out.match(/<ContentProtection/g)).toHaveLength(2);
  });

  test('leaves a protected manifest as it is, and refuses one without AdaptationSet', () => {
    const once = withClearKeyProtection(plain, CLEARKEY_KID);
    expect(withClearKeyProtection(once, CLEARKEY_KID)).toBe(once);
    expect(() => withClearKeyProtection('<MPD></MPD>')).toThrow();
  });

  test('writes a key id as a UUID', () => {
    expect(uuidOf('a7e61c373e219033c21091fa607bf3b8')).toBe('a7e61c37-3e21-9033-c210-91fa607bf3b8');
  });
});
