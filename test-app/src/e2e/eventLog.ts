/**
 * Minimal event log store for E2E.
 * Design goal: expose player state as TEXT with stable testIDs so Maestro can assert on it.
 * Three surfaces:
 *  - markers: monotonic booleans ("this event type has happened at least once",
 *    or a derived condition like progress > 2s). Constant testIDs -> trivial assertions.
 *  - presses: how many times each control was pressed, rendered as one marker per press
 *    (`pressed-<testID>-<n>`) so a flow can prove its tap arrived.
 *  - entries: human-readable chronological log (debugging, screenshots in CI artifacts).
 *
 * All marker derivation happens in `handle()`, a pure function of the event sequence, so
 * it is unit-tested without React Native (eventLog.test.ts). ScenarioScreen only maps the
 * player's listener payloads onto `PlayerEvent`s.
 */
import type { VideoAdState, VideoPlayerStatus } from 'react-native-video';

// Every marker, in the order EventLogPanel renders them.
export const MARKER_IDS = [
  'evt-onLoad',
  'evt-onLoad-repeated', // a second onLoad for the same source (#5268): one load reports once
  'evt-onProgress',
  'evt-progress-gt-2s',
  // PROGRESS_SPARSE_GAPS consecutive onProgress events at least PROGRESS_SPARSE_MIN_GAP_SECONDS
  // of playback apart: only a progressUpdateInterval near 1 s produces it (#5281). The
  // defaults (250 ms on Android, 500 ms on iOS) never do.
  'evt-progress-sparse',
  'evt-onEnded',
  'evt-onReadyToDisplay',
  // mp4-surface-type: the first frame of a source loaded after surfaceType changed
  'evt-surface-switched-frame',
  // mp4-surface-type-fullscreen: that frame came while fullscreen was still open...
  'evt-surface-fullscreen-frame',
  // ...or did not come before fullscreen was closed (the shown PlayerView lost the player)
  'evt-surface-fullscreen-no-frame',
  'evt-onReadyToDisplay-repeated', // a second onReadyToDisplay for the same source (#5282)
  'evt-onError', // onError itself, never the error status
  'evt-onError-repeated', // a second onError in one scenario: one failure must report once
  'evt-status-error', // onStatusChange('error')
  // error-503-retry(-offline) (#5275): after onError the fixture server reports exactly
  // RETRIED_ONCE_REQUESTS requests, the first one and minLoadRetryCount: 1 retry.
  'evt-retried-once',
  'evt-onPlaybackStateChanged',
  'evt-onBuffer', // onBuffer(true) seen at least once
  // onBuffer(true) twice in a row without onBuffer(false) between (#5269): iOS reported the
  // same state up to seven times at start. A repeated false is not counted: Android reports
  // the ready state and then the end of the clip with false.
  'evt-onBuffer-true-repeated',
  // onBuffer(false) twice in a row. Not asserted by a flow yet: Android still reports the
  // ready state and the end of the clip with false. The marker is here so the same flow can
  // assert it once Android reports changes only.
  'evt-onBuffer-false-repeated',
  // onPlaybackStateChange with the same isPlaying and isBuffering as the one before it: the
  // event is meant for changes only. iOS re-sent it on every state recomputation, also every
  // few seconds of steady playback (smoke-playback-state-once.yaml).
  'evt-playback-state-repeated',
  // VideoView's renderLoader (#5264): the loader mounted, and later unmounted because the
  // video was ready to display (smoke-loader.yaml).
  'evt-loader-shown',
  'evt-loader-hidden',
  'evt-loader-before-load', // the loader was up before onLoad and before any progress
  'evt-loader-held', // it stayed up for at least LOADER_HELD_MIN_MS of the held load
  // error-404-loader-retry (#5321): the loader went away after onError, mounted again for
  // the next load, and went away again once that load showed its video.
  'evt-loader-back',
  'evt-loader-back-hidden',
  // error-404-loader-late (#5321): the VideoView mounted after the load had failed.
  'evt-late-view-mounted',
  // What onLoad says of the shape of the video: every fixture but the rotated ones is wider than
  // tall and not turned.
  'evt-orientation-landscape',
  'evt-orientation-unknown', // ...with a size that is known
  // VideoView's poster (mp4-poster). The load is held until the picture is drawn, so a poster
  // that never shows stops the scenario there.
  'evt-poster-drawn', // the image was loaded while nothing had been shown yet
  'evt-poster-hidden', // it went away after onReadyToDisplay
  'evt-poster-dropped-early', // it went away before onReadyToDisplay
  'evt-poster-back', // the same for the source set with replaceSourceAsync()
  'evt-poster-back-hidden',
  'evt-playing', // isPlaying seen true at least once
  'evt-paused', // isPlaying seen false after having been true (real pause, not initial state)
  'evt-resumed', // isPlaying seen true again after evt-paused
  'evt-onSeek',
  'evt-seek-fwd-landed', // first onProgress after an onSeek reports currentTime > 4s
  'evt-seek-back-landed', // first onProgress after an onSeek reports currentTime < 2s
  'evt-started-at-position', // the scenario's FIRST onProgress reports currentTime > 4s
  // mp4-crop (smoke-crop.yaml): onLoad reports the length of the cropped part, and
  // progress never goes past the length onLoad reported.
  'evt-duration-crop',
  'evt-progress-past-duration',
  'evt-muted',
  'evt-unmuted', // muted:false after evt-muted (real unmute, not the initial default)
  'evt-volume-low', // onVolumeChange volume <= 0.35 while not muted
  // onVolumeChange with the volume and muted of the one before it, or of a new player (1,
  // not muted) before the first: the event is meant for changes only. iOS sent it for writes
  // of the same value and when the item was set, Android twice for one mute.
  'evt-volume-change-repeated',
  // onControlsVisibleChange (mp4-controls-visible, Android): the native controls were shown,
  'evt-controls-shown',
  'evt-controls-hidden', // ...hidden while the player played,
  'evt-controls-shown-again', // ...shown after that,
  'evt-controls-hidden-unmounted', // ...and reported as hidden once their view was gone.
  // The same value twice in a row, or hidden before they were ever shown.
  'evt-controls-visible-repeated',
  'evt-rate-2x',
  'evt-rate-0-5x',
  'evt-video-tracks-listed', // onVideoTrackChange lists all three renditions
  'evt-video-track-pinned', // ...then reports the lowest rendition as the pinned selection
  'evt-video-track-auto', // ...then reports no pinned selection again (automatic)
  // bufferConfig limits (hls-max-resolution, hls-peak-bitrate, hls-limit-replace), from the
  // segments the fixture server was asked for and from activeTrackId:
  'evt-limit-held', // the load with a limit asked for renditions within it, and no other
  'evt-limit-exceeded', // ...it asked for one above it
  'evt-limit-active-over', // ...onVideoTrackChange reported one above it as active
  'evt-limit-open-top', // the load before it, without a limit, asked for the best rendition
  'evt-limit-lifted', // the load after it, without a limit, did
  'evt-limit-not-lifted', // ...it did not
  'evt-audio-alt-selected', // onAudioTrackChange reports the Spanish track selected (2 tracks listed)
  'evt-audio-default-restored', // ...then the English (default) track selected again
  // player.selectedAudioTrackId read after onAudioTrackChange: the id the event reports selected
  'evt-audio-getter-matched',
  'evt-audio-getter-mismatch',
  'evt-audio-tracks-after-replace', // onAudioTrackChange lists both tracks after replaceSourceAsync() was requested (#5291)
  'evt-external-screen-default', // usesExternalPlaybackWhileExternalScreenIsActive reads false before it is set (#5299)
  'evt-external-screen-on', // ...then reads back true once set
  'evt-external-screen-kept', // ...and still true once a replacement source has loaded
  'evt-audio-focus-lost', // onAudioFocusChange(false): a ringing call took the audio focus (smoke-audio-focus)
  'evt-audio-focus-regained', // ...then onAudioFocusChange(true) once the call has ended
  // onTextTrackDataChanged (subtitles scenario): text when a cue appears, [] when it goes away.
  'evt-text-shown', // a subtitle with text
  'evt-text-cleared', // [] after it, when the cue ended
  'evt-text-cleared-after-off', // [] after the scenario turned the text track off during a cue
  'evt-text-cleared-unpaired', // a [] that did not follow text (the first event, or a second [])
  // onTimedMetadata (timed-metadata): the ID3 tags of the stream, each once, in order, with its
  // text and near its time...
  'evt-metadata-first-pass', // ...while the clip plays the first time
  'evt-metadata-loop', // ...and when it loops
  'evt-metadata-seek', // after a seek to 4 s only the tag at 5 s
  'evt-metadata-none-after-replace', // none from a source without metadata that replaced it
  'evt-metadata-wrong', // ...or anything else, in the log
  // An unassisted loop restart: see LOOP_VERIFIED_END_COUNT and the wrap-around rule in
  // handle('onProgress') — AVPlayer reports each loop as onEnd, ExoPlayer wraps silently,
  // so both are covered (see smoke-loop.yaml).
  'evt-loop-verified',
  // Player properties set before initialize() (mp4-props-before-init):
  'evt-props-kept-after-init',
  'evt-props-lost-after-init',
  // Audio and external playback options set before initialize() (mp4-options-before-init):
  'evt-options-kept-after-init',
  'evt-options-lost-after-init',
  'evt-restarted-after-end', // progress back near the start after the end (loop did its job)
  // Player lifecycle (smoke-mp4-happy-path, smoke-preload, smoke-replace-source,
  // smoke-release-source; cases ported from #4743):
  'evt-initial-idle', // player.status read as 'idle' right after creation
  // onLoadStart's sourceType: 'network' for the fixture server, 'local' for a require()d clip
  'evt-source-network',
  'evt-source-local',
  'evt-ready-after-loading', // the FIRST readyToPlay came after a loading status
  // getAssetInformationAsync() gave the clip's size and duration, and a file size where it was read
  'evt-asset-information-ok',
  'evt-asset-information-no-size', // ...or its duration and no size (hls-no-resolution)
  // mp4-rotated: onLoad and getAssetInformationAsync() gave the size and the orientation of a clip
  // that is shown turned.
  'evt-rotated-90-load',
  'evt-rotated-90-info',
  'evt-rotated-180-load',
  'evt-rotated-180-info',
  'evt-duration-fixture', // onLoad duration within FIXTURE_DURATION_SECONDS +- tolerance
  'evt-replace-resolved', // replaceSourceAsync() resolved
  'evt-replace-rejected', // replaceSourceAsync() rejected
  'evt-replacement-load-started', // onLoadStart after replaceSourceAsync(source) was requested
  'evt-replacement-start-before-load', // ...and it came before the replacement's first onLoad
  'evt-replacement-load-start-repeated', // a second onLoadStart for the one replacement
  'evt-replacement-loaded', // onLoad after replaceSourceAsync(source) was requested
  'evt-reloaded-from-start', // first onProgress after that onLoad is < RELOAD_START_SECONDS
  'evt-ended-after-replace', // onEnd after replaceSourceAsync(source) was requested
  'evt-idle-after-release', // player.status read as 'idle' once replaceSourceAsync(null) resolved
  // player.status read STATUS_SETTLE_MS after onEnd / onError (#5285): Android went to idle
  // a few milliseconds after both, iOS keeps readyToPlay and error.
  'evt-ready-after-end', // status after the end of the clip is readyToPlay
  'evt-error-status-held', // status after a failed load is error
  // From that same moment until a replacement is requested: nothing plays, nothing buffers.
  'evt-played-after-error', // isPlaying, or an onProgress
  'evt-buffering-after-error', // the last onBuffer was true
  // VideoView ref calls made from JS (smoke-fullscreen-rotate): onFullscreenChange(true/false).
  'evt-fullscreen-entered',
  'evt-fullscreen-exited',
  'evt-fullscreen-reentered', // onFullscreenChange(true) again, after an exit was reported
  'evt-fullscreen-exited-again', // ...and onFullscreenChange(false) after that second entry
  // willEnterFullscreen and willExitFullscreen: before each of the four changes of
  // mp4-fullscreen-cycle came the one that belongs to it...
  'evt-fullscreen-will-events',
  'evt-fullscreen-will-missing', // ...a change came without it
  'evt-fullscreen-will-repeated', // ...or it came twice before one change
  'evt-fullscreen-call-failed', // enterFullscreen()/exitFullscreen() threw (#5152)
  // mp4-fullscreen-cycle: logged FULLSCREEN_CYCLE_STEP_MS after enterFullscreen() and
  // exitFullscreen() were called back to back; visible only if fullscreen did not stay open.
  'evt-fullscreen-quick-pair-settled',
  // fullscreenOrientation="landscape" with fullscreenAutorotate={false} (#5286), from the
  // window size while fullscreen is shown and after it closed:
  'evt-fullscreen-landscape', // the window was landscape while in fullscreen
  'evt-fullscreen-turned-portrait', // ...and later portrait while still in fullscreen (lock lost)
  'evt-portrait-after-exit', // portrait again once fullscreen closed (the app's own setting back)
  // mp4-cache-manage (smoke-cache-manage.yaml), the cache functions called from JS, each once
  // no player holds the cached file any more:
  'evt-cache-filled', // getVideoCacheSizeAsync() > 0 after the clip played with shouldCache
  'evt-cache-removed', // removeFromVideoCacheAsync(source) resolved true and the size is 0
  'evt-cache-cleared', // the size is 0 after clearVideoCacheAsync()
  'evt-cache-within-limit', // the size is at most the limit after setVideoCacheSizeAsync(limit)
  'evt-cache-newest-kept', // ...and the trim removed the older file and kept the newer one
  'evt-cache-call-failed', // one of the cache functions threw or rejected
  // Seeks from JS (mp4-seek-events), each judged on its onSeek value and the position after it:
  'evt-seek-events-ok', // every step's onSeek reported the expected time
  'evt-seek-event-mismatch',
  'evt-seek-positions-ok', // every step's position landed where expected
  'evt-seek-position-mismatch',
  // NaN for rate, volume, seekTo and seekBy during playback (mp4-non-finite): ignored means
  // the clip played on from where it was, at the same rate and volume.
  'evt-non-finite-ignored',
  'evt-non-finite-applied',
  // rate 0 while the clip plays, then play() (mp4-rate-zero)
  'evt-rate-zero-paused', // the position stood after rate 0
  'evt-rate-zero-resumed', // ...and moved on after play(), at the rate from before
  'evt-rate-zero-failed',
  // External subtitles (smoke-external-subtitles.yaml). The list is read once after onLoad.
  'evt-text-tracks-listed', // getAvailableTextTracks() has as many tracks as the scenario expects
  'evt-text-track-languages-ok', // ...and their languages are exactly the expected ones
  // Every expected language is in the list, whatever else is. For HLS, where a player may
  // list tracks of its own next to the external one (smoke-external-subtitles-hls.yaml).
  'evt-text-track-languages-present',
  // What is selected before any request. Informational: the platforms differ here (Android
  // starts with none; iOS selects the first side-loaded track of a non-HLS source).
  'evt-text-track-default-none',
  'evt-text-track-default-selected',
  'evt-track-change-selected', // onTrackChange with a track, after a select request
  // ...whose id is the requested one, is in the list, and is what player.selectedTrack reports
  'evt-selected-id-matches-list',
  'evt-track-cleared', // onTrackChange(null) after a clear request that followed a selection
  'evt-track-change-repeated', // a second onTrackChange for one request: must report once
  // onProgress.bufferDuration is the time buffered AHEAD of currentTime (#5246), so it is
  // never negative and never reaches past the end of the clip (smoke-buffer-ahead.yaml).
  'evt-buffer-ahead-positive', // some onProgress reported bufferDuration > 0
  'evt-buffer-ahead-negative', // some onProgress reported bufferDuration < 0
  // currentTime + bufferDuration went past duration + BUFFER_AHEAD_TOLERANCE_SECONDS: the
  // value was a position in the clip, not an amount ahead of the playhead
  'evt-buffer-ahead-beyond-duration',
  // A load superseded by replaceSourceAsync() (smoke-replace-while-loading.yaml): its
  // promise rejects, it is not a failure (no onError), and it must not resolve.
  'evt-superseded-load-rejected',
  'evt-superseded-load-resolved',
  // Recovery from a failed source by replaceSourceAsync() (smoke-error-then-recover.yaml).
  'evt-loading-after-error', // onStatusChange('loading') after the failure was reported
  // The error status again once the replacement had loaded: the old failure must not
  // leak into the new source (a second onError is evt-onError-repeated).
  'evt-error-after-recovery',
  // seekBy() (smoke-seek-by.yaml): where each relative seek landed, judged like the seek
  // markers above from the progress that follows its onSeek, against the position the
  // scenario asked for (SEEK_BY_TOLERANCE_SECONDS).
  'evt-seek-by-forward-landed',
  'evt-seek-by-back-landed',
  'evt-seek-by-clamped-to-start', // a seekBy() past the start lands at 0, not on an error
  'evt-seek-by-missed', // a relative seek landed somewhere else
  // resizeMode changed while playing (smoke-resize-mode-runtime.yaml): a view prop, so the
  // player must neither reload nor stall. How the picture looks is the visual suite's job.
  'evt-resize-modes-cycled', // cover, stretch, none and contain were each applied
  'evt-progress-after-resize', // playback moved on after the last of them
  'evt-reload-after-resize', // onLoad or the loading status after the first change
  // `loop` switched during playback (smoke-loop-toggle.yaml; smoke-loop.yaml enables it on
  // an ended player and never switches it off).
  'evt-loop-wrapped', // loop on: progress fell back by more than LOOP_TOGGLE_DROP_SECONDS
  'evt-ended-after-loop-off', // loop off again: the next end is an onEnd
  'evt-wrapped-after-loop-off', // ...and playback must not start over after that
  'evt-loop-off-settled', // the scenario waited LOOP_OFF_SETTLE_MS after that onEnd
  // release() and what comes after it (smoke-release-reuse.yaml; smoke-release-source.yaml
  // covers replaceSourceAsync(null) and that the released player stops).
  'evt-second-player-loaded', // a new VideoPlayer on the same screen reported onLoad
  'evt-second-player-progress', // ...and played past PROGRESS_MARKER_SECONDS
  'evt-second-player-error', // ...or reported onError
  // play() on the released player, called after the library's grace period: it must throw
  // RELEASED_PLAYER_ERROR_CODE, not be accepted and not fail with something else.
  'evt-released-call-rejected',
  'evt-released-call-accepted',
  // A VideoView taken off the screen while its player plays (mp4-two-views, mp4-view-remount,
  // and the unmount-in-fullscreen / -in-PiP / ad scenarios):
  'evt-view-unmounted',
  'evt-played-on-after-unmount', // progress went PLAYED_ON_SECONDS past the position at unmount, no pause between
  'evt-paused-after-unmount', // isPlaying went false after a view was unmounted, before playback went on
  'evt-view-remounted',
  'evt-continued-after-remount', // first progress after the remount is not before the position at unmount
  'evt-onLoad-after-remount', // an onLoad after the remount: the source was loaded again
  // Player settings read after replaceSourceAsync() (mp4-settings-replace):
  'evt-settings-kept-after-replace',
  'evt-settings-lost-after-replace',
  // CMCD of the segments the fixture server was asked for (hls-cmcd):
  'evt-cmcd-query', // cmcd: true: every segment had it in the query, with a session id
  'evt-cmcd-header', // mode 'header': every segment had it in headers, with the custom keys
  'evt-cmcd-none', // without cmcd: no segment had it
  'evt-cmcd-wrong', // a source for which it is not so
  // Request headers seen by the fixture server for the scenario's source (mp4/hls-headers):
  'evt-headers-sent', // every watched request carried the header (and, for HLS, segments were watched)
  'evt-headers-missing',
  // The app went to the background and came back (mp4-bg-play, mp4-bg-pause):
  'evt-bg-kept-playing', // not held, and playback advanced at least half the time away
  'evt-bg-paused', // stopped while the app was away, and back at the position it had (BG_HELD_*)
  'evt-bg-resumed', // playing again after the app came back
  'evt-pip-started', // onPictureInPictureChange(true): picture in picture started
  // mp4-bg-app-pause: the app paused the player when it was left; read BG_APP_PAUSE_CHECK_MS after
  // the return (W318):
  'evt-bg-app-pause-held', // still paused, where it was
  'evt-bg-app-pause-resumed', // playing again: the library resumed a player the app had paused
  // Text tracks (hls-subtitles fixture, an English WebVTT rendition marked DEFAULT=YES):
  'evt-text-track-en', // onTrackChange reported the English subtitle selected
  'evt-default-text-track-kept', // selectedTrack still English TEXT_TRACK_CHECK_MS after play() (#5302)
  'evt-default-text-track-dropped', // ...or no longer the default's language then
  'evt-text-track-report-matches', // ...and the last onTrackChange said the same
  'evt-text-track-lost', // onTrackChange none after hls-external-subtitles-select chose the track
  'evt-text-track-on-before-off', // hls-external-subtitles-off: selected when it was taken back
  'evt-text-track-report-mismatch', // ...or the last onTrackChange said something else (W121)
  'evt-text-track-data', // onTextTrackDataChanged with text (#5303)
  'evt-text-track-data-first-cue', // ...the first cue's text, FIRST_CUE_TEXT
  // Picture in Picture (VideoView's onPictureInPictureChange) and view lifecycle.
  'evt-pip-entered',
  'evt-pip-exited',
  'evt-pip-call-failed', // enterPictureInPicture()/exitPictureInPicture() threw
  'evt-pip-entered-during-ad', // PiP started inside an ad break: PiP must stay off during ads
  'evt-pip-unsupported-device', // a PiP scenario on an iOS device that is not an iPad (the simulators of iPhones cannot enter PiP)
  // Ads (ads-* scenarios). The ad state machine itself is native; these only record what
  // reached JS.
  'evt-ads-resolved', // onAdsResolved: the ad decision is known (ad or no ad)
  'evt-ad-break-started',
  'evt-ad-started', // an ad creative actually started (onAdStart)
  'evt-ad-break-ended',
  'evt-ad-error',
  'evt-ad-state-failed', // onAdStateChange('failed'): the gate opened fail-open
  'evt-ad-state-content', // onAdStateChange('content'): the gate opened normally
  // Content time moved past CONTENT_DURING_AD_SECONDS inside an ad break: the gate let
  // content play under the ad. Must never be visible.
  'evt-content-advanced-during-ad',
  'evt-content-progress-after-ad', // content progress > 2 s after the ad break ended
  // Ad playback itself (real ads, e2e/ads-network):
  'evt-ad-state-playing', // onAdStateChange('playing')
  'evt-ad-progress', // onAdProgress arrived
  'evt-ad-progress-advanced', // the ad's own clock moved by AD_PROGRESS_ADVANCED_SECONDS
  'evt-ad-complete', // onAdComplete: the ad played to its end
  'evt-ad-skippable', // onAdStart said the ad can be skipped
  'evt-ad-skipped', // onAdSkipped: skipAd() ended the ad
  'evt-is-playing-ad-true', // player.isPlayingAd read true while an ad was on screen
  'evt-is-playing-ad-false-after', // ...and false shortly after the break ended
  'evt-ad-paused-held', // pause() during an ad: the ad's clock stood still
  'evt-ad-pause-leaked', // ...or kept running while paused (must never be visible)
  'evt-ad-resumed-advanced', // play() after that: the ad's clock moved again
  'evt-ad-break-after-end', // an ad break started after the content ended (post-roll)
  'evt-replaced-during-ad', // replaceSourceAsync(source) while an ad was on screen
  'evt-released-during-ad', // replaceSourceAsync(null) while an ad was on screen
  // External subtitles (hls-subs-offset, hls-zero-subs-offset; W124). Each cue of the fixture
  // names its interval ("cue 2-4"); onTextTrackDataChanged is compared with the position then.
  'evt-subtitle-shown', // a cue of the subtitle file came through onTextTrackDataChanged
  'evt-subtitle-in-sync', // a cue came while the position was inside its interval
  'evt-subtitle-early', // a cue came more than SUBTITLE_TOLERANCE_SECONDS before its interval
  'evt-subtitle-late', // ...or more than that after its interval had ended
  // The check the flows assert: paused near SUBTITLE_PROBE_SECONDS, the cue left on screen is the
  // one whose interval holds that position. Unlike the markers above it does not depend on how
  // late the event reaches JS, which on a loaded machine can be a second.
  'evt-subtitle-probe-in-sync',
  'evt-subtitle-probe-wrong', // paused there, another cue was shown (1.4 s early: "cue 6-8")
  // The selected track was turned off (onTrackChange none) though the scenario never did that.
  // Not asserted by the flows: the scenario chooses the track again, this keeps it visible.
  'evt-subs-selection-lost',
  // mp4-background-loading: onLoad came while the app was in the background, and it stayed there...
  'evt-load-in-background',
  // ...and the position moved there (no playInBackground).
  'evt-progress-in-background',
  // mp4-buffer-config: every partial bufferConfig made a player, a contradictory one threw.
  'evt-buffer-configs-ok',
  // Players that change views (smoke-swap-players.yaml, smoke-view-reattach.yaml). The scenario
  // moves the views and then loads the source again: a player that has a view draws the first
  // frame of it (onReadyToDisplay), one that was left without a view never does.
  'evt-views-moved', // the views have been moved and the sources are being loaded again
  'evt-frame-after-move-first', // the first player drew a frame after that
  'evt-frame-after-move-second', // ...and the second one (mp4-swap-players only)
] as const;

