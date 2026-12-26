import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// selectAudioTrack() with no id hands the choice back to AVFoundation (selectMediaOptionAutomatically),
// which applies it asynchronously: right after the call, currentMediaSelection can still name the
// track being replaced (iOS 27 does). Acknowledged at once, onAudioTrackChange reported that track
// and a second event followed with the right one, and selectedAudioTrackId read after the first
// event did not match it (smoke-audio-tracks, evt-audio-getter-mismatch). The acknowledgement now
// waits until AVFoundation has applied the selection. This test reads the Swift source: the race
// needs AVFoundation and a simulator.
const PLAYER = readFileSync(
  join(__dirname, '../ios/hybrids/VideoPlayer/HybridVideoPlayer.swift'),
  'utf8'
);

/** The body of the first function whose declaration starts with `declaration`. */
function body(declaration: string): string {
  const start = PLAYER.indexOf(declaration);
  expect(start).toBeGreaterThan(-1);
  const open = PLAYER.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < PLAYER.length; i++) {
    if (PLAYER[i] === '{') depth++;
    if (PLAYER[i] === '}' && --depth === 0) return PLAYER.slice(open, i + 1);
  }
  throw new Error(`no end for ${declaration}`);
}

test('selectAudioTrack acknowledges through acknowledgeAudioTrackSelection, not at once', () => {
  const select = body('func selectAudioTrack(trackId: String?)');
  expect(select).toMatch(
    /let previousTrackId = self\.currentAudioTrackId\(\)\s*self\.applyAudioTrackSelection\(\)\s*self\.acknowledgeAudioTrackSelection\(\s*automatic: trackId == nil, previousTrackId: previousTrackId\)/
  );
  expect(select).not.toContain('emitAudioTrackChange(force: true)');
});

test('a given track is acknowledged at once, automatic selection waits for it to apply', () => {
  const ack = body('private func acknowledgeAudioTrackSelection(');
  // Waits only while the item still plays the track selected before the call: already
  // applied (iOS 26 usually has it by then), it is acknowledged at once too.
  expect(ack).toMatch(
    /guard automatic, let context = audioSelectionContext\(\),\s*currentAudioTrackId\(\) == previousTrackId\s*else \{\s*emitAudioTrackChange\(force: true\)\s*return\s*\}/
  );
  expect(ack).toContain('previousTrackId: previousTrackId, fallback: fallback');
  // AVFoundation posts nothing when it keeps the track it had: acknowledged anyway, later.
  expect(ack).toContain(
    'DispatchQueue.main.asyncAfter(\n      deadline: .now() + Self.automaticAudioAckFallbackSeconds, execute: fallback)'
  );
});

test('no onAudioTrackChange with the track being replaced while automatic selection is pending', () => {
  const emit = body('private func emitAudioTrackChange(force: Bool = false)');
  const held = emit.indexOf(
    '} else if selectedTrackId == pending.previousTrackId {'
  );
  const sent = emit.indexOf('_eventEmitter?.onAudioTrackChange(');
  expect(held).toBeGreaterThan(-1);
  expect(sent).toBeGreaterThan(held);
  expect(emit.slice(held, held + 300)).toMatch(
    /\{\s*(\/\/[^\n]*\n\s*)*return\s*\}/
  );
  // Once applied, that event is the acknowledgement, even when it changes nothing else.
  expect(emit).toMatch(/pendingAutomaticAudioAck = nil\s*force = true/);
});

test('release drops a pending acknowledgement', () => {
  const release = body('private func releaseOnMainThread()');
  expect(release).toContain('pendingAutomaticAudioAck?.fallback.cancel()');
});
