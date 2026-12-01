import { Platform } from 'react-native';
import type { VideoConfig } from 'react-native-video';
import {
  DEFAULT_FIXTURE_PORT,
  rebaseFixtureSources,
  type ScenarioName,
} from './deepLink';
import { LIMIT_BITRATE, LOADER_SOURCE_HOLD_MS } from './eventLog';

/**
 * Fixture server on the CI host (or dev machine):
 * `node e2e/fixtures/serve.mjs e2e/fixtures/media 8090`. The Android emulator reaches the
 * host at 10.0.2.2, the iOS simulator at localhost. The config plugin
 * (rnv-e2e-plugin.mjs) allows cleartext HTTP on Android.
 */
const fixtureBase = (port: number): string =>
  Platform.select({
    android: `http://10.0.2.2:${port}`,
    default: `http://localhost:${port}`,
  });

// Where the fixture server is for this run. A live binding: `setFixturePort` moves it, so
// read it when the URL is built (inside a function), not into a module-level constant.
export let FIXTURE_BASE = fixtureBase(DEFAULT_FIXTURE_PORT);

// Every source `fixture()` has handed out, so `setFixturePort` can move them too.
const fixtureSources: VideoConfig[] = [];
// The same for the external subtitle files of the subtitle scenarios.
const subtitleFiles: { uri: string }[] = [];

// mp4-cache: a token per app launch, so the fixture server can cut off exactly this source
// (`/__go-offline?token=`), and a fresh launch (cleared app data, empty cache) starts online.
export const CACHE_TOKEN = Math.random().toString(36).slice(2);

// error-503-retry(-offline): a token per app launch, so the fixture server can count this source's
// requests (`/__requests?token=`).
export const RETRY_TOKEN = Math.random().toString(36).slice(2);

// mp4-headers / hls-headers: a value per app launch for the request header, so the fixture
// server counts only this source's requests (`/__header-watch`, `/__header-stats`).
export const HEADER_NAME = 'X-RNV-Test';
export const HEADER_TOKEN = Math.random().toString(36).slice(2);

// hls-max-resolution and the other limits: a header value per app launch and load, so the fixture
// server tells which renditions each load asked for (`/__paths`). The replacements repeat the
// source of `video-tracks`.
export const LIMIT_TOKENS = {
  open: Math.random().toString(36).slice(2),
  limited: Math.random().toString(36).slice(2),
  lifted: Math.random().toString(36).slice(2),
};
export type LimitPhase = keyof typeof LIMIT_TOKENS;

// hls-buffer-*: a header value per app launch and load, counted as above.
export const BUFFER_TOKENS = {
  small: Math.random().toString(36).slice(2),
  default: Math.random().toString(36).slice(2),
  smallAfter: Math.random().toString(36).slice(2),
  defaultAfter: Math.random().toString(36).slice(2),
};
export type BufferPhase = keyof typeof BUFFER_TOKENS;

// mp4-background-loading: the server holds this id until the app releases it.
export const BACKGROUND_HOLD_ID = Math.random().toString(36).slice(2);

// Every scenario starts its own load after attaching listeners (see ScenarioScreen).
const fixture = (path: string): VideoConfig => {
  const source: VideoConfig = {
    uri: `${FIXTURE_BASE}/${path}`,
    initializeOnCreation: false,
  };
  fixtureSources.push(source);
  return source;
};

const limitSource = (
  phase: LimitPhase,
  bufferConfig?: VideoConfig['bufferConfig']
): VideoConfig =>
  Object.assign(fixture('hls-quality/index.m3u8'), {
    headers: { [HEADER_NAME]: LIMIT_TOKENS[phase] },
    bufferConfig,
  });
const LIMIT_RESOLUTION = {
  preferredMaximumResolution: { width: 320, height: 180 },
};

const bufferSource = (phase: BufferPhase, small: boolean): VideoConfig =>
  Object.assign(fixture('hls/index.m3u8'), {
    headers: { [HEADER_NAME]: BUFFER_TOKENS[phase] },
    bufferConfig: small
      ? {
          minBufferMs: 2000,
          maxBufferMs: 2000,
          bufferForPlaybackMs: 500,
          bufferForPlaybackAfterRebufferMs: 500,
        }
      : undefined,
  });

// A fixture whose requests the server keeps waiting until `holdMs` after the first one
// (e2e/fixtures/serve.mjs, `?hold=&holdId=`). The id is new on every app launch: the
// server outlives the app, and it holds an id only once.
const heldFixture = (path: string, holdMs: number): VideoConfig =>
  fixture(
    `${path}?hold=${holdMs}&holdId=${Date.now()}-${Math.round(Math.random() * 1e9)}`
  );

