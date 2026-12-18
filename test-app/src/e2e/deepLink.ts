// Kept free of react-native imports so bun can unit-test it (deepLink.test.ts).
export const SCENARIO_NAMES = [
  'mp4',
  'mp4-preload', // same clip, started with preload() instead of initialize()+play()
  'mp4-release-mid-playback', // same clip; replaceSourceAsync(null) once progress > 2 s
  'mp4-progress-1s', // same clip; progressUpdateInterval = 1000 before the load, after values iOS used to crash on
  'mp4-external-screen', // same clip; iOS: usesExternalPlaybackWhileExternalScreenIsActive = true before the load (#5299)
  'mp4-props-before-init', // same clip; loop, volume, rate (Android), playInBackground, showNotificationControls set before initialize()
  'mp4-options-before-init', // same clip; mixAudioMode, playWhenInactive (+ iOS: ignoreSilentSwitchMode, allowsExternalPlayback) set before initialize()
  'mp4-rotated', // the same clip, shown turned by 90 degrees and then by 180 (getAssetInformationAsync)
  'mp4-required', // the same clip as a require()d asset in a VideoConfig, from the app itself
  'mp4-background-loading', // same clip, held by the server; play() at once, then the flow leaves the app
  'mp4-buffer-config', // same clip, bufferConfig with minBufferMs only; more partial configs on other players
  'mp4-info-while-loading', // held clip that loads on creation; getAssetInformationAsync() meanwhile
  'mp4-loader', // same clip; VideoView with renderLoader (covers the video until it is shown)
  'mp4-poster', // same clip, held until the poster of VideoView is drawn; then the same for another source
  'mp4-start-position', // same clip, with startPosition: 5000 on the source
  'mp4-crop', // same clip, cropStart: 2000 and cropEnd: 5000 (plays 3 s of it)
  'mp4-cache', // same clip with shouldCache; btn-cache-replay replays it with the server cut off
  'mp4-cache-manage', // same clip with shouldCache; then the cache functions (size, remove, clear, limit) from JS
  'mp4-fullscreen-rotate', // same clip; enterFullscreen() on landscape, exitFullscreen() on portrait
  // Native controls (#5272, Android only), checked once the clip has ended:
  'mp4-media-session', // showNotificationControls: media keys reach the player (Android)
  'mp4-controls', // every control shown (the ids the other two flows rely on)
  'mp4-controls-styles', // same clip; native controls with the seek bar, position and duration hidden
  'mp4-controls-no-play-pause', // same clip; native controls without the play/pause button
  'mp4-surface-type', // same clip; a texture view before initialize(), switched to a surface view while it plays (Android)
  'mp4-surface-type-fullscreen', // same clip; surfaceType changes while fullscreen is open, then a new source loads there (Android)
  'mp4-controls-visible', // same clip, looping; native controls shown and hidden by pause and play, then the view unmounts
  'mp4-fullscreen-cycle', // same clip; enter, exit, enter and exit fullscreen from JS, 3 s apart, then enter+exit at once
  'hls',
  'hls-no-resolution', // the same HLS VOD behind a protected master playlist without RESOLUTION
  'hls-type', // the same HLS VOD behind a redirect without an extension, with type: 'm3u8' and an external track
  'error-404',
  'error-404-loader', // the same missing source, with VideoView's renderLoader
  'error-404-loader-retry', // the same, then replaceSourceAsync() with the mp4 after onError
  'error-404-loader-late', // the same, with the VideoView mounted only after onError
  'error-503-retry', // a source that answers 503, with minLoadRetryCount: 1 and a request counter
  'error-503-retry-offline', // the same with disableDisconnectError: a 503 is not a lost connection
  'broken-manifest',
  'error-mid-playback',
  'video-tracks',
  'timed-metadata', // the hls clip with a timed ID3 track: tags at 1, 3 and 5 s (onTimedMetadata)
  // The same renditions with a limit in bufferConfig; the fixture server counts who was asked for:
  'hls-max-resolution', // preferredMaximumResolution 320x180
  'hls-peak-bitrate', // preferredPeakBitRate between the two lowest renditions
  'hls-limit-replace', // limits of 0 (none), then replaceSourceAsync() with one, then without it again
  'audio-tracks',
  'audio-tracks-replace', // same stream; once loaded, replaceSourceAsync() onto it under another URL (#5291)
  'mp4-fullscreen-landscape', // same clip; fullscreen locked to landscape from JS after onLoad (#5286)
  'mp4-seek-events', // same clip, paused; seekTo and seekBy from JS, inside and outside the clip
  'mp4-non-finite', // same clip; NaN for rate, volume, seekTo and seekBy while it plays
  'mp4-seek-edges', // same clip, paused; Infinity, seekBy far past both ends, the currentTime setter
  'mp4-rate-zero', // short.mp4; rate 0 from JS while it plays, then play()
  'mp4-seek-crop', // cropStart 2000 and cropEnd 5000; seeks inside and past the cropped part
  'mp4-seek-before-load', // seekTo(100) before onLoad
  'mp4-seek-before-load-held', // the same while the server holds the file: no duration yet
  'mp4-seek-newer-before-ready', // held file; seekTo(100) before the item, seekTo(2) once it exists
  'mp4-external-subs', // short.mp4 with two external WebVTT tracks (en, es)
  'hls-external-subs', // a master playlist whose variants have a query, with one external track (es)
  'mp4-subs-404', // mp4-external-subs, but the es file is a 404: plays with the en track only
  'mp4-subs-closed-port', // mp4-external-subs, but the es file is on a closed port (9)
  'mp4-subs-no-ranges', // mp4-external-subs, but the es file's server ignores Range requests
  'mp4-subs-main-404', // a 404 video with both external tracks: fails before the item exists
  // short.mp4 held back by the fixture server; replaceSourceAsync(hls) while it still loads
  'mp4-replace-while-loading',
  // short.mp4, then replaceSourceAsync(mp4-subs-main-404) while it plays, then the clip again
  'mp4-replace-fails',
  'error-then-recover', // a 404 source; replaceSourceAsync(mp4) from JS once onError arrived
  'mp4-seek-by', // short.mp4; seekBy(+3), seekBy(-2), seekBy(-100) from JS during playback
  'mp4-resize-modes', // short.mp4; the VideoView resizeMode prop changes four times while it plays
  'mp4-loop-toggle', // short.mp4; loop set to true during the first pass and to false after the wrap
  'mp4-audio-focus', // short.mp4 that repeats, so it still plays when the emulator's phone rings
  'mp4-release-reuse', // short.mp4; release() mid-playback, then a new VideoPlayer on the same view
  'mp4-two-views', // same clip in two VideoViews sharing one player; the second unmounts at 2 s
  'mp4-view-remount', // same clip; its only VideoView unmounts at 2 s and mounts again 1.5 s later
  'mp4-settings-replace', // same clip; rate, muted, volume, loop set, then replaceSourceAsync(hls)
  'mp4-headers', // same clip with a request header; the fixture server counts who sent it
  'hls-headers', // the HLS VOD with the same header, for the playlist and every segment
  'hls-cmcd', // the HLS VOD with cmcd: true, then in headers with custom keys, then without
  'mp4-bg-play', // same clip, looping, playInBackground: true; the flow sends the app home and back
  'mp4-bg-pause', // the same with playInBackground: false
  // mp4-bg-play/-pause with pictureInPicture and no autoEnterPictureInPicture on a view that fills
  // the window, which iOS takes for fullscreen: leaving the app must not start PiP
  'mp4-bg-pip-play',
  'mp4-bg-pip-pause',
  'mp4-bg-app-pause', // the same, and the app pauses the player itself when it is left (W318)
  // HLS with an English WebVTT rendition marked DEFAULT=YES in the manifest:
  'hls-subtitles', // play() at the first readyToPlay, selectedTrack read 3 s later (#5302)
  // The same check in the setups that differ from hls-subtitles in the example app (#5302 review):
  'hls-subtitles-late-view', // VideoView mounted only 5 s after play()
  'hls-subtitles-bg', // playInBackground and showNotificationControls on before the load
  'hls-subtitles-controls', // native controls shown
  'hls-subtitles-example', // all of the above, plus picture in picture props, as in example
  'hls-subtitles-de', // the subtitle rendition in German, not the device language
  'hls-subtitles-forced', // English DEFAULT=YES next to an English FORCED=YES rendition
  'hls-external-subtitles-only', // the hls clip with one external WebVTT track only: must start off
  'hls-external-subtitles-select', // the same, play() before the load, selected at onLoad: must stay selected
  'hls-external-subtitles-off', // the same, and selectTextTrack(null) SUBTITLE_OFF_MS after it is applied: must stay off
  'hls-subtitles-text', // English selected explicitly, play() 1 s later; subtitle text events (#5303)
  // External WebVTT subtitles on HLS (cues every 2 s, each naming its own interval). The hls
  // fixture's segments start at 1.4 s (ffmpeg's default), hls-zero's at 0: the cues must follow
  // the playback position in both (W124).
  'hls-subs-offset',
  'hls-zero-subs-offset',
  'hls-subs-huge-time', // hls-subs-offset with a cue whose time does not fit an integer
  'subtitles', // HLS with a subtitle track of 3 cues with gaps; turned off during the second cue
  // View lifecycle (no ads): unmount the VideoView while fullscreen / in PiP, and leave PiP
  // normally (the #4852 inline-restore path).
  'mp4-unmount-fullscreen',
  'mp4-unmount-pip',
  'mp4-pip-restore',
  // Ads that can never load: content must still start (fail-open). Need no network, so
  // they run with or without the IMA build flag.
  'ads-timeout', // ad tag on an unroutable address: the ad request times out
  'ads-refused', // ad tag on a closed local port: the ad request fails at once
  // Real ads (Google's public sample tag), so they need the network and the IMA build
  // flag. Local only: e2e/ads-network/, never e2e/flows/.
  'ads-preroll',
  'ads-preroll-muted', // the player is muted before the ad: the ad must play muted too
  'ads-preroll-fullscreen',
  'ads-preroll-fullscreen-unmount', // fullscreen during the ad, then the VideoView unmounts
  'ads-preroll-pip',
  'ads-preroll-unmount',
  // Ad playback itself (real ads): the ad's clock and state getters, pause and resume,
  // skipping, a post-roll, and the source replaced or released while an ad is on screen.
  'ads-preroll-pause',
  'ads-preroll-skip',
  'ads-postroll',
  'ads-preroll-replace',
  'ads-preroll-release',
  // Players that change views (SharedViewsScreen.tsx):
  'mp4-swap-players', // short.mp4 in two players sharing one source; two VideoViews swap them
  'mp4-view-reattach', // short.mp4; the view leaves the window and comes back, then a second view comes and goes
  'mp4-player-while-clipped', // short.mp4; the view gets another player while it is off the window, then comes back
] as const;

