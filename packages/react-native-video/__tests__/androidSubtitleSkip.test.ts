import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// An external subtitle file that cannot be loaded is left out on Android, and the video plays
// (as on iOS). There are no Kotlin unit tests, so this reads the source; the e2e flows
// smoke-subtitles-404 and smoke-subtitles-closed-port run it.
const KOTLIN = join(__dirname, '../android/src/main/java/com/twg/video');
const read = (path: string) => readFileSync(join(KOTLIN, path), 'utf8');
const player = read('hybrids/videoplayer/HybridVideoPlayer.kt');
const source = read('hybrids/videoplayersource/HybridVideoPlayerSource.kt');
const weak = read('core/player/WeakPlayerListeners.kt');

test('a file that loads but cannot be parsed is skipped too, by the address of the failed load', () => {
  // A ParserException says nothing about the file; the analytics listener keeps the address.
  expect(player).toContain('override fun onLoadError(');
  expect(player).toContain(
    'lastFailedLoadUri = loadEventInfo.dataSpec.uri.toString()'
  );
  expect(player).toContain(
    'if (causes.any { it is ParserException }) lastFailedLoadUri else null'
  );
  // The weak listener the player is registered with passes it on.
  expect(weak).toContain(
    'listener?.onLoadError(eventTime, loadEventInfo, mediaLoadData, error, wasCanceled)'
  );
});

test('the address is compared with the configured one after normalizing it', () => {
  expect(source).toContain('firstOrNull { sameAddress(it.uri, uri) }');
  expect(source).toContain(
    'Uri.decode(Uri.parse(value).normalizeScheme().toString())'
  );
});

test('a source set into a player again tries every file again', () => {
  expect(source).toContain('fun resetSkippedSubtitles()');
  const setMediaSource = player.slice(
    player.indexOf('private fun setMediaSource(')
  );
  expect(setMediaSource.slice(0, 300)).toContain(
    'hybridSource.resetSkippedSubtitles()'
  );
  // The reload after a skip sets a new source built without the file, without the reset (a
  // MediaSource prepared by another player sharing this source cannot be set again).
  const skip = player.slice(
    player.indexOf('private fun skipFailedSubtitleFile(')
  );
  expect(skip.slice(0, 2000)).toContain(
    'player.setMediaSource(hybridSource.buildClippedMediaSource(), positionMs)'
  );
});

test('a file another player sharing the source already skipped counts as handled', () => {
  const skip = source.slice(source.indexOf('fun skipExternalSubtitle('));
  const body = skip.slice(0, skip.indexOf('\n  }\n'));
  expect(body).toContain('skippedSubtitleUris.add(subtitleUri)');
  expect(body).not.toContain('if (!skippedSubtitleUris.add');
  expect(body).toContain('return true');
});