// An HLS fixture with one external subtitle track, cues.vtt unless another file is named.
const withExternalSubtitles = (
  path: string,
  file = 'cues.vtt'
): VideoConfig => {
  const subtitle = {
    uri: `${FIXTURE_BASE}/subs/${file}`,
    label: 'English',
    language: 'en',
    type: 'vtt' as const,
  };
  subtitleFiles.push(subtitle);
  return { ...fixture(path), externalSubtitles: [subtitle] };
};

// Built for the default port; `setFixturePort` moves every entry when a run uses another
// one, so `SCENARIO_SOURCES[name]` and `scenarioSource(name)` give the same source.
// External WebVTT for the 8 s clips (e2e/fixtures/media/subs-<code>.vtt). The labels are
// plain ASCII and distinct: Android recognises an external track by its label.
const subtitle = (code: 'en' | 'es', label: string) =>
  ({
    uri: `${FIXTURE_BASE}/subs-${code}.vtt`,
    label,
    language: code,
    type: 'vtt',
  }) as const;

/**
 * The languages getAvailableTextTracks() must list for a scenario with external
 * subtitles, in no particular order. A scenario listed here reports its text tracks once
 * after onLoad and shows the subtitle controls (see ScenarioScreen).
 */
export const SCENARIO_TEXT_LANGUAGES: Partial<
  Record<ScenarioName, readonly string[]>
> = {
  'mp4-external-subs': ['en', 'es'],
  // The es file can't be loaded: the video plays and the list has only en.
  'mp4-subs-404': ['en'],
  'mp4-subs-closed-port': ['en'],
  'hls-external-subs': ['es'],
};

