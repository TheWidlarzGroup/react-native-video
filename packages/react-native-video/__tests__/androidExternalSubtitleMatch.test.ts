import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Android told an external subtitle from the stream's own text tracks by its label:
// `label.contains(subtitle.label)`. An external "English" also matched the stream's
// "English (SDH)" (which then got an `external-<n>` id instead of its own), and an empty label
// matched every track. External subtitles are now told by the id MediaItemUtils gives them,
// which Media3 copies into the track's Format.id. These tests read the Kotlin sources (there is
// no JVM test setup here); the matching rule itself is checked on the cases below.

const root = join(__dirname, '../android/src/main/java/com/twg/video');
const textTrackUtils = readFileSync(
  join(root, 'core/utils/TextTrackUtils.kt'),
  'utf8'
);
const mediaItemUtils = readFileSync(
  join(root, 'core/player/MediaItemUtils.kt'),
  'utf8'
);

test('android: no text track is matched against an external subtitle label any more', () => {
  expect(textTrackUtils).not.toContain('label.contains(subtitle.label');
  expect(textTrackUtils).not.toContain('externalSubtitles');
});

test('android: external subtitles are told by the id prefix that MediaItemUtils sets', () => {
  const prefix = /const val EXTERNAL_SUBTITLE_ID_PREFIX = "([^"]+)"/.exec(
    textTrackUtils
  )?.[1];
  expect(prefix).toBe('external-subtitle-');
  expect(textTrackUtils).toContain(
    'format.id?.contains(EXTERNAL_SUBTITLE_ID_PREFIX) == true'
  );
  expect(mediaItemUtils).toContain(
    '.setId("${TextTrackUtils.EXTERNAL_SUBTITLE_ID_PREFIX}${subtitle.uri}")'
  );
});

test('android: the list, the selection and the selected track use the same rule and the same public ids', () => {
  // Three places compute the public id; all three must say `external-<n>` for an external
  // track, so an id from getAvailableTextTracks() selects it and comes back from selectedTrack.
  const publicIds =
    textTrackUtils.match(/"external-\$globalTrackIndex"/g) ?? [];
  expect(publicIds).toHaveLength(3);
  const ruleUses = textTrackUtils.match(/isExternal\(format\)/g) ?? [];
  expect(ruleUses).toHaveLength(3);
});

// The rule on the cases from the finding: an external "English" next to the stream's own
// "English (SDH)", and an external subtitle without a label. Format ids as Media3 gives them:
// the stream's own from the manifest, the external ones from their subtitle configuration.
const isExternal = (formatId: string | null) =>
  formatId?.includes('external-subtitle-') === true;

test('android: the stream\'s "English (SDH)" is not taken for an external "English"', () => {
  const tracks = [
    { id: '1:subs/sdh', label: 'English (SDH)' },
    { id: 'external-subtitle-https://x/en.vtt', label: 'English' },
  ];
  expect(tracks.map((t) => isExternal(t.id))).toEqual([false, true]);
});

test('android: an external subtitle with an empty label marks only itself', () => {
  const tracks = [
    { id: '1:subs/en', label: 'English' },
    { id: '1:subs/de', label: 'Deutsch' },
    { id: 'external-subtitle-https://x/x.vtt', label: '' },
  ];
  expect(tracks.map((t) => isExternal(t.id))).toEqual([false, false, true]);
});