export type MarkerId = (typeof MARKER_IDS)[number];

export type LogEntry = { readonly id: number; readonly text: string };

export type PlayerEvent =
  | { type: 'onLoadStart'; sourceType?: 'local' | 'network' }
  | { type: 'onLoad'; duration: number }
  | {
      type: 'assetInformation';
      width: number;
      height: number;
      duration: number;
      // mp4-required only: an HLS source has no file size.
      fileSize?: number | bigint;
    }
  // unturned: the platform gives the size before the turn (Android).
  | {
      type: 'rotatedSize';
      rotation: 90 | 180;
      from: 'load' | 'info';
      width: number;
      height: number;
      orientation: string;
      unturned: boolean;
    }
  // bufferDuration is optional so tests of the other markers need not pass it.
  | { type: 'onProgress'; currentTime: number; bufferDuration?: number }
  | { type: 'onEnd' }
  | { type: 'onReadyToDisplay' }
  | { type: 'onError'; code: string }
  // How many requests the fixture server saw for the scenario's source (error-503-retry*).
  | { type: 'requestCount'; count: number }
  | { type: 'onStatusChange'; status: VideoPlayerStatus }
  // `at` (a millisecond clock reading) when the scenario follows the stops, see `stops`.
  | {
      type: 'onPlaybackStateChange';
      isPlaying: boolean;
      isBuffering: boolean;
      at?: number;
    }
  | { type: 'onBuffer'; buffering: boolean }
  | { type: 'onSeek'; seekTime: number }
  | { type: 'onVolumeChange'; muted: boolean; volume: number }
  | { type: 'onPlaybackRateChange'; rate: number }
  | { type: 'onControlsVisibleChange'; visible: boolean }
  // usesExternalPlaybackWhileExternalScreenIsActive read back from the player (#5299).
  // value is String(read value): 'false' before it is set, 'undefined' without the property.
  | { type: 'externalScreen'; phase: 'default' | 'read'; value: string }
  | { type: 'onAudioFocusChange'; hasAudioFocus: boolean }
  // VideoView's onFullscreenChange (a view event, not a player event).
  | { type: 'onFullscreenChange'; fullscreen: boolean }
  | { type: 'fullscreenWillChange'; fullscreen: boolean }
  | { type: 'surfaceSwitched' }
  | { type: 'surfaceFullscreenFrame'; inFullscreen: boolean }
  // The renderLoader element mounted (shown) or unmounted (hidden) inside VideoView. `at`
  // is a millisecond clock reading, so the time it stayed up is part of the event sequence
  // and handle() stays a pure function of it.
  | { type: 'loader'; shown: boolean; at: number }
  | { type: 'loadedShape'; width: number; height: number; orientation: string }
  // The poster image: drawn (its onLoad), or unmounted.
  | { type: 'poster'; step: 'drawn' | 'gone' }
  | { type: 'lateViewMounted' }
  // The window's shape, reported whenever its size or the fullscreen state changes.
  | { type: 'windowOrientation'; landscape: boolean; fullscreen: boolean }
  // A VideoView ref call that threw. Caught in the scenario, so the screen stays up and
  // the flow can assert on it instead of on a red screen.
  // mp4-fullscreen-cycle: some time after an enter and an exit called back to back.
  | { type: 'fullscreenQuickPairSettled' }
  | {
      type: 'fullscreenCallFailed';
      call: 'enterFullscreen' | 'exitFullscreen';
      message: string;
    }
  // A VideoView of the scenario was unmounted or mounted again; currentTime read then.
  | { type: 'view'; phase: 'unmounted' | 'remounted'; currentTime: number }
  // Player settings read by mp4-settings-replace once the replacement has loaded.
  | {
      type: 'settingsRead';
      rate: number;
      muted: boolean;
      volume: number;
      loop: boolean;
    }
  // What the fixture server saw for the scenario's watched requests (`/__header-stats`).
  | {
      type: 'headerStats';
      total: number;
      withHeader: number;
      segments: number;
      segmentsWithHeader: number;
      expectSegments: boolean;
    }
  // What the fixture server saw of a source's CMCD (`/__cmcd`).
  | {
      type: 'cmcd';
      phase: 'query' | 'header' | 'none';
      segments: number;
      query: number;
      header: number;
      said: Partial<
        Record<'query' | 'object' | 'request' | 'session' | 'status', string>
      >;
    }
  | { type: 'pictureInPicture'; active: boolean }
  // AppState left active (inactive or background) or came back to active; `at` is a
  // millisecond clock reading. Built by readAppState().
  | {
      type: 'appState';
      state: 'inactive' | 'background' | 'active';
      at: number;
      currentTime: number;
      isPlaying: boolean;
    }
  // One seek of mp4-seek-events: the onSeek value seen for it (null if none) and the
  // position read after it, against the expected time.
  | {
      type: 'seekCheck';
      label: string;
      eventTime: number | null;
      position: number;
      expected: number;
    }
  | { type: 'seekChecksDone' }
  // mp4-non-finite: the player read before the NaN writes and 1 s after them.
  | {
      type: 'nonFiniteCheck';
      before: number;
      after: number;
      rate: number;
      volume: number;
    }
  // mp4-bg-app-pause: the player read BG_APP_PAUSE_CHECK_MS after the app came back.
  | { type: 'appPauseCheck'; isPlaying: boolean; moved: number }
  // mp4-rate-zero: the position after rate 0, a step later, and a step after play().
  | {
      type: 'rateZeroCheck';
      paused: number;
      held: number;
      resumed: number;
      rate: number;
    }
  // player.status read synchronously in the setup callback, before any load starts.
  | { type: 'initialStatus'; status: VideoPlayerStatus }
  // Options read by mp4-options-before-init after initialize(); null where the scenario
  // does not set it on this platform.
  | {
      type: 'optionsRead';
      mixAudioMode: string;
      playWhenInactive: boolean;
      ignoreSilentSwitchMode: string | null;
      allowsExternalPlayback: boolean | null;
    }
  // player.selectedAudioTrackId read shortly after an onAudioTrackChange (audio-tracks), with
  // the id that event reported selected.
  | {
      type: 'audioTrackGetter';
      eventSelectedId: string | undefined;
      getterId: string | undefined;
    }
  // Player properties read by mp4-props-before-init after initialize().
  | {
      type: 'propsRead';
      loop: boolean;
      volume: number;
      rate: number | null; // null where the scenario does not set it (iOS)
      playInBackground: boolean;
      showNotificationControls: boolean;
    }
  // player.status read after replaceSourceAsync(null) resolved and native teardown ran.
  // Read, not listened for: both native players detach every emitter listener during
  // release, so no onStatusChange can report the idle status (see ScenarioScreen).
  | { type: 'statusAfterRelease'; status: VideoPlayerStatus }
  // player.status read STATUS_SETTLE_MS after onEnd or onError, once the native side has
  // settled (a status change that follows the event within a few ms is caught too).
  | { type: 'statusSettled'; after: 'end' | 'error'; status: VideoPlayerStatus }
  // The three moments of a replaceSourceAsync() issued by a control.
  | {
      type: 'replaceSource';
      phase: 'requested' | 'resolved' | 'rejected';
      // 'cache': the mp4-cache source again, with the fixture server cut off.
      source:
        | 'hls'
        | 'mp4'
        | 'null'
        | 'audio-tracks'
        | 'cache'
        | 'held'
        | 'poster';
    }
  // mp4-cache-manage: what the cache functions reported. `size` is getVideoCacheSizeAsync()
  // right after the step; `bytes` is the limit for 'limited'.
  | { type: 'cache'; step: 'filled' | 'cleared'; size: number }
  | { type: 'cache'; step: 'removed'; removed: boolean; size: number }
  | {
      type: 'cache';
      step: 'limited';
      sizeBefore: number;
      bytes: number;
      size: number;
      // removeFromVideoCacheAsync(older file) after the trim: true if the trim left it.
      olderLeft: boolean;
    }
  | { type: 'cacheFailed'; message: string }
  // An event of the second player the release scenario creates.
  | { type: 'secondPlayer'; event: 'onLoad' | 'onError' }
  | { type: 'secondPlayer'; event: 'onProgress'; currentTime: number }
  // play() called on the released player: the code of what it threw, null if nothing.
  | { type: 'releasedCall'; code: string | null }
  // The scenario set player.loop.
  | { type: 'loopSet'; enabled: boolean }
  // The scenario's timer after the onEnd that followed loop = false.
  | { type: 'loopOffSettled' }
  // The scenario set VideoView's resizeMode prop; `at` is the position it last saw.
  | {
      type: 'resizeMode';
      mode: 'contain' | 'cover' | 'stretch' | 'none';
      at: number;
    }
  // The scenario is about to call seekBy(by); `from` is the position it last saw.
  | {
      type: 'timedMetadata';
      position: number;
      metadata: readonly { identifier: string; value: string }[];
    }
  // The scenario begins the next part; the events of the part before it are checked.
  | { type: 'timedMetadataPart'; part: MetadataPart | null }
  | { type: 'seekByRequest'; from: number; by: number }
  // How the promise of a load settled after a newer load replaced it.
  | { type: 'supersededLoad'; outcome: 'rejected' | 'resolved' }
  | {
      type: 'onVideoTrackChange';
      tracks: readonly { id: string; height?: number }[];
      selectedTrackId?: string;
      activeTrackId?: string;
    }
  // A load with a limit (null: without one): the highest rendition it may play.
  | { type: 'limitPhase'; maxHeight: number | null }
  // Segments of v0, v1 and v2 the fixture server was asked for by one of the loads.
  | {
      type: 'limitRequests';
      phase: 'open' | 'limited' | 'lifted';
      maxHeight: number;
      segments: readonly [v0: number, v1: number, v2: number];
    }
  | {
      type: 'onAudioTrackChange';
      tracks: readonly { language?: string; selected: boolean }[];
    }
  // getAvailableTextTracks() read once after onLoad, with what the scenario expects.
  | {
      type: 'textTracks';
      tracks: readonly { id: string; language?: string; selected: boolean }[];
      expectedLanguages: readonly string[];
    }
  // A control asked for a text track (id from the list; null when the list had no match)...
  | { type: 'textTrackSelect'; id: string | null }
  // ...or for none: selectTextTrack(null).
  | { type: 'textTrackClear' }
  // onTrackChange: the reported track's id and language (null when none is selected), with
  // player.selectedTrack?.id read inside the listener.
  | {
      type: 'onTrackChange';
      id: string | null;
      language: string | null;
      selectedId: string | null;
    }
  // hls-subtitles: player.selectedTrack read TEXT_TRACK_CHECK_MS after play() (the drop
  // #5302 fixes came without an onTrackChange, so it is read, not listened for).
  // `expected`: the language the scenario's manifest marks DEFAULT=YES (SUBTITLE_LANGUAGE
  // when absent); `label`: the selected track's label, logged to tell renditions apart.
  | {
      type: 'textTrackAfterPlay';
      language: string | null;
      expected?: string;
      label?: string | null;
    }
  // onTextTrackDataChanged, with player.currentTime read when it arrived.
  | {
      type: 'subtitleText';
      texts: readonly string[];
      currentTime: number;
    }
  // Paused near SUBTITLE_PROBE_SECONDS: the cue left on screen once the text stopped changing.
  // Going through the cues up to the new position, AVFoundation delivers each of them.
  | {
      type: 'subtitleProbe';
      texts: readonly string[];
      currentTime: number;
    }
  | { type: 'onTextTrackDataChanged'; texts: readonly string[] }
  // The scenario called selectTextTrack(null) while a subtitle was shown.
  | { type: 'textTrackOff' }
  // VideoView's onPictureInPictureChange (a view event, not a player event).
  | { type: 'onPictureInPictureChange'; active: boolean }
  | {
      type: 'pipCallFailed';
      call: 'enterPictureInPicture' | 'exitPictureInPicture';
      message: string;
    }
  | { type: 'viewUnmounted' }
  | { type: 'pipUnsupportedDevice' }
  | { type: 'onAdsResolved' }
  | { type: 'onAdBreakStart' }
  | { type: 'onAdStart'; skippable?: boolean }
  | { type: 'onAdProgress'; currentTime: number }
  | { type: 'onAdComplete' }
  | { type: 'onAdSkipped' }
  // player.isPlayingAd read by the scenario: `during` while an ad is on screen, else after
  // the break ended.
  | { type: 'adPlaybackRead'; isPlayingAd: boolean; during: boolean }
  // Did the ad's clock advance since the last check, while paused / after resuming.
  | { type: 'adPauseCheck'; advanced: boolean }
  | { type: 'adResumeCheck'; advanced: boolean }
  | { type: 'onAdBreakEnd' }
  | { type: 'onAdError'; message: string }
  | { type: 'onAdStateChange'; state: VideoAdState }
  // hls-subs-offset, hls-zero-subs-offset: onTrackChange reported none after selectTextTrack.
  | { type: 'subtitleSelectionLost' }
  // hls-external-subtitles-select, -off: the chosen track went off though the scenario did not ask.
  | { type: 'textTrackLost' }
  // hls-external-subtitles-off: the selected track right before selectTextTrack(null).
  | { type: 'textTrackBeforeOff'; label: string | null }
  | { type: 'loadInBackground' }
  | { type: 'progressInBackground'; currentTime: number }
  | { type: 'bufferConfigs'; failures: readonly string[] }
  | { type: 'viewsMoved' }
  | { type: 'frameAfterMove'; player: 'first' | 'second' };

