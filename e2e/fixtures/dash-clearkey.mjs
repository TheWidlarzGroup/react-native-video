// media/dash-clearkey/: short.mp4 as DASH, encrypted with CENC (cenc-aes-ctr) under the
// ClearKey test key (clearkey.mjs). generate.sh writes it with ffmpeg; this script then adds
// what ffmpeg leaves out: the ContentProtection of the manifest. ffmpeg writes no pssh box, so
// the player learns the key id from `cenc:default_KID` (Media3 builds a common pssh from it,
// which its ClearKey session manager accepts).
//
//   node dash-clearkey.mjs [manifest]   (default media/dash-clearkey/manifest.mpd)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLEARKEY_KID } from './clearkey.mjs';

export const CLEARKEY_SYSTEM_ID = 'e2719d58-a985-b3c9-781a-b030af78d30e';
export const CENC_NAMESPACE = 'urn:mpeg:cenc:2013';

/** 32 hex digits → the UUID form a manifest writes (8-4-4-4-12). */
export function uuidOf(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The manifest with ContentProtection for the key id in every AdaptationSet, and the cenc
 * namespace on the MPD. A manifest that has ContentProtection already is returned as it is.
 */
export function withClearKeyProtection(mpd, kidHex = CLEARKEY_KID) {
  if (mpd.includes('<ContentProtection')) return mpd;
  const sets = mpd.match(/<AdaptationSet\b[^>]*>/g) ?? [];
  if (sets.length === 0) throw new Error('no AdaptationSet in the manifest');
  const withNamespace = mpd.replace(/<MPD\b/, `<MPD xmlns:cenc="${CENC_NAMESPACE}"`);
  return withNamespace.replace(/(\n?)([ \t]*)(<AdaptationSet\b[^>]*>)/g, (_, newline, indent, open) => {
    const inner = `${indent}\t`;
    return (
      `${newline}${indent}${open}\n` +
      `${inner}<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="${uuidOf(kidHex)}" />\n` +
      `${inner}<ContentProtection schemeIdUri="urn:uuid:${CLEARKEY_SYSTEM_ID}" value="ClearKey1.0" />`
    );
  });
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'sinf', 'schi']);
// Bytes between a sample entry's header and its child boxes.
const SAMPLE_ENTRY_SKIP = { encv: 78, enca: 28 };

/** The key ids in the tenc boxes of an initialization segment, in hex. */
export function tencKeyIds(buffer) {
  const ids = [];
  const walk = (start, end) => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = buffer.readUInt32BE(offset);
      const type = buffer.toString('latin1', offset + 4, offset + 8);
      let header = 8;
      if (size === 1) {
        size = Number(buffer.readBigUInt64BE(offset + 8));
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) throw new Error(`bad ${type} box at ${offset}`);
      const body = offset + header;
      if (type === 'tenc') ids.push(buffer.toString('hex', body + 8, body + 24));
      else if (CONTAINERS.has(type)) walk(body, offset + size);
      else if (type === 'stsd') walk(body + 8, offset + size);
      else if (type in SAMPLE_ENTRY_SKIP) walk(body + SAMPLE_ENTRY_SKIP[type], offset + size);
      offset += size;
    }
  };
  walk(0, buffer.length);
  return ids;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest =
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'media/dash-clearkey/manifest.mpd');
  writeFileSync(manifest, withClearKeyProtection(readFileSync(manifest, 'utf8')));
  console.log(`ContentProtection for ${uuidOf(CLEARKEY_KID)} in ${manifest}`);
}