export const SCENARIO_SOURCES: Record<ScenarioName, VideoConfig> = {
  'mp4': fixture('short.mp4'), // 8 s, testsrc + sine audio
  'mp4-preload': fixture('short.mp4'),
  'mp4-release-mid-playback': fixture('short.mp4'),
  // iOS used to crash on a negative forward buffer; it is ignored now.
  'mp4-progress-1s': {
    ...fixture('short.mp4'),
    bufferConfig: { preferredForwardBufferDurationMs: -1 },
  },
  'mp4-external-screen': fixture('short.mp4'),
  'mp4-props-before-init': fixture('short.mp4'),
  'mp4-required': fixture('short.mp4'), // replaced in ScenarioScreen: unit tests load this file
  // Held until the app is in the background (`/__release?holdId=`, see ScenarioScreen)
  'mp4-background-loading': fixture(
    `short.mp4?hold=60000&holdId=${BACKGROUND_HOLD_ID}`
  ),
  'mp4-buffer-config': {
    ...fixture('short.mp4'),
    bufferConfig: { minBufferMs: 15000 },
  },
  'mp4-loader': heldFixture('short.mp4', LOADER_SOURCE_HOLD_MS),
  'mp4-start-position': { ...fixture('short.mp4'), startPosition: 5000 },
  'mp4-crop': { ...fixture('short.mp4'), cropStart: 2000, cropEnd: 5000 },
  'mp4-cache': {
    ...fixture(`short.mp4?token=${CACHE_TOKEN}`),
    shouldCache: true,
  },
  // A token per launch too: its own cache key, never the one smoke-cache.yaml fills.
  'mp4-cache-manage': {
    ...fixture(`short.mp4?token=cache-manage-${CACHE_TOKEN}`),
    shouldCache: true,
  },
  'mp4-fullscreen-rotate': fixture('short.mp4'),
  'mp4-media-session': fixture('short.mp4'),
  'mp4-controls': fixture('short.mp4'),
  'mp4-controls-styles': fixture('short.mp4'),
  'mp4-controls-no-play-pause': fixture('short.mp4'),
  'mp4-fullscreen-cycle': fixture('short.mp4'),
  'hls': fixture('hls/index.m3u8'), // ~8 s VOD, 2 s segments
  // The server answers 401 to a request without the header.
  'hls-no-resolution': {
    ...fixture('__protected/hls-no-resolution/index.m3u8'),
    headers: { 'x-e2e-key': 'fixture' },
  },
  'hls-type': { ...fixture('hls-noext/stream'), type: 'm3u8' },
  'error-404': fixture('does-not-exist.mp4'),
  'error-404-loader': fixture('does-not-exist.mp4'),
  'error-404-loader-retry': fixture('does-not-exist.mp4'),
  'error-404-loader-late': fixture('does-not-exist.mp4'),
  'error-503-retry': {
    ...fixture(`__unavailable/short.mp4?token=${RETRY_TOKEN}`), // 503, which is retried
    minLoadRetryCount: 1,
  },
  // disableDisconnectError retries without end only while there is no connection (Android;
  // other platforms ignore it). A server that answers is not a lost connection.
  'error-503-retry-offline': {
    ...fixture(`__unavailable/short.mp4?token=${RETRY_TOKEN}`),
    minLoadRetryCount: 1,
    disableDisconnectError: true,
  },
  'broken-manifest': fixture('broken/index.m3u8'),
  'error-mid-playback': fixture('missing-segment/index.m3u8'), // 2 segments, then a 404
  'video-tracks': fixture('hls-quality/index.m3u8'), // HLS, 3 video renditions (360p/180p/90p)
  'hls-max-resolution': limitSource('limited', LIMIT_RESOLUTION),
  'hls-peak-bitrate': limitSource('limited', {
    preferredPeakBitRate: LIMIT_BITRATE,
  }),
  // 0 is no limit, as in v6 and for AVPlayer.
  'hls-limit-replace': limitSource('open', {
    preferredPeakBitRate: 0,
    preferredMaximumResolution: { width: 0, height: 0 },
  }),
  'hls-pin-replace': fixture('hls-quality/index.m3u8'),
  'hls-buffer-small': bufferSource('small', true),
  'hls-buffer-replace': bufferSource('default', false),
  'audio-tracks': fixture('hls-audio/index.m3u8'), // HLS, English (default) + Spanish audio
  'audio-tracks-replace': fixture('hls-audio/index.m3u8'),
  'subtitles': fixture('hls-subs/index.m3u8'), // the hls clip + WebVTT cues at 0.5, 3 and 5.5 s, 1 s each
  'mp4-fullscreen-landscape': fixture('short.mp4'),
  'mp4-two-views': fixture('short.mp4'),
  'mp4-view-remount': fixture('short.mp4'),
  'mp4-settings-replace': fixture('short.mp4'),
  'mp4-headers': {
    ...fixture('short.mp4'),
    headers: { [HEADER_NAME]: HEADER_TOKEN },
  },
  'hls-headers': {
    ...fixture('hls/index.m3u8'),
    headers: { [HEADER_NAME]: HEADER_TOKEN },
  },
  'mp4-bg-play': fixture('short.mp4'),
  'mp4-bg-pause': fixture('short.mp4'),
  'mp4-seek-events': fixture('short.mp4'),
  'mp4-non-finite': fixture('short.mp4'),
  'mp4-seek-edges': fixture('short.mp4'),
  'mp4-seek-crop': { ...fixture('short.mp4'), cropStart: 2000, cropEnd: 5000 },
  'mp4-seek-before-load': fixture('short.mp4'),
  // Held, so the seek lands while the player cannot know the duration yet. A local file
  // reports its duration before onLoad on iOS, and the seek is then clamped already.
  'mp4-seek-before-load-held': heldFixture('short.mp4', 2000),
  'mp4-seek-newer-before-ready': heldFixture('short.mp4', 2000),
  'mp4-external-subs': {
    ...fixture('short.mp4'),
    externalSubtitles: [subtitle('en', 'English'), subtitle('es', 'Spanish')],
  },
  'mp4-subs-404': {
    ...fixture('short.mp4'),
    externalSubtitles: [
      subtitle('en', 'English'),
      { ...subtitle('es', 'Spanish'), uri: `${FIXTURE_BASE}/subs-missing.vtt` },
    ],
  },
  // Port 9 (discard) has no server on the host, so the connection is refused at once. The
  // uri is not on the fixture server, so it stays on port 9 when a run moves the port.
  'mp4-subs-closed-port': {
    ...fixture('short.mp4'),
    externalSubtitles: [
      subtitle('en', 'English'),
      {
        ...subtitle('es', 'Spanish'),
        uri: `${FIXTURE_BASE.replace(/:\d+$/, ':9')}/subs-es.vtt`,
      },
    ],
  },
  'mp4-subs-main-404': {
    ...fixture('does-not-exist.mp4'),
    externalSubtitles: [subtitle('en', 'English'), subtitle('es', 'Spanish')],
  },
  // hls/index.m3u8 is a media playlist: there is no master playlist to add the track to.
  'hls-external-subs': {
    ...fixture('hls/index.m3u8'),
    externalSubtitles: [subtitle('es', 'Spanish')],
  },
  // The fixture server holds every response for this URL back by 4 s (`?delay`, serve.mjs),
  // so the first load is still in flight when the scenario replaces the source.
  'mp4-replace-while-loading': fixture('short.mp4?delay=4000'),
  'error-then-recover': fixture('does-not-exist.mp4'),
  'mp4-seek-by': fixture('short.mp4'),
  'mp4-resize-modes': fixture('short.mp4'),
  'mp4-loop-toggle': fixture('short.mp4'),
  'mp4-audio-focus': fixture('short.mp4'),
  'mp4-release-reuse': fixture('short.mp4'),
  'mp4-swap-players': fixture('short.mp4'),
  'mp4-view-reattach': fixture('short.mp4'),
  'hls-subtitles': fixture('hls-subtitles/index.m3u8'), // HLS + English WebVTT, DEFAULT=YES
  'hls-subtitles-late-view': fixture('hls-subtitles/index.m3u8'),
  'hls-subtitles-bg': fixture('hls-subtitles/index.m3u8'),
  'hls-subtitles-controls': fixture('hls-subtitles/index.m3u8'),
  'hls-subtitles-example': fixture('hls-subtitles/index.m3u8'),
  'hls-subtitles-de': fixture('hls-subtitles-de/index.m3u8'), // German WebVTT, DEFAULT=YES
  'hls-subtitles-forced': fixture('hls-subtitles-forced/index.m3u8'), // + a FORCED=YES rendition
  'hls-external-subtitles-only': {
    ...fixture('hls/index.m3u8'),
    externalSubtitles: [
      {
        uri: `${FIXTURE_BASE}/hls-subtitles/sub_en.vtt`,
        label: 'External',
        language: 'en',
        type: 'vtt',
      },
    ],
  },
  'hls-subtitles-text': fixture('hls-subtitles/index.m3u8'),
  'hls-subs-offset': withExternalSubtitles('hls/index.m3u8'),
  'hls-zero-subs-offset': withExternalSubtitles('hls-zero/index.m3u8'),
  'hls-subs-huge-time': withExternalSubtitles(
    'hls/index.m3u8',
    'huge-time.vtt'
  ),
};

