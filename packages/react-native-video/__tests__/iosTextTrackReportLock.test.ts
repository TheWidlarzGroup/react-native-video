import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// selectTextTrack() reports the new subtitle on the JS thread, and AVFoundation's notification of
// the same change reports it on the main thread a few milliseconds later. Without a lock both could
// find it not reported yet, and one selectTextTrack() gave two onTrackChange events
// (smoke-external-subtitles-hls, evt-track-change-repeated). The main thread could also read a
// subtitle, lose its turn to selectTextTrack(null), and send the subtitle after the null: the last
// event then named a subtitle that was off. So one lock is held from reading the selection until
// the event is sent. This test reads the Swift source: the race needs AVFoundation and two threads.
const IOS = join(__dirname, '../ios/hybrids/VideoPlayer');
const PLAYER = readFileSync(join(IOS, 'HybridVideoPlayer.swift'), 'utf8');
const EVENTS = readFileSync(
  join(IOS, 'HybridVideoPlayer+Events.swift'),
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

const count = (text: string, part: string) => text.split(part).length - 1;

test('the selection is read, compared and reported under one lock', () => {
  const emit = body('func emitSelectedTextTrackIfChanged()');
  // Taken first and released on every return, so the read below is never older than the lock.
  expect(emit).toMatch(
    /^\{\s*textTrackReportLock\.lock\(\)\s*defer \{ textTrackReportLock\.unlock\(\) \}/
  );
  expect(count(emit, 'textTrackReportLock.unlock()')).toBe(1);
  expect(emit).toMatch(
    /let track = selectedTrack\s*guard track\?\.id != emittedTextTrackId else \{ return \}\s*emittedTextTrackId = track\?\.id/
  );
  expect(emit).toContain('_eventEmitter?.onTrackChange(');
  // Sent from here, not from a queue that could change the order.
  expect(emit).not.toContain('async');
});

test('nothing else reports a text track or changes what was reported', () => {
  const sources = PLAYER + EVENTS;
  expect(count(sources, '_eventEmitter?.onTrackChange(')).toBe(1);
  // The declaration, the comparison and the write.
  expect(count(sources, 'emittedTextTrackId')).toBe(3);
});