// The hls-subtitles fixture's rendition and its first cue (e2e/fixtures/generate.sh).
export const SUBTITLE_LANGUAGE = 'en';
export const FIRST_CUE_TEXT = 'Subtitle cue one';
// How long after play() hls-subtitles reads selectedTrack: AVFoundation dropped the
// default within about 0.5 s of playback starting (W121).
export const TEXT_TRACK_CHECK_MS = 3000;
// Renditions in the hls-quality fixture (e2e/fixtures/generate.sh).
export const VIDEO_TRACK_COUNT = 3;
// mp4-fullscreen-cycle enters, exits, enters and exits fullscreen.
export const FULLSCREEN_CYCLE_CHANGES = 4;
// The tags of the hls-id3 fixture (e2e/fixtures/id3.mjs). iOS prefixes the frame with "id3/".
export const METADATA_TAGS: readonly { at: number; frames: string }[] = [
  { at: 1, frames: 'TXXX=tag-1' },
  { at: 3, frames: 'TIT2=title-3 TXXX=tag-3' },
  { at: 5, frames: 'TXXX=tag-5' },
];
// The fixture's last tag (7 s), there only so tag-5 is not the last sample: it is logged, not
// checked.
export const METADATA_END_FRAMES = 'TXXX=end';
export type MetadataPart =
  | 'first-pass'
  | 'loop'
  | 'seek'
  | 'none-after-replace';