// The next episode of a series: the same audio tracks (and so the same positional ids)
// under another URL. audio-tracks-replace switches to it with replaceSourceAsync() (#5291).
export const AUDIO_REPLACEMENT_SOURCE: VideoConfig = fixture(
  'hls-audio/index.m3u8?episode=2'
);

// mp4-cache-manage plays this second cached file after its own, so the limit step has an older
// and a newer file on disk.
// Set on the object fixture() returns, not on a copy: setFixturePort moves only the objects
// fixture() handed out (and SCENARIO_SOURCES), so a copy would stay on the default port.
export const CACHE_NEWER_SOURCE: VideoConfig = Object.assign(
  fixture(`short.mp4?token=cache-manage-newer-${CACHE_TOKEN}`),
  { shouldCache: true }
);

// hls-limit-replace: the same stream with a limit, then without one again.
export const LIMITED_SOURCE = limitSource('limited', LIMIT_RESOLUTION);
export const LIFTED_SOURCE = limitSource('lifted');

// hls-pin-replace: the renditions of hls-quality without the best one.
export const LOW_QUALITY_SOURCE = fixture('hls-quality/low.m3u8');
// hls-buffer-replace: the same stream with a buffer of 2 s, then with the default again.
export const SMALL_BUFFER_SOURCE = bufferSource('smallAfter', true);
export const DEFAULT_BUFFER_SOURCE = bufferSource('defaultAfter', false);

// mp4-cache-manage loads this (not cached) to free its cached file before managing it.
export const CACHE_FREE_SOURCE: VideoConfig = fixture('short.mp4?cache-free=1');

// mp4-media-session: held back far longer than the flow waits for the stop to end the load.
export const HELD_REPLACEMENT_SOURCE: VideoConfig = heldFixture(
  'short.mp4',
  60000
);

/**
 * The port from the scenario link (`?fixturePort=`). App.tsx calls this before the scenario
 * screen mounts. It points `FIXTURE_BASE`, every source made by `fixture()` and every entry
 * of `SCENARIO_SOURCES` (an entry may be a copy with extra options) at that server, in
 * place, so code that reads them directly follows the port as well.
 */
export function setFixturePort(port: number) {
  const base = fixtureBase(port);
  if (base === FIXTURE_BASE) return;

  rebaseFixtureSources(
    [...fixtureSources, ...Object.values(SCENARIO_SOURCES), ...subtitleFiles],
    FIXTURE_BASE,
    base
  );
  rebaseFixtureSources(
    Object.values(SCENARIO_SOURCES).flatMap(
      (source) => source.externalSubtitles ?? []
    ),
    FIXTURE_BASE,
    base
  );
  FIXTURE_BASE = base;
}

/** The source of a scenario, on the fixture server this run uses. */
export function scenarioSource(name: ScenarioName): VideoConfig {
  return SCENARIO_SOURCES[name];
}