export type ScenarioName = (typeof SCENARIO_NAMES)[number];

/** Scenarios whose clip repeats, set before the load, for flows that need playback to go on. */
export const LOOPING_SCENARIOS: readonly ScenarioName[] = ['mp4-audio-focus'];

const isScenarioName = (value: string): value is ScenarioName =>
  SCENARIO_NAMES.some((name) => name === value);

/**
 * rnvtest://scenario/<name>[/] -> <name>, ignoring a query string or fragment. Anything
 * else (another scheme, host or path, or an unknown scenario) yields null, so the app
 * stays on its default screen. A regex rather than `new URL()`: React Native's URL does
 * not implement `host` or `pathname`.
 */
export function parseScenario(url: string | null): ScenarioName | null {
  const name = url?.match(/^rnvtest:\/\/scenario\/([^/?#]+)\/?(?:[?#]|$)/)?.[1];
  return name !== undefined && isScenarioName(name) ? name : null;
}

/** Where the fixture server listens unless the scenario link says otherwise. */
export const DEFAULT_FIXTURE_PORT = 8090;

/**
 * rnvtest://scenario/<name>?fixturePort=<port> -> <port>. The flows add it from Maestro's
 * `FIXTURE_PORT` (e2e/shared/open-scenario.yaml), so two runs on one machine can each use
 * their own fixture server. A link without it, or with something that is not a port,
 * yields the default.
 */
export function parseFixturePort(url: string | null): number {
  const raw = url?.match(
    /^rnvtest:\/\/scenario\/[^?#]*\?(?:[^#]*&)?fixturePort=(\d{1,5})(?:[&#]|$)/
  )?.[1];
  const port = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : DEFAULT_FIXTURE_PORT;
}

/** Points a fixture uri at another fixture server; any other uri is returned as is. */
export function rebaseFixtureUri(
  uri: string,
  fromBase: string,
  toBase: string
): string {
  return uri.startsWith(`${fromBase}/`)
    ? `${toBase}${uri.slice(fromBase.length)}`
    : uri;
}

/**
 * Points every source in the list at another fixture server, in place, together with its
 * external subtitles (their files are on the same server). A source or subtitle listed
 * twice is moved once, and a `uri` that is not a string (a bundled asset) is left alone.
 */
export function rebaseFixtureSources(
  sources: { uri: unknown; externalSubtitles?: { uri: unknown }[] }[],
  fromBase: string,
  toBase: string
): void {
  const all = new Set<{ uri: unknown }>();
  for (const source of sources) {
    all.add(source);
    source.externalSubtitles?.forEach((subtitle) => all.add(subtitle));
  }
  for (const entry of all) {
    if (typeof entry.uri === 'string') {
      entry.uri = rebaseFixtureUri(entry.uri, fromBase, toBase);
    }
  }
}