export const METADATA_SEEK_TO_SECONDS = 4;
const METADATA_PART_TAGS: Record<MetadataPart, typeof METADATA_TAGS> = {
  'first-pass': METADATA_TAGS,
  'loop': METADATA_TAGS,
  'seek': METADATA_TAGS.filter(({ at }) => at > METADATA_SEEK_TO_SECONDS),
  'none-after-replace': [],
};
// How far the position read in the listener may be from the tag's time. Tags are 2 s apart.
export const METADATA_EARLY_SECONDS = 0.5;
export const METADATA_LATE_SECONDS = 1.4;
export const VIDEO_TRACK_HEIGHTS = [360, 180, 90] as const; // v0, v1, v2
// Between the two lowest renditions (432399 and 218080 bits per second).
export const LIMIT_BITRATE = 300_000;
export const PROGRESS_MARKER_SECONDS = 2;
export const PROGRESS_SPARSE_MIN_GAP_SECONDS = 0.8;
export const PROGRESS_SPARSE_MAX_GAP_SECONDS = 2;
export const PROGRESS_SPARSE_GAPS = 3;
export const RETRIED_ONCE_REQUESTS = 2;
export const SEEK_FORWARD_LANDED_SECONDS = 4;
export const SEEK_BACK_LANDED_SECONDS = 2;
// The mp4-start-position source starts at 5 s; natural playback starts near 0.
export const START_POSITION_LANDED_SECONDS = 4;
// mp4-crop plays 2 s to 5 s of the 8 s clip.
export const CROP_DURATION_SECONDS = 3;
export const CROP_DURATION_TOLERANCE_SECONDS = 0.5;
// Progress may run a little past the reported duration before onEnd; more is a bug.
export const PAST_DURATION_TOLERANCE_SECONDS = 0.5;
export const VOLUME_LOW_THRESHOLD = 0.35;
export const LOOP_VERIFIED_END_COUNT = 3;
// A loop wrap-around: progress was near the end of the 8 s clip and is now near its
// start, with loop enabled and no seek pending. A manual seek to 1 s (btn-seek-1) never
// lands below LOOP_WRAP_TO_SECONDS, so it cannot be mistaken for a wrap.
export const LOOP_WRAP_FROM_SECONDS = 6;
export const LOOP_WRAP_TO_SECONDS = 0.75;
// mp4-props-before-init: set before initialize(), expected after it. Values that a 32-bit
// float holds exactly, so they can be compared as they are.
export const PROPS_BEFORE_INIT = { volume: 0.5, rate: 1.5 } as const;
// mp4-options-before-init: set before initialize(), expected after it. Not the defaults
// ('auto', false, 'auto', true), so a value that is not kept reads differently.
export const OPTIONS_BEFORE_INIT = {
  mixAudioMode: 'mixWithOthers',
  playWhenInactive: true,
  ignoreSilentSwitchMode: 'ignore', // iOS only
  allowsExternalPlayback: false, // iOS only
} as const;
// mp4-props-before-init: progress at most this far into the clip after an onEnd.
export const RESTART_AFTER_END_SECONDS = 2;
// Both fixture clips (short.mp4, hls/index.m3u8) are 8 s; HLS reports the sum of its
// segment durations, which may differ from the mp4 by a fraction of a second.
export const FIXTURE_DURATION_SECONDS = 8;
export const FIXTURE_DURATION_TOLERANCE_SECONDS = 1;
// A replacement source must start near 0; its own rule, independent of the seek rules.
export const RELOAD_START_SECONDS = 2;
// How long after onEnd / onError player.status is read (statusSettled).
export const STATUS_SETTLE_MS = 750;
// mp4-loader's clip is held by the fixture server for LOADER_SOURCE_HOLD_MS (fixtures.ts).
// A loader that covered the load stayed up for most of that time; one taken off right
// after it mounted did not.
export const LOADER_SOURCE_HOLD_MS = 4000;
export const LOADER_HELD_MIN_MS = 2500;
// How far from its interval a cue may arrive and still count as in sync: the position is read
// in JS when the event arrives, after the player has drawn the cue.
export const SUBTITLE_TOLERANCE_SECONDS = 0.5;
// Where the subtitle scenarios pause. Inside "cue 4-6", and 1.4 s further on is "cue 6-8".
export const SUBTITLE_PROBE_SECONDS = 5;
// How close to SUBTITLE_PROBE_SECONDS the position must be for a cue to count as the paused one.
const SUBTITLE_PROBE_WINDOW_SECONDS = 1;

/** The interval a fixture cue names ("cue 2-4" -> [2, 4]), or null for any other text. */
export function cueInterval(text: string): [number, number] | null {
  const match = text.match(/cue (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)/);
  return match ? [Number(match[1]), Number(match[2])] : null;
}
// How far currentTime + bufferDuration may exceed the duration before it counts as a
// position instead of an amount ahead. The two values of one onProgress are sampled a
// moment apart, the buffered range ends on a segment or sample boundary rather than at
// the reported duration, and HLS reports the sum of its segment durations; all of that
// stays well under a second on the 8 s fixtures. A buffer END position reported as
// bufferDuration (iOS before #5246) is off by currentTime itself, so it trips the rule
// as soon as playback is more than this far in.
export const BUFFER_AHEAD_TOLERANCE_SECONDS = 1;
// How far from `from + by` a seekBy() may land. `from` is the last onProgress the scenario
// saw, so it is up to one progress interval old (250 ms on Android, 500 ms on iOS) when the
// seek runs, and the landing is read from the next onProgress, up to one more interval
// later; a second sample is allowed (below), which adds another. That is 1.5 s at most on
// iOS, and every step of the scenario moves by 2 s or more, so a seek that did nothing can
// never pass.
export const SEEK_BY_TOLERANCE_SECONDS = 1.5;
// A progress tick already queued when the seek started can still carry the old position,
// so the landing is judged on up to this many onProgress events after the onSeek.
export const SEEK_BY_LANDING_SAMPLES = 2;
// What a method of a released player throws once the library has dropped the native
// object (VideoPlayer.ts, the `player` getter).
export const RELEASED_PLAYER_ERROR_CODE = 'player/released';
// A loop pass seen from progress alone: the position fell back by more than this. The
// clip is 8 s and the loop scenario never seeks, so only a restart can do that. Unlike
// LOOP_WRAP_TO_SECONDS it does not depend on how soon after the restart the first
// onProgress comes (up to 500 ms on iOS).
export const LOOP_TOGGLE_DROP_SECONDS = 4;
// How long the loop scenario waits after the final onEnd before it reports "settled": long
// enough for a restart to show up as progress (two iOS progress intervals and a margin).
export const LOOP_OFF_SETTLE_MS = 2000;
// Every value of the ResizeMode type; evt-resize-modes-cycled needs each applied once.
export const RESIZE_MODES = ['contain', 'cover', 'stretch', 'none'] as const;
// The ad's own clock must move this far for evt-ad-progress-advanced (a 10 s sample ad).
export const AD_PROGRESS_ADVANCED_SECONDS = 2;
// Content time inside an ad break above this means content played under the ad. Not 0:
// both platforms may report the content's start position (0 or a few ms) during a break.
// 2.5 s: Android closes a break up to 1 s after the content resumed when the ads SDK reports
// its end late (slow device), and a real leak runs for the whole 7-10 s ad.
export const CONTENT_DURING_AD_SECONDS = 2.5;
// Set when the player reports an error status without a code (see handle).
export const STATUS_ERROR_CODE = 'status/error';
// mp4-two-views: how far playback must go past the unmount for the marker.
export const PLAYED_ON_SECONDS = 1;
// mp4-view-remount: how far before the unmount position the first progress may land.
export const REMOUNT_TOLERANCE_SECONDS = 0.25;
// mp4-settings-replace: set before the replacement, expected after it.
export const SETTINGS_FOR_REPLACE = {
  rate: 0.5,
  muted: true,
  volume: 0.3,
  loop: true,
} as const;
// mp4-bg-*: the player held if it was stopped for at least this part of the time away...
export const BG_HELD_MIN_SHARE = 0.75;
// ...and came back at the position it had: at most this much ahead, not counting what it
// played between its resume and the moment JS heard that the app is active. On the CI emulators
// that is up to 1.7 s; what is left after taking it off was at most 0.55 s (JS heard of the resume
// only after it heard that the app is active). Not seen here: a player that says it is stopped
// and plays on while the app is away for about the 8 s of the looping clip...
export const BG_HELD_MAX_SECONDS = 0.75;
// mp4-bg-app-pause: how long after the return the player is read.
export const BG_APP_PAUSE_CHECK_MS = 2000;
// mp4-bg-app-pause: how far the player may have moved by then. The app paused it itself, so
// there is no late JS to allow for as in BG_HELD_MAX_SECONDS.
export const BG_APP_PAUSE_MAX_SECONDS = 0.5;
// ...or back by at most one keyframe interval of the fixture (2 s). iOS 26 rebuilds its
// pipeline while the app is suspended and puts a paused player on the keyframe before it.
export const BG_HELD_MAX_BACK_SECONDS = 2;
// ...and while it plays on, a step back by more than this is a loop pass, not a correction.
export const BG_LOOP_STEP_BACK_SECONDS = FIXTURE_DURATION_SECONDS / 2;
// mp4-seek-events: how far an onSeek value or a position may be from the expected time.
export const SEEK_CHECK_TOLERANCE_SECONDS = 0.3;
// mp4-rate-zero: the rate before rate 0 (not 1, which AVPlayer would start at anyway), the
// time between two readings, how far a paused player may move, and how far play() must.
export const RATE_ZERO_BEFORE = 1.25;
export const RATE_ZERO_STEP_MS = 1500;
export const RATE_ZERO_HELD_SECONDS = 0.1;
export const RATE_ZERO_MOVED_SECONDS = 0.5;

const MAX_ENTRIES = 50;

type State = {
  // useSyncExternalStore compares snapshots by reference, so markers and entries are
  // replaced on every change and never mutated in place.
  markers: ReadonlySet<MarkerId>;
  entries: readonly LogEntry[];
  // Presses per control testID. EventLogPanel renders `pressed-<testID>-<n>` for every
  // n up to the count, so a flow can wait for a specific press (e2e/shared/press.yaml)
  // on a marker that never scrolls out of view, unlike the log below.
  presses: ReadonlyMap<string, number>;
  errorCode: string;
  // Derived-marker bookkeeping.
  errorCount: number;
  endCount: number;
  loopEnabled: boolean;
  seekPending: boolean;
  lastProgress: number | null;
  loadCount: number;
  // When the loader element mounted, or null while it is not up.
  loaderShownAt: number | null;
  // Duration from the latest onLoad; the buffer-ahead rule needs it.
  duration: number | null;
  // A loader went away after an onError: the next one to mount is back for a new load.
  loaderGoneAfterError: boolean;
  // The loader that is up is such a loader.
  loaderBack: boolean;
  // Status order: only the first readyToPlay is judged against an earlier loading.
  loadingSeen: boolean;
  readySeen: boolean;
  // replaceSourceAsync(source) was requested: only an onLoad/onEnd after it counts as the
  // replacement loading/ending (before #5268, Android re-emitted onLoad on every re-buffer,
  // seek and replay).
  replaceRequested: boolean;
  // The language of the last onTrackChange (null: none; undefined: no event yet).
  lastTrackLanguage: string | null | undefined;
  // onLoadStart events since that request.
  replacementLoadStarts: number;
  // The next onProgress tells where the replacement source started (see onLoad).
  reloadPending: boolean;
  // The value of the last onBuffer, null before the first one.
  lastBuffering: boolean | null;
  // The last onPlaybackStateChange, as "isPlaying/isBuffering"; null before the first.
  lastPlaybackState: string | null;
  // willEnterFullscreen or willExitFullscreen still waiting for its change, and how many
  // changes had theirs.
  fullscreenWill: boolean | null;
  fullscreenWillMatched: number;
  // mp4-surface-type: surfaceType changed and the next source loads.
  surfaceSwitched: boolean;
  // timed-metadata: the part that runs and its onTimedMetadata events.
  metadataPart: MetadataPart | null;
  metadataEvents: { position: number; frames: string }[];
  // player.status was read after onError (statusSettled) and no replacement was requested yet.
  errorSettled: boolean;
  // The last onVolumeChange, as "volume/muted"; at first what a new player has.
  lastVolumeState: string;
  // onReadyToDisplay events since the current source started loading; a replacement source
  // (replaceSourceAsync) starts its own count.
  readyToDisplayOfSource: number;
  // mp4-props-before-init: set by propsRead, so a restart after the end counts as loop's.
  restartWatch: boolean;
  // Consecutive onProgress gaps of at least PROGRESS_SPARSE_MIN_GAP_SECONDS.
  sparseGaps: number;
  // onLoad events since the current source started loading. replaceSourceAsync(source)
  // starts a new source, so its onLoad is not a repeat.
  loadsOfSource: number;
  // The duration the last onLoad reported, NaN before it.
  loadedDuration: number;
  // mp4-two-views / mp4-view-remount: position when a view was unmounted (null before),
  // whether a pause came after it, and whether the next progress after a remount is due.
  unmountedAt: number | null;
  // The last onControlsVisibleChange; hidden before the first one.
  controlsVisible: boolean;
  pausedSinceUnmount: boolean;
  remountPending: boolean;
  // mp4-bg-*: the moment and position when the app went to the background.
  // `last` and `played` follow its position while it is away.
  background: {
    at: number;
    currentTime: number;
    endCount: number;
    last: number;
    played: number;
  } | null;
  // mp4-bg-*: the stretches in which the player was stopped; `to` is null while one lasts.
  stops: readonly { from: number; to: number | null }[];
  // mp4-bg-*: the app came back to active at least once.
  returned: boolean;
  // mp4-seek-events: steps seen and how many matched.
  seekChecks: number;
  seekEventsOk: number;
  seekPositionsOk: number;
  // Text tracks: ids from the reported list, and the request a control made last. Only an
  // onTrackChange after a request is judged; one before it is the platform's default.
  listedTextTrackIds: ReadonlySet<string>;
  textTrackRequest: 'none' | 'select' | 'clear';
  requestedTextTrackId: string | null;
  trackChangesSinceRequest: number;
  // seekBy(): the request waiting for its onSeek, then the landing waiting for progress.
  seekByRequested: SeekByTarget | null;
  seekByLanding: (SeekByTarget & { samplesLeft: number }) | null;
  // hls-*-limit: the highest rendition the current load may play, null without a limit.
  limitHeight: number | null;
  // resizeMode changes: which modes were applied, and the position at the latest one.
  resizeModesApplied: ReadonlySet<string>;
  lastResizeAt: number | null;
  // loop switched by the loop-toggle scenario; 'unset' everywhere else.
  loopToggle: 'unset' | 'on' | 'off';
  // Whether the last onTextTrackDataChanged had text, null before the first one.
  textShown: boolean | null;
  // selectTextTrack(null) was called: the next [] is the one turning it off caused.
  textOffRequested: boolean;
  // Between onAdBreakStart and onAdBreakEnd.
  inAdBreak: boolean;
  adBreakEnded: boolean;
  // The first onAdProgress time of the current ad, null before it.
  firstAdProgress: number | null;
};

type SeekByTarget = {
  expected: number;
  marker:
    | 'evt-seek-by-forward-landed'
    | 'evt-seek-by-back-landed'
    | 'evt-seek-by-clamped-to-start';
};

