import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// iOS tells an external subtitle in a stream's text tracks by its name: HLSSubtitleInjector writes
// the label into the playlist as the rendition's NAME. These tests read the Swift sources.
const IOS = join(__dirname, '../ios');
const PLAYER = readFileSync(
  join(IOS, 'hybrids/VideoPlayer/HybridVideoPlayer.swift'),
  'utf8'
);
const INJECTOR = readFileSync(
  join(IOS, 'core/HLSSubtitleInjector.swift'),
  'utf8'
);

test('the injector writes the label as the rendition NAME, unchanged', () => {
  expect(INJECTOR).toContain('NAME=\\"\\(subtitle.label)\\"');
});

test('an external subtitle matches by the whole name, and never with an empty label', () => {
  // `contains` took "English (SDH)" for an external "English", and every track for a label ""
  expect(PLAYER).not.toContain('name.contains(subtitle.label)');
  expect(PLAYER).toContain('!subtitle.label.isEmpty && name == subtitle.label');
});

test('the list and the selected track use the same rule, so the ids agree', () => {
  const uses = PLAYER.match(/isExternalSubtitle\(named: name\)/g) ?? [];
  expect(uses.length).toBe(2);
});