const initialState = (): State => ({
  markers: new Set(),
  entries: [],
  presses: new Map(),
  errorCode: '',
  errorCount: 0,
  endCount: 0,
  loopEnabled: false,
  seekPending: false,
  lastProgress: null,
  loadCount: 0,
  loaderShownAt: null,
  duration: null,
  loaderGoneAfterError: false,
  loaderBack: false,
  loadingSeen: false,
  readySeen: false,
  replaceRequested: false,
  lastTrackLanguage: undefined,
  replacementLoadStarts: 0,
  reloadPending: false,
  lastBuffering: null,
  lastPlaybackState: null,
  fullscreenWill: null,
  fullscreenWillMatched: 0,
  surfaceSwitched: false,
  metadataPart: null,
  metadataEvents: [],
  errorSettled: false,
  lastVolumeState: '1/false',
  readyToDisplayOfSource: 0,
  restartWatch: false,
  sparseGaps: 0,
  loadsOfSource: 0,
  loadedDuration: NaN,
  unmountedAt: null,
  controlsVisible: false,
  pausedSinceUnmount: false,
  remountPending: false,
  background: null,
  stops: [],
  returned: false,
  seekChecks: 0,
  seekEventsOk: 0,
  seekPositionsOk: 0,
  listedTextTrackIds: new Set(),
  textTrackRequest: 'none',
  requestedTextTrackId: null,
  trackChangesSinceRequest: 0,
  seekByRequested: null,
  seekByLanding: null,
  limitHeight: null,
  resizeModesApplied: new Set(),
  lastResizeAt: null,
  loopToggle: 'unset',
  textShown: null,
  textOffRequested: false,
  inAdBreak: false,
  adBreakEnded: false,
  firstAdProgress: null,
});

let state = initialState();
// Bumped by every reset(), i.e. once per scenario. A player keeps emitting for a moment
// after its screen is gone (its release is asynchronous); bound to an old session, its
// events are dropped instead of landing in the next scenario's log (see forSession).
let session = 0;
// Never reset, so a key stays unique even across scenarios and after old entries drop off.
let nextEntryId = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

// mp4-bg-*: adds what played since the last position seen while the app is away. A step back
// by more than half the clip is a loop pass; a shorter one is not playback.
function followBackground(position: number) {
  const background = state.background;
  if (background === null) return;
  const step = position - background.last;
  if (step >= 0) background.played += step;
  else if (step < -BG_LOOP_STEP_BACK_SECONDS) {
    background.played += step + FIXTURE_DURATION_SECONDS;
  }
  background.last = position;
}

function mark(id: MarkerId) {
  if (!state.markers.has(id)) {
    state.markers = new Set(state.markers).add(id);
  }
}

function append(line: string) {
  const entry = {
    id: nextEntryId++,
    text: `${new Date().toISOString().slice(11, 23)} ${line}`,
  };
  state.entries = [...state.entries, entry].slice(-MAX_ENTRIES);
}

function startStop(at: number) {
  const last = state.stops[state.stops.length - 1];
  if (last !== undefined && last.to === null) return;
  state.stops = [...state.stops, { from: at, to: null }];
}

function endStop(at: number) {
  const last = state.stops[state.stops.length - 1];
  if (last === undefined || last.to !== null) return;
  state.stops = [...state.stops.slice(0, -1), { ...last, to: at }];
}

// The clock last: reading the player waits for its thread, and what it plays meanwhile is in
// the position, so a time taken before would miss that playback.
export function readAppState(
  next: 'inactive' | 'background' | 'active',
  player: { readonly currentTime: number; readonly isPlaying: boolean },
  now: () => number = Date.now
): PlayerEvent {
  const { currentTime, isPlaying } = player;
  return { type: 'appState', state: next, currentTime, isPlaying, at: now() };
}

// 'en-US', 'en_US' and 'EN' are all 'en': the platforms report language tags differently.
const baseLanguage = (language: string | undefined): string =>
  (language ?? '').toLowerCase().split(/[-_]/)[0] ?? '';

function apply(event: PlayerEvent) {
  switch (event.type) {
    case 'onLoadStart':
      if (event.sourceType === 'network') mark('evt-source-network');
      if (event.sourceType === 'local') mark('evt-source-local');
      if (state.replaceRequested) {
        mark('evt-replacement-load-started');
        state.replacementLoadStarts += 1;
        // One replacement is one load: a second start means it was reported twice.
        if (state.replacementLoadStarts > 1) {
          mark('evt-replacement-load-start-repeated');
        }
      }
      append(
        event.sourceType ? `onLoadStart ${event.sourceType}` : 'onLoadStart'
      );
      return;
    case 'onLoad':
      mark('evt-onLoad');
      state.loadCount += 1;
      state.loadsOfSource += 1;
      if (state.loadsOfSource > 1) mark('evt-onLoad-repeated');
      state.loadedDuration = event.duration;
      if (
        Math.abs(event.duration - CROP_DURATION_SECONDS) <=
        CROP_DURATION_TOLERANCE_SECONDS
      ) {
        mark('evt-duration-crop');
      }
      state.duration = event.duration;
      if (state.lastResizeAt !== null) mark('evt-reload-after-resize');
      if (state.replaceRequested) {
        // Order, judged once, on the replacement's first onLoad (Android re-emits onLoad
        // on a re-buffer): a start reported only after it is too late for an app that
        // shows a loader on onLoadStart and hides it on onLoad.
        if (
          !state.markers.has('evt-replacement-loaded') &&
          state.replacementLoadStarts > 0
        ) {
          mark('evt-replacement-start-before-load');
        }
        mark('evt-replacement-loaded');
        state.reloadPending = true;
      }
      if (
        Math.abs(event.duration - FIXTURE_DURATION_SECONDS) <=
        FIXTURE_DURATION_TOLERANCE_SECONDS
      ) {
        mark('evt-duration-fixture');
      }
      if (state.markers.has('evt-view-remounted'))
        mark('evt-onLoad-after-remount');
      append(`onLoad duration=${event.duration} (#${state.loadCount})`);
      return;

    case 'assetInformation':
      if (
        Math.abs(event.duration - FIXTURE_DURATION_SECONDS) <=
        FIXTURE_DURATION_TOLERANCE_SECONDS
      ) {
        if (
          event.width === 640 &&
          event.height === 360 &&
          (event.fileSize === undefined || event.fileSize > 0)
        ) {
          mark('evt-asset-information-ok');
        }
        if (Number.isNaN(event.width) && Number.isNaN(event.height)) {
          mark('evt-asset-information-no-size');
        }
      }
      append(
        `info ${event.width}x${event.height} ${event.duration} s ${event.fileSize ?? '?'} B`
      );
      return;

    case 'rotatedSize': {
      const { rotation, from, width, height, orientation } = event;
      const turned = rotation === 90 && !event.unturned;
      if (
        width === (turned ? 360 : 640) &&
        height === (turned ? 640 : 360) &&
        orientation === (rotation === 90 ? 'portrait' : 'landscape-left')
      ) {
        mark(`evt-rotated-${rotation}-${from}`);
      }
      append(`rotated ${rotation} ${from}: ${width}x${height} ${orientation}`);
      return;
    }

    case 'onProgress': {
      mark('evt-onProgress');
      if (state.errorSettled) mark('evt-played-after-error');
      const t = event.currentTime;
      // During an ad break both platforms report the CONTENT's time (where it will
      // resume), never the ad's own clock, so content moving here means the gate leaked.
      if (state.inAdBreak) {
        if (t > CONTENT_DURING_AD_SECONDS) {
          mark('evt-content-advanced-during-ad');
        }
        return;
      }
      followBackground(t);
      // derived markers: assert text, not numbers
      if (t > PROGRESS_MARKER_SECONDS) mark('evt-progress-gt-2s');
      if (state.adBreakEnded && t > PROGRESS_MARKER_SECONDS) {
        mark('evt-content-progress-after-ad');
      }
      // Only in a scenario that read its properties after initialize() (propsRead): there
      // nothing taps, so a restart after the end can only be loop's. iOS reports an onEnd
      // for the pass; Android wraps silently, so there the jump back is the only trace.
      if (
        state.restartWatch &&
        ((state.endCount > 0 && t < RESTART_AFTER_END_SECONDS) ||
          (state.lastProgress !== null &&
            state.lastProgress > LOOP_WRAP_FROM_SECONDS &&
            t < LOOP_WRAP_TO_SECONDS))
      ) {
        mark('evt-restarted-after-end');
      }
      // How far apart progress events are, in playback time. A seek or a jump (a loop
      // restart, a gap of more than two intervals) is not a gap: it restarts the count.
      const gap =
        state.lastProgress === null || state.seekPending
          ? null
          : t - state.lastProgress;
      if (
        gap !== null &&
        gap >= PROGRESS_SPARSE_MIN_GAP_SECONDS &&
        gap <= PROGRESS_SPARSE_MAX_GAP_SECONDS
      ) {
        state.sparseGaps += 1;
        if (state.sparseGaps >= PROGRESS_SPARSE_GAPS)
          mark('evt-progress-sparse');
      } else {
        state.sparseGaps = 0;
      }
      if (
        Number.isFinite(state.loadedDuration) &&
        t > state.loadedDuration + PAST_DURATION_TOLERANCE_SECONDS
      ) {
        mark('evt-progress-past-duration');
      }
      // Where playback started: only the first progress of the scenario can tell, so
      // natural playback can never satisfy it (smoke-start-position.yaml).
      if (state.lastProgress === null && t > START_POSITION_LANDED_SECONDS) {
        mark('evt-started-at-position');
      }
      const ahead = event.bufferDuration;
      if (ahead !== undefined) {
        if (ahead > 0) mark('evt-buffer-ahead-positive');
        if (ahead < 0) mark('evt-buffer-ahead-negative');
        if (
          state.duration !== null &&
          Number.isFinite(state.duration) &&
          state.duration > 0 &&
          t + ahead > state.duration + BUFFER_AHEAD_TOLERANCE_SECONDS
        ) {
          mark('evt-buffer-ahead-beyond-duration');
        }
      }
      // A replaced source must start from its beginning: the first progress after its
      // onLoad proves it, the way the seek markers prove where a seek landed.
      if (state.reloadPending) {
        state.reloadPending = false;
        if (t < RELOAD_START_SECONDS) mark('evt-reloaded-from-start');
      }
      if (
        state.loopToggle !== 'unset' &&
        state.lastProgress !== null &&
        state.lastProgress - t > LOOP_TOGGLE_DROP_SECONDS
      ) {
        mark(
          state.loopToggle === 'on'
            ? 'evt-loop-wrapped'
            : 'evt-wrapped-after-loop-off'
        );
      }
      if (
        state.markers.has('evt-resize-modes-cycled') &&
        state.lastResizeAt !== null &&
        t > state.lastResizeAt
      ) {
        mark('evt-progress-after-resize');
      }
      if (state.seekByLanding !== null) {
        const { expected, marker, samplesLeft } = state.seekByLanding;
        if (Math.abs(t - expected) <= SEEK_BY_TOLERANCE_SECONDS) {
          state.seekByLanding = null;
          mark(marker);
        } else if (samplesLeft > 1) {
          state.seekByLanding = {
            expected,
            marker,
            samplesLeft: samplesLeft - 1,
          };
        } else {
          state.seekByLanding = null;
          mark('evt-seek-by-missed');
          append(`seekBy landed at ${t}, expected ${expected}`);
        }
      }
      // The seek markers are derived from the FIRST progress after an onSeek, so
      // natural playback can never satisfy them: a forward seek must report > 4 s, a
      // backward one < 2 s.
      if (state.seekPending) {
        state.seekPending = false;
        if (t > SEEK_FORWARD_LANDED_SECONDS) mark('evt-seek-fwd-landed');
        if (t < SEEK_BACK_LANDED_SECONDS) mark('evt-seek-back-landed');
      } else if (
        // Loop on Android (ExoPlayer repeat mode) restarts without onEnd or onSeek: the
        // only trace is progress jumping from the end back to the start.
        state.loopEnabled &&
        state.lastProgress !== null &&
        state.lastProgress > LOOP_WRAP_FROM_SECONDS &&
        t < LOOP_WRAP_TO_SECONDS
      ) {
        mark('evt-loop-verified');
      }
      if (
        state.unmountedAt !== null &&
        !state.pausedSinceUnmount &&
        t >= state.unmountedAt + PLAYED_ON_SECONDS
      ) {
        mark('evt-played-on-after-unmount');
      }
      if (state.remountPending) {
        state.remountPending = false;
        if (
          state.unmountedAt !== null &&
          t >= state.unmountedAt - REMOUNT_TOLERANCE_SECONDS
        ) {
          mark('evt-continued-after-remount');
        }
      }
      state.lastProgress = t;
      return;
    }

    case 'onReadyToDisplay':
      mark('evt-onReadyToDisplay');
      if (state.surfaceSwitched) mark('evt-surface-switched-frame');
      state.readyToDisplayOfSource += 1;
      if (state.readyToDisplayOfSource > 1)
        mark('evt-onReadyToDisplay-repeated');
      append(`onReadyToDisplay (#${state.readyToDisplayOfSource})`);
      return;

    case 'onEnd':
      mark('evt-onEnded');
      state.endCount += 1;
      // A marker is a one-shot boolean, so proving `loop` restarted playback needs a
      // real counter: smoke-loop.yaml taps play once to get from end #1 to end #2, then
      // makes no further taps — only `loop` itself can produce a #3.
      if (state.replaceRequested) mark('evt-ended-after-replace');
      if (state.loopToggle === 'off') mark('evt-ended-after-loop-off');
      if (state.endCount >= LOOP_VERIFIED_END_COUNT) mark('evt-loop-verified');
      append(`onEnded (#${state.endCount})`);
      return;

    case 'fullscreenWillChange':
      if (state.fullscreenWill === event.fullscreen) {
        mark('evt-fullscreen-will-repeated');
      }
      state.fullscreenWill = event.fullscreen;
      append(`will ${event.fullscreen ? 'enter' : 'exit'} fullscreen`);
      return;

    case 'surfaceSwitched':
      state.surfaceSwitched = true;
      append('surfaceType changed');
      return;

    case 'surfaceFullscreenFrame':
      mark(
        event.inFullscreen
          ? 'evt-surface-fullscreen-frame'
          : 'evt-surface-fullscreen-no-frame'
      );
      append(
        event.inFullscreen
          ? 'first frame in fullscreen'
          : 'no frame in fullscreen'
      );
      return;

    case 'onFullscreenChange':
      if (state.fullscreenWill === event.fullscreen) {
        state.fullscreenWillMatched += 1;
        if (state.fullscreenWillMatched === FULLSCREEN_CYCLE_CHANGES) {
          mark('evt-fullscreen-will-events');
        }
      } else if (state.fullscreenWillMatched > 0) {
        // None at all: evt-fullscreen-will-events never comes.
        mark('evt-fullscreen-will-missing');
      }
      state.fullscreenWill = null;
      // A second round is only counted in order: entered, exited, entered, exited. A view
      // that never reports the first exit can therefore never report a re-entry.
      if (event.fullscreen && state.markers.has('evt-fullscreen-exited')) {
        mark('evt-fullscreen-reentered');
      }
      if (!event.fullscreen && state.markers.has('evt-fullscreen-reentered')) {
        mark('evt-fullscreen-exited-again');
      }
      mark(
        event.fullscreen ? 'evt-fullscreen-entered' : 'evt-fullscreen-exited'
      );
      append(`fullscreen:${event.fullscreen}`);
      return;

    case 'loader': {
      if (event.shown) {
        mark('evt-loader-shown');
        state.loaderShownAt = event.at;
        // Only after it went away: an onError that comes just before the first loader
        // mounts says nothing about the loader coming back.
        state.loaderBack = state.loaderGoneAfterError;
        if (state.loaderBack) mark('evt-loader-back');
        // Android reports progress at 0 s while the source is still loading, so only
        // progress past the start says that playback began before the loader appeared.
        const playbackMoved =
          state.lastProgress !== null && state.lastProgress > 0;
        if (state.loadCount === 0 && !playbackMoved) {
          mark('evt-loader-before-load');
        }
        append('loader shown');
        return;
      }
      // A removal with no mount before it says nothing about the loader.
      if (state.loaderShownAt === null) {
        append('loader hidden');
        return;
      }
      const shownMs = event.at - state.loaderShownAt;
      state.loaderShownAt = null;
      mark('evt-loader-hidden');
      if (state.loaderBack) mark('evt-loader-back-hidden');
      state.loaderBack = false;
      if (state.errorCount > 0) state.loaderGoneAfterError = true;
      if (shownMs >= LOADER_HELD_MIN_MS) mark('evt-loader-held');
      append(`loader hidden after ${shownMs} ms`);
      return;
    }

    case 'viewsMoved':
      mark('evt-views-moved');
      append('views moved, loading again');
      return;

    case 'frameAfterMove':
      mark(
        event.player === 'first'
          ? 'evt-frame-after-move-first'
          : 'evt-frame-after-move-second'
      );
      append(`first frame after the move: ${event.player} player`);
      return;

    case 'loadedShape':
      if (event.width > event.height && event.orientation === 'landscape-right')
        mark('evt-orientation-landscape');
      if (
        event.width > 0 &&
        event.height > 0 &&
        event.orientation === 'unknown'
      )
        mark('evt-orientation-unknown');
      append(`shape ${event.width}x${event.height} ${event.orientation}`);
      return;

    case 'poster': {
      const ready = state.readyToDisplayOfSource > 0;
      if (event.step === 'drawn') {
        if (!ready)
          mark(state.replaceRequested ? 'evt-poster-back' : 'evt-poster-drawn');
      } else if (!ready) {
        mark('evt-poster-dropped-early');
      } else {
        mark(
          state.replaceRequested
            ? 'evt-poster-back-hidden'
            : 'evt-poster-hidden'
        );
      }
      append(`poster ${event.step}`);
      return;
    }

    case 'lateViewMounted':
      mark('evt-late-view-mounted');
      append('view mounted after the failure');
      return;

    case 'windowOrientation':
      if (event.fullscreen && event.landscape) mark('evt-fullscreen-landscape');
      if (
        event.fullscreen &&
        !event.landscape &&
        state.markers.has('evt-fullscreen-landscape')
      ) {
        mark('evt-fullscreen-turned-portrait');
      }
      if (
        !event.fullscreen &&
        !event.landscape &&
        state.markers.has('evt-fullscreen-exited')
      ) {
        mark('evt-portrait-after-exit');
      }
      append(
        `window:${event.landscape ? 'landscape' : 'portrait'}${event.fullscreen ? ' (fullscreen)' : ''}`
      );
      return;

    case 'fullscreenQuickPairSettled':
      mark('evt-fullscreen-quick-pair-settled');
      return;

    case 'fullscreenCallFailed':
      mark('evt-fullscreen-call-failed');
      append(`${event.call}() threw: ${event.message}`);
      return;

    case 'onPictureInPictureChange':
      if (event.active) {
        mark('evt-pip-entered');
        if (state.inAdBreak) mark('evt-pip-entered-during-ad');
      } else if (state.markers.has('evt-pip-entered')) {
        mark('evt-pip-exited');
      }
      append(`pip:${event.active}`);
      return;

    case 'pipCallFailed':
      mark('evt-pip-call-failed');
      append(`${event.call}() threw: ${event.message}`);
      return;

    case 'pipUnsupportedDevice':
      mark('evt-pip-unsupported-device');
      append('picture in picture is not available on this device');
      return;

    case 'viewUnmounted':
      mark('evt-view-unmounted');
      append('view unmounted');
      return;

    case 'onAdsResolved':
      mark('evt-ads-resolved');
      append('onAdsResolved');
      return;

    case 'onAdBreakStart':
      mark('evt-ad-break-started');
      // A break that begins once the content has ended is a post-roll.
      if (state.endCount > 0) mark('evt-ad-break-after-end');
      state.firstAdProgress = null;
      state.inAdBreak = true;
      append('onAdBreakStart');
      return;

    case 'onAdStart':
      mark('evt-ad-started');
      if (event.skippable) mark('evt-ad-skippable');
      append(`onAdStart skippable=${event.skippable ?? false}`);
      return;

    case 'onAdProgress':
      mark('evt-ad-progress');
      if (state.firstAdProgress === null) {
        state.firstAdProgress = event.currentTime;
      } else if (
        event.currentTime - state.firstAdProgress >=
        AD_PROGRESS_ADVANCED_SECONDS
      ) {
        mark('evt-ad-progress-advanced');
      }
      return;

    case 'onAdComplete':
      mark('evt-ad-complete');
      append('onAdComplete');
      return;

    case 'onAdSkipped':
      mark('evt-ad-skipped');
      append('onAdSkipped');
      return;

    case 'adPlaybackRead':
      if (event.during && event.isPlayingAd) mark('evt-is-playing-ad-true');
      if (!event.during && !event.isPlayingAd) {
        mark('evt-is-playing-ad-false-after');
      }
      append(
        `isPlayingAd=${event.isPlayingAd} (${event.during ? 'during' : 'after'})`
      );
      return;

    case 'adPauseCheck':
      mark(event.advanced ? 'evt-ad-pause-leaked' : 'evt-ad-paused-held');
      append(`ad clock while paused: ${event.advanced ? 'ran' : 'held'}`);
      return;

    case 'adResumeCheck':
      if (event.advanced) mark('evt-ad-resumed-advanced');
      append(`ad clock after resume: ${event.advanced ? 'ran' : 'held'}`);
      return;

    case 'onAdBreakEnd':
      mark('evt-ad-break-ended');
      state.inAdBreak = false;
      state.adBreakEnded = true;
      append('onAdBreakEnd');
      return;

    case 'onAdError':
      mark('evt-ad-error');
      append(`onAdError ${event.message}`);
      return;

    case 'onAdStateChange':
      if (event.state === 'failed') mark('evt-ad-state-failed');
      if (event.state === 'content') mark('evt-ad-state-content');
      if (event.state === 'playing') mark('evt-ad-state-playing');
      append(`adState:${event.state}`);
      return;

    case 'onError':
      mark('evt-onError');
      state.errorCount += 1;
      if (state.errorCount > 1) mark('evt-onError-repeated');
      state.errorCode = event.code;
      append(`onError code=${event.code}`);
      return;

    case 'cache':
      switch (event.step) {
        case 'filled':
          if (event.size > 0) mark('evt-cache-filled');
          append(`cache: size ${event.size} after play`);
          return;
        case 'removed':
          if (event.removed && event.size === 0) mark('evt-cache-removed');
          append(`cache: remove=${event.removed}, size ${event.size}`);
          return;
        case 'cleared':
          if (event.size === 0) mark('evt-cache-cleared');
          append(`cache: size ${event.size} after clear`);
          return;
        case 'limited':
          // Only a limit below what was on disk proves the trim.
          if (event.sizeBefore > event.bytes && event.size <= event.bytes) {
            mark('evt-cache-within-limit');
            // Only the newer file can be what is left.
            if (event.size > 0 && !event.olderLeft) {
              mark('evt-cache-newest-kept');
            }
          }
          append(
            `cache: limit ${event.bytes}, size ${event.sizeBefore} -> ${event.size}, older left=${event.olderLeft}`
          );
          return;
      }
      return;

    case 'cacheFailed':
      mark('evt-cache-call-failed');
      append(`cache call failed: ${event.message}`);
      return;

    case 'requestCount':
      if (event.count === RETRIED_ONCE_REQUESTS) mark('evt-retried-once');
      append(`requests: ${event.count}`);
      return;

    case 'onStatusChange':
      // A separate marker, so a flow can assert onError and the error status apart. The
      // status has no code, so it must not replace one onError already reported.
      if (event.status === 'error') {
        mark('evt-status-error');
        if (state.errorCode === '') state.errorCode = STATUS_ERROR_CODE;
        if (state.markers.has('evt-replacement-loaded')) {
          mark('evt-error-after-recovery');
        }
      }
      if (event.status === 'loading') {
        state.loadingSeen = true;
        if (state.lastResizeAt !== null) mark('evt-reload-after-resize');
        if (
          state.markers.has('evt-onError') ||
          state.markers.has('evt-status-error')
        ) {
          mark('evt-loading-after-error');
        }
      }
      if (event.status === 'readyToPlay' && !state.readySeen) {
        state.readySeen = true;
        // Order, judged once: the first readyToPlay must follow a loading. A later
        // readyToPlay after a re-buffer must not satisfy it retroactively.
        if (state.loadingSeen) mark('evt-ready-after-loading');
      }
      append(`status:${event.status}`);
      return;

    case 'onPlaybackStateChange':
      mark('evt-onPlaybackStateChanged');
      // isPlaying starts false before the first play() too, so "paused" only means
      // something once we've actually seen it playing — same for "resumed" vs. evt-paused.
      if (event.isPlaying) {
        mark('evt-playing');
        if (state.errorSettled) mark('evt-played-after-error');
        if (state.markers.has('evt-paused')) mark('evt-resumed');
      } else if (state.markers.has('evt-playing')) {
        mark('evt-paused');
      }
      // Only a pause before playback went on counts: the clip's own end pauses it too.
      if (
        !event.isPlaying &&
        state.unmountedAt !== null &&
        !state.markers.has('evt-played-on-after-unmount')
      ) {
        state.pausedSinceUnmount = true;
        mark('evt-paused-after-unmount');
      }
      {
        const playbackState = `${event.isPlaying}/${event.isBuffering}`;
        if (state.lastPlaybackState === playbackState) {
          mark('evt-playback-state-repeated');
        }
        state.lastPlaybackState = playbackState;
      }
      if (event.at !== undefined) {
        if (event.isPlaying) endStop(event.at);
        else startStop(event.at);
        if (event.isPlaying && state.returned) mark('evt-bg-resumed');
      }
      append(
        `playbackState isPlaying=${event.isPlaying} isBuffering=${event.isBuffering}`
      );
      return;

    case 'onBuffer':
      if (event.buffering) {
        mark('evt-onBuffer');
        if (state.errorSettled) mark('evt-buffering-after-error');
        if (state.lastBuffering === true) mark('evt-onBuffer-true-repeated');
      } else if (state.lastBuffering === false) {
        mark('evt-onBuffer-false-repeated');
      }
      state.lastBuffering = event.buffering;
      append(`onBuffer ${event.buffering}`);
      return;

    case 'onSeek':
      mark('evt-onSeek');
      // The next progress event is where this seek landed (and not a loop wrap).
      state.seekPending = true;
      if (state.seekByRequested !== null) {
        state.seekByLanding = {
          ...state.seekByRequested,
          samplesLeft: SEEK_BY_LANDING_SAMPLES,
        };
        state.seekByRequested = null;
      }
      append(`onSeek ${event.seekTime}`);
      return;

    case 'onVolumeChange':
      {
        const volumeState = `${event.volume}/${event.muted}`;
        if (state.lastVolumeState === volumeState) {
          mark('evt-volume-change-repeated');
        }
        state.lastVolumeState = volumeState;
      }
      if (event.muted) {
        mark('evt-muted');
      } else if (state.markers.has('evt-muted')) {
        mark('evt-unmuted');
      }
      if (!event.muted && event.volume <= VOLUME_LOW_THRESHOLD) {
        mark('evt-volume-low');
      }
      append(`onVolumeChange muted=${event.muted} volume=${event.volume}`);
      return;

    case 'onControlsVisibleChange':
      if (event.visible === state.controlsVisible) {
        mark('evt-controls-visible-repeated');
      }
      state.controlsVisible = event.visible;
      if (event.visible) {
        mark(
          state.markers.has('evt-controls-hidden')
            ? 'evt-controls-shown-again'
            : 'evt-controls-shown'
        );
      } else {
        mark(
          state.unmountedAt === null
            ? 'evt-controls-hidden'
            : 'evt-controls-hidden-unmounted'
        );
      }
      append(`onControlsVisibleChange ${event.visible}`);
      return;

    case 'onPlaybackRateChange':
      if (event.rate === 2) mark('evt-rate-2x');
      if (event.rate === 0.5) mark('evt-rate-0-5x');
      append(`onPlaybackRateChange ${event.rate}`);
      return;

    case 'seekCheck': {
      state.seekChecks += 1;
      const near = (value: number) =>
        Math.abs(value - event.expected) <= SEEK_CHECK_TOLERANCE_SECONDS;
      if (event.eventTime !== null && near(event.eventTime))
        state.seekEventsOk += 1;
      else mark('evt-seek-event-mismatch');
      if (near(event.position)) state.seekPositionsOk += 1;
      else mark('evt-seek-position-mismatch');
      append(
        `seek ${event.label}: onSeek=${event.eventTime ?? 'none'} position=${event.position.toFixed(2)} expected=${event.expected}`
      );
      return;
    }

    case 'nonFiniteCheck': {
      // Played on (not sent back to 0 or stopped) at rate 1 and volume 1
      const ignored =
        event.after > event.before && event.rate === 1 && event.volume === 1;
      mark(ignored ? 'evt-non-finite-ignored' : 'evt-non-finite-applied');
      append(
        `non-finite: position ${event.before.toFixed(2)} -> ${event.after.toFixed(2)}, rate ${event.rate}, volume ${event.volume}`
      );
      return;
    }

    case 'appPauseCheck':
      mark(
        !event.isPlaying && event.moved <= BG_APP_PAUSE_MAX_SECONDS
          ? 'evt-bg-app-pause-held'
          : 'evt-bg-app-pause-resumed'
      );
      append(
        `app pause: ${event.isPlaying ? 'playing' : 'paused'}, moved ${event.moved.toFixed(2)} s`
      );
      return;

    case 'rateZeroCheck': {
      const paused =
        Math.abs(event.held - event.paused) <= RATE_ZERO_HELD_SECONDS;
      const resumed =
        event.resumed - event.held >= RATE_ZERO_MOVED_SECONDS &&
        Math.abs(event.rate - RATE_ZERO_BEFORE) < 0.01;
      if (paused) mark('evt-rate-zero-paused');
      if (paused && resumed) mark('evt-rate-zero-resumed');
      else mark('evt-rate-zero-failed');
      append(
        `rate zero: ${event.paused.toFixed(2)} -> ${event.held.toFixed(2)} -> ${event.resumed.toFixed(2)}, rate ${event.rate}`
      );
      return;
    }

    case 'seekChecksDone':
      if (state.seekChecks > 0 && state.seekEventsOk === state.seekChecks) {
        mark('evt-seek-events-ok');
      }
      if (state.seekChecks > 0 && state.seekPositionsOk === state.seekChecks) {
        mark('evt-seek-positions-ok');
      }
      append(
        `seek checks: events ${state.seekEventsOk}/${state.seekChecks}, positions ${state.seekPositionsOk}/${state.seekChecks}`
      );
      return;

    case 'externalScreen':
      if (event.phase === 'default' && event.value === 'false') {
        mark('evt-external-screen-default');
      } else if (event.phase === 'read' && event.value === 'true') {
        mark('evt-external-screen-on');
        if (state.markers.has('evt-replacement-loaded'))
          mark('evt-external-screen-kept');
      }
      append(`externalScreen ${event.phase} ${event.value}`);
      return;

    case 'onAudioFocusChange':
      // Regained only counts after a loss: the focus a player takes on play sends no event.
      if (!event.hasAudioFocus) {
        mark('evt-audio-focus-lost');
      } else if (state.markers.has('evt-audio-focus-lost')) {
        mark('evt-audio-focus-regained');
      }
      append(`onAudioFocusChange ${event.hasAudioFocus}`);
      return;

    case 'initialStatus':
      if (event.status === 'idle') mark('evt-initial-idle');
      append(`initialStatus:${event.status}`);
      return;

    case 'optionsRead': {
      const want = OPTIONS_BEFORE_INIT;
      const kept =
        event.mixAudioMode === want.mixAudioMode &&
        event.playWhenInactive === want.playWhenInactive &&
        (event.ignoreSilentSwitchMode === null ||
          event.ignoreSilentSwitchMode === want.ignoreSilentSwitchMode) &&
        (event.allowsExternalPlayback === null ||
          event.allowsExternalPlayback === want.allowsExternalPlayback);
      mark(
        kept ? 'evt-options-kept-after-init' : 'evt-options-lost-after-init'
      );
      append(
        `options after init: mixAudioMode=${event.mixAudioMode} playWhenInactive=${event.playWhenInactive} ignoreSilentSwitchMode=${event.ignoreSilentSwitchMode} allowsExternalPlayback=${event.allowsExternalPlayback}`
      );
      return;
    }

    case 'audioTrackGetter': {
      // Only a selection says something: with no track selected there is nothing to compare.
      if (event.eventSelectedId === undefined) return;
      mark(
        event.getterId === event.eventSelectedId
          ? 'evt-audio-getter-matched'
          : 'evt-audio-getter-mismatch'
      );
      append(
        `selectedAudioTrackId=${event.getterId ?? 'none'} event selected=${event.eventSelectedId}`
      );
      return;
    }

    case 'propsRead': {
      state.restartWatch = true;
      const kept =
        event.loop &&
        event.volume === PROPS_BEFORE_INIT.volume &&
        (event.rate === null || event.rate === PROPS_BEFORE_INIT.rate) &&
        event.playInBackground &&
        event.showNotificationControls;
      mark(kept ? 'evt-props-kept-after-init' : 'evt-props-lost-after-init');
      append(
        `props after init: loop=${event.loop} volume=${event.volume} rate=${event.rate} playInBackground=${event.playInBackground} showNotificationControls=${event.showNotificationControls}`
      );
      return;
    }

    case 'replaceSource':
      if (event.phase === 'requested' && event.source !== 'null') {
        state.readyToDisplayOfSource = 0;
        state.replaceRequested = true;
        state.errorSettled = false;
        state.loadsOfSource = 0;
      }
      // The new source (or nothing) replaces what the ad was in front of: whatever plays
      // next is not under an ad break, and a release sends no onAdBreakEnd.
      if (event.phase === 'requested' && state.inAdBreak) {
        mark(
          event.source === 'null'
            ? 'evt-released-during-ad'
            : 'evt-replaced-during-ad'
        );
        state.inAdBreak = false;
      }
      if (event.phase === 'resolved') mark('evt-replace-resolved');
      if (event.phase === 'rejected') mark('evt-replace-rejected');
      append(`replaceSource(${event.source}) ${event.phase}`);
      return;

    case 'secondPlayer':
      if (event.event === 'onLoad') mark('evt-second-player-loaded');
      if (event.event === 'onError') mark('evt-second-player-error');
      if (
        event.event === 'onProgress' &&
        event.currentTime > PROGRESS_MARKER_SECONDS
      ) {
        mark('evt-second-player-progress');
      }
      // Progress would flood the log; the two one-off events are worth a line.
      if (event.event !== 'onProgress') append(`second player ${event.event}`);
      return;

    case 'releasedCall':
      mark(
        event.code === RELEASED_PLAYER_ERROR_CODE
          ? 'evt-released-call-rejected'
          : 'evt-released-call-accepted'
      );
      append(`play() on the released player: ${event.code ?? 'did not throw'}`);
      return;

    case 'loopSet':
      state.loopToggle = event.enabled ? 'on' : 'off';
      append(`loop=${event.enabled}`);
      return;

    case 'loopOffSettled':
      mark('evt-loop-off-settled');
      append('loop off: settled');
      return;

    case 'resizeMode':
      state.resizeModesApplied = new Set(state.resizeModesApplied).add(
        event.mode
      );
      state.lastResizeAt = event.at;
      if (RESIZE_MODES.every((mode) => state.resizeModesApplied.has(mode))) {
        mark('evt-resize-modes-cycled');
      }
      append(`resizeMode=${event.mode} at ${event.at}`);
      return;

    case 'timedMetadata': {
      const frames = event.metadata
        .map(
          ({ identifier, value }) =>
            `${identifier.replace(/^id3\//, '')}=${value}`
        )
        .join(' ');
      if (state.metadataPart !== null && frames !== METADATA_END_FRAMES) {
        state.metadataEvents.push({ position: event.position, frames });
      }
      append(
        `onTimedMetadata ${event.position.toFixed(2)} ${event.metadata
          .map(({ identifier, value }) => `${identifier}=${value}`)
          .join(' ')}`
      );
      return;
    }

    case 'timedMetadataPart': {
      if (state.metadataPart !== null) {
        const part = state.metadataPart;
        const expected = METADATA_PART_TAGS[part];
        const right =
          state.metadataEvents.length === expected.length &&
          state.metadataEvents.every(({ position, frames }, index) => {
            const tag = expected[index]!;
            return (
              frames === tag.frames &&
              position >= tag.at - METADATA_EARLY_SECONDS &&
              position <= tag.at + METADATA_LATE_SECONDS
            );
          });
        mark(right ? `evt-metadata-${part}` : 'evt-metadata-wrong');
        const got = state.metadataEvents
          .map(({ position, frames }) => `${position.toFixed(2)} ${frames}`)
          .join('; ');
        const wanted = expected
          .map(({ at, frames }) => `${at} ${frames}`)
          .join('; ');
        append(
          `metadata ${part}: ${right ? 'as expected' : `WRONG, got [${got || 'none'}], expected [${wanted || 'none'}]`}`
        );
      }
      state.metadataPart = event.part;
      state.metadataEvents = [];
      return;
    }

    case 'seekByRequest': {
      const target = event.from + event.by;
      const end =
        state.duration !== null && Number.isFinite(state.duration)
          ? state.duration
          : Infinity;
      state.seekByRequested = {
        expected: Math.min(Math.max(target, 0), end),
        marker:
          target < 0
            ? 'evt-seek-by-clamped-to-start'
            : event.by > 0
              ? 'evt-seek-by-forward-landed'
              : 'evt-seek-by-back-landed',
      };
      append(`seekBy(${event.by}) from ${event.from}`);
      return;
    }

    case 'supersededLoad':
      mark(
        event.outcome === 'rejected'
          ? 'evt-superseded-load-rejected'
          : 'evt-superseded-load-resolved'
      );
      append(`superseded load ${event.outcome}`);
      return;

    case 'statusAfterRelease':
      if (event.status === 'idle') mark('evt-idle-after-release');
      append(`statusAfterRelease:${event.status}`);
      return;

    case 'statusSettled':
      if (event.after === 'end' && event.status === 'readyToPlay') {
        mark('evt-ready-after-end');
      }
      if (event.after === 'error' && event.status === 'error') {
        mark('evt-error-status-held');
      }
      if (event.after === 'error' && !state.replaceRequested) {
        state.errorSettled = true;
        if (state.lastPlaybackState?.startsWith('true/')) {
          mark('evt-played-after-error');
        }
        if (state.lastBuffering === true) mark('evt-buffering-after-error');
      }
      append(`status after ${event.after}:${event.status}`);
      return;

    case 'onVideoTrackChange': {
      // The fixture has three renditions; "lowest" is the one with the smallest height.
      if (event.tracks.length === VIDEO_TRACK_COUNT)
        mark('evt-video-tracks-listed');
      const lowest = event.tracks.reduce<
        { id: string; height?: number } | undefined
      >(
        (min, track) =>
          min === undefined ||
          (track.height ?? Infinity) < (min.height ?? Infinity)
            ? track
            : min,
        undefined
      );
      if (
        event.selectedTrackId !== undefined &&
        event.tracks.length === VIDEO_TRACK_COUNT &&
        event.selectedTrackId === lowest?.id
      ) {
        mark('evt-video-track-pinned');
      } else if (
        event.selectedTrackId === undefined &&
        state.markers.has('evt-video-track-pinned')
      ) {
        mark('evt-video-track-auto');
      }
      const active = event.tracks.find((t) => t.id === event.activeTrackId);
      if (
        state.limitHeight !== null &&
        active?.height !== undefined &&
        active.height > state.limitHeight
      ) {
        mark('evt-limit-active-over');
      }
      append(
        `onVideoTrackChange selected=${event.selectedTrackId ?? 'auto'} active=${active?.height ?? '?'}`
      );
      return;
    }

    case 'limitPhase':
      state.limitHeight = event.maxHeight;
      append(`limit: ${event.maxHeight ?? 'none'}`);
      return;

    case 'limitRequests': {
      const top = event.segments[0] > 0;
      const over = event.segments.some(
        (count, i) => count > 0 && VIDEO_TRACK_HEIGHTS[i]! > event.maxHeight
      );
      const within = event.segments.some(
        (count, i) => count > 0 && VIDEO_TRACK_HEIGHTS[i]! <= event.maxHeight
      );
      if (event.phase === 'open' && top) mark('evt-limit-open-top');
      if (event.phase === 'lifted') {
        mark(top ? 'evt-limit-lifted' : 'evt-limit-not-lifted');
      }
      if (event.phase === 'limited') {
        if (over) mark('evt-limit-exceeded');
        else if (within) mark('evt-limit-held');
      }
      append(
        `limit ${event.phase}: 360p ${event.segments[0]}, 180p ${event.segments[1]}, 90p ${event.segments[2]} segments`
      );
      return;
    }

    case 'onAudioTrackChange': {
      // The fixture's two renditions are told apart by language (en default, es alternate).
      const selected = event.tracks.find((track) => track.selected)?.language;
      // A source with the same tracks still owes its own list: iOS skipped it while the
      // ids were unchanged (#5291). Android goes through an empty list first.
      if (state.replaceRequested && event.tracks.length === 2) {
        mark('evt-audio-tracks-after-replace');
      }
      if (event.tracks.length === 2 && selected === 'es') {
        mark('evt-audio-alt-selected');
      } else if (
        state.markers.has('evt-audio-alt-selected') &&
        selected === 'en'
      ) {
        mark('evt-audio-default-restored');
      }
      append(`onAudioTrackChange selected=${selected ?? 'none'}`);
      return;
    }

    case 'textTracks': {
      state.listedTextTrackIds = new Set(event.tracks.map(({ id }) => id));
      if (event.tracks.length === event.expectedLanguages.length) {
        mark('evt-text-tracks-listed');
      }
      const listed = event.tracks.map((t) => baseLanguage(t.language)).sort();
      const expected = event.expectedLanguages.map(baseLanguage).sort();
      if (
        expected.length > 0 &&
        expected.every((language) => listed.includes(language))
      ) {
        mark('evt-text-track-languages-present');
      }
      if (
        listed.length === expected.length &&
        listed.every((language, i) => language === expected[i])
      ) {
        mark('evt-text-track-languages-ok');
      }
      mark(
        event.tracks.some((t) => t.selected)
          ? 'evt-text-track-default-selected'
          : 'evt-text-track-default-none'
      );
      append(
        `textTracks ${event.tracks
          .map((t) => `${t.id}:${t.language ?? '?'}${t.selected ? '*' : ''}`)
          .join(' ')}`
      );
      return;
    }

    case 'textTrackSelect':
      // No match in the list: nothing was requested, so no later change may count.
      if (event.id !== null) {
        state.textTrackRequest = 'select';
        state.requestedTextTrackId = event.id;
        state.trackChangesSinceRequest = 0;
      }
      append(`selectTextTrack ${event.id ?? 'no match in the list'}`);
      return;

    case 'textTrackClear':
      state.textTrackRequest = 'clear';
      state.requestedTextTrackId = null;
      state.trackChangesSinceRequest = 0;
      append('selectTextTrack null');
      return;

    case 'onTrackChange':
      state.lastTrackLanguage = event.language;
      if (event.language?.startsWith(SUBTITLE_LANGUAGE))
        mark('evt-text-track-en');
      append(
        `onTrackChange ${event.id === null ? 'none' : `${event.id}:${event.language ?? '?'}`} (selectedTrack=${event.selectedId ?? 'none'})`
      );
      // Before any request this is the platform's own default selection.
      if (state.textTrackRequest === 'none') return;
      state.trackChangesSinceRequest += 1;
      if (state.trackChangesSinceRequest > 1) mark('evt-track-change-repeated');
      // 'undefined' is what the scenario screen passes on for undefined: no track either.
      if (
        state.textTrackRequest === 'select' &&
        event.id !== null &&
        event.id !== 'undefined'
      ) {
        mark('evt-track-change-selected');
        if (
          event.id === state.requestedTextTrackId &&
          state.listedTextTrackIds.has(event.id) &&
          event.selectedId === event.id
        ) {
          mark('evt-selected-id-matches-list');
        }
      }
      if (
        state.textTrackRequest === 'clear' &&
        event.id === null &&
        state.markers.has('evt-track-change-selected')
      ) {
        mark('evt-track-cleared');
      }
      return;

    case 'view':
      if (event.phase === 'unmounted') {
        state.unmountedAt = event.currentTime;
        state.pausedSinceUnmount = false;
        mark('evt-view-unmounted');
      } else {
        state.remountPending = true;
        mark('evt-view-remounted');
      }
      append(`view ${event.phase} t=${event.currentTime.toFixed(2)}`);
      return;

    case 'settingsRead': {
      const want = SETTINGS_FOR_REPLACE;
      const kept =
        event.rate === want.rate &&
        event.muted === want.muted &&
        Math.abs(event.volume - want.volume) < 0.01 &&
        event.loop === want.loop;
      mark(
        kept
          ? 'evt-settings-kept-after-replace'
          : 'evt-settings-lost-after-replace'
      );
      append(
        `settings after replace: rate=${event.rate} muted=${event.muted} volume=${event.volume} loop=${event.loop}`
      );
      return;
    }

    case 'cmcd': {
      const { segments, query, header, said } = event;
      const has = (text: string | undefined, ...parts: string[]) =>
        text !== undefined && parts.every((part) => text.includes(part));
      const right =
        segments > 0 &&
        {
          query: query === segments && header === 0 && has(said.query, 'sid="'),
          header:
            header === segments &&
            query === 0 &&
            has(
              said.session,
              'sid="',
              'com.example-tenant="acme"',
              'com.example-tier=2'
            ) &&
            has(said.request, 'com.example-note="say \\"hi\\""'),
          none: query === 0 && header === 0,
        }[event.phase];
      mark(right ? `evt-cmcd-${event.phase}` : 'evt-cmcd-wrong');
      append(
        `cmcd ${event.phase}: ${query} in the query and ${header} in headers of ${segments} segments ${JSON.stringify(said)}`
      );
      return;
    }

    case 'headerStats': {
      const all =
        event.total > 0 &&
        event.withHeader === event.total &&
        event.segmentsWithHeader === event.segments &&
        (!event.expectSegments || event.segments > 0);
      mark(all ? 'evt-headers-sent' : 'evt-headers-missing');
      append(
        `headers: ${event.withHeader}/${event.total} requests, segments ${event.segmentsWithHeader}/${event.segments}`
      );
      return;
    }

    case 'pictureInPicture':
      if (event.active) mark('evt-pip-started');
      append(`pip ${event.active}`);
      return;

    case 'appState':
      // The first state that leaves active is the moment the app left: iOS reports
      // inactive before background, and JS may not run again until the app is back.
      if (event.state !== 'active') {
        if (state.background === null) {
          state.background = {
            at: event.at,
            currentTime: event.currentTime,
            endCount: state.endCount,
            last: event.currentTime,
            played: 0,
          };
        }
        if (!event.isPlaying) startStop(event.at);
      } else if (state.background !== null) {
        const away = (event.at - state.background.at) / 1000;
        const advanced = event.currentTime - state.background.currentTime;
        // A looping clip may wrap several times while away: count each onEnd since
        // the leave, or one wrap when the position went back before onEnd arrived.
        const ends = state.endCount - state.background.endCount;
        const wraps = Math.max(ends, advanced < 0 ? 1 : 0);
        followBackground(event.currentTime);
        // Android sends no onEnd for a loop pass, so the two positions alone lose a whole
        // pass once the app is away for longer than the clip: take what onProgress showed.
        const played = Math.max(
          advanced + wraps * FIXTURE_DURATION_SECONDS,
          state.background.played
        );
        const left = state.background.at;
        const leftAt = state.background.currentTime;
        const stopped =
          state.stops.reduce((sum, { from, to }) => {
            const overlap =
              Math.min(to ?? event.at, event.at) - Math.max(from, left);
            return sum + Math.max(0, overlap);
          }, 0) / 1000;
        const held = away > 0 && stopped >= away * BG_HELD_MIN_SHARE;
        // A clip that stopped at its end (a lost loop) also sends onEnd, which counts as a
        // pass above: a player that is still stopped on the return did not play on.
        const stillStopped = state.stops[state.stops.length - 1]?.to === null;
        if (!held && !stillStopped && away > 0 && played >= away / 2) {
          mark('evt-bg-kept-playing');
        }
        // It may play again once back, so isPlaying is only logged. A step back by more than
        // half the clip is a loop pass after the resume (Android sends no onEnd for one).
        const resumedAt = state.stops[state.stops.length - 1]?.to ?? event.at;
        const sinceResume = Math.max(0, event.at - resumedAt) / 1000;
        const passes = Math.max(
          ends,
          advanced < -BG_LOOP_STEP_BACK_SECONDS ? 1 : 0
        );
        const moved = advanced + passes * FIXTURE_DURATION_SECONDS;
        if (
          held &&
          moved <= sinceResume + BG_HELD_MAX_SECONDS &&
          moved >= -BG_HELD_MAX_BACK_SECONDS
        ) {
          mark('evt-bg-paused');
        }
        append(
          `away ${away.toFixed(1)} s, stopped ${stopped.toFixed(1)} s, moved ${moved.toFixed(2)} s from ${leftAt.toFixed(2)} s, resumed ${sinceResume.toFixed(2)} s before, loop passes ${passes}`
        );
        state.background = null;
        state.returned = true;
        // Already playing when JS hears of the return
        if (!stillStopped && event.isPlaying) mark('evt-bg-resumed');
      }
      append(
        `app ${event.state} t=${event.currentTime.toFixed(2)} playing=${event.isPlaying}`
      );
      return;

    case 'textTrackAfterPlay':
      // What onTrackChange last said against what is selected now: a selection AVFoundation
      // dropped without telling (W121) shows up as a mismatch.
      mark(
        (state.lastTrackLanguage ?? null) === event.language
          ? 'evt-text-track-report-matches'
          : 'evt-text-track-report-mismatch'
      );
      if (
        event.expected === 'none'
          ? event.language === null
          : event.language?.startsWith(event.expected ?? SUBTITLE_LANGUAGE)
      ) {
        mark('evt-default-text-track-kept');
      } else {
        mark('evt-default-text-track-dropped');
      }
      append(
        `textTrackAfterPlay ${event.language ?? 'none'}${event.label ? ` (${event.label})` : ''}`
      );
      return;

    case 'subtitleText': {
      const t = event.currentTime;
      for (const text of event.texts) {
        const interval = cueInterval(text);
        if (!interval) continue;
        const [from, to] = interval;
        mark('evt-subtitle-shown');
        if (t < from - SUBTITLE_TOLERANCE_SECONDS) {
          mark('evt-subtitle-early');
        } else if (t > to + SUBTITLE_TOLERANCE_SECONDS) {
          mark('evt-subtitle-late');
        } else if (t <= to) {
          mark('evt-subtitle-in-sync');
        }
      }
      append(`subtitle "${event.texts.join(' / ')}" at ${t.toFixed(2)} s`);
      return;
    }

    case 'subtitleProbe': {
      const t = event.currentTime;
      for (const text of event.texts) {
        const interval = cueInterval(text);
        if (!interval) continue;
        const [from, to] = interval;
        if (
          Math.abs(t - SUBTITLE_PROBE_SECONDS) <= SUBTITLE_PROBE_WINDOW_SECONDS
        ) {
          mark(
            from <= t && t < to
              ? 'evt-subtitle-probe-in-sync'
              : 'evt-subtitle-probe-wrong'
          );
        }
      }
      append(
        `subtitle probe "${event.texts.join(' / ')}" at ${t.toFixed(2)} s`
      );
      return;
    }

    case 'onTextTrackDataChanged': {
      // Both readings of the same event: text shown / cleared (subtitles), and any text or
      // the first cue's text (hls-subtitles-text).
      const texts = event.texts.filter((text) => text.trim() !== '');
      if (texts.length > 0) mark('evt-text-track-data');
      if (texts.some((text) => text.includes(FIRST_CUE_TEXT))) {
        mark('evt-text-track-data-first-cue');
      }
      if (event.texts.length > 0) {
        mark('evt-text-shown');
      } else if (state.textShown !== true) {
        // Only a subtitle that was shown has anything to clear.
        mark('evt-text-cleared-unpaired');
      } else if (state.textOffRequested) {
        mark('evt-text-cleared-after-off');
      } else {
        mark('evt-text-cleared');
      }
      state.textShown = event.texts.length > 0;
      append(`onTextTrackDataChanged ${JSON.stringify(event.texts)}`);
      return;
    }

    case 'subtitleSelectionLost':
      mark('evt-subs-selection-lost');
      append('subtitle selection lost');
      return;

    case 'textTrackLost':
      mark('evt-text-track-lost');
      append('text track lost');
      return;

    case 'textTrackBeforeOff':
      if (event.label !== null) mark('evt-text-track-on-before-off');
      append(`text track before off: ${event.label ?? 'none'}`);
      return;

    case 'loadInBackground':
      mark('evt-load-in-background');
      append('loaded in the background');
      return;

    case 'bufferConfigs':
      if (event.failures.length === 0) mark('evt-buffer-configs-ok');
      append(`bufferConfigs ${event.failures.join('; ') || 'ok'}`);
      return;

    case 'progressInBackground':
      mark('evt-progress-in-background');
      append(`position ${event.currentTime.toFixed(1)} in the background`);
      return;

    case 'textTrackOff':
      state.textOffRequested = true;
      append('textTrackOff');
      return;

    default:
      // A new PlayerEvent type fails to compile here until it is handled.
      event satisfies never;
  }
}

export const eventLog = {
  handle(event: PlayerEvent) {
    apply(event);
    emit();
  },
  log(line: string) {
    append(line);
    emit();
  },
  // Called synchronously in a control's onPress, before the control touches the player.
  press(id: string, title: string) {
    state.presses = new Map(state.presses).set(
      id,
      (state.presses.get(id) ?? 0) + 1
    );
    append(`press:${title}`);
    emit();
  },
  // True from a seekByRequest until its landing was judged: the seekBy scenario issues its
  // next step only when this is false, so one landing is never judged against another.
  isSeekByBusy: (): boolean =>
    state.seekByRequested !== null || state.seekByLanding !== null,
  // Called by btn-loop-on: the wrap-around rule in handle only applies while loop is on.
  setLoopEnabled(enabled: boolean) {
    state.loopEnabled = enabled;
  },
  reset() {
    state = initialState();
    session += 1;
    emit();
  },
  /**
   * A handle() bound to the current scenario. ScenarioScreen attaches the player's listeners
   * through it, so a player whose scenario has been left can no longer change the log that
   * the next scenario's screen renders.
   */
  forSession(): (event: PlayerEvent) => void {
    const own = session;
    return (event) => {
      if (own !== session) return;
      apply(event);
      emit();
    };
  },
  getMarkers: (): ReadonlySet<MarkerId> => state.markers,
  getEntries: (): readonly LogEntry[] => state.entries,
  getPresses: (): ReadonlyMap<string, number> => state.presses,
  getErrorCode: (): string => state.errorCode,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
