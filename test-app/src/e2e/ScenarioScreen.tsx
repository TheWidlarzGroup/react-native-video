import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Button,
  Modal,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
// v7 API only — never <Video>, never v6 props (see e2e/CONTEXT.md)
import {
  clearVideoCacheAsync,
  getVideoCacheSizeAsync,
  removeFromVideoCacheAsync,
  setVideoCacheSizeAsync,
  useVideoPlayer,
  VideoPlayer as VideoPlayerClass,
  VideoView,
  type ControlsStyles,
  type ResizeMode,
  type VideoConfig,
  type VideoPlayer,
  type VideoPoster,
  type VideoTrack,
  type VideoViewRef,
} from 'react-native-video';
import {
  cueInterval,
  eventLog,
  type PlayerEvent,
  LOOP_OFF_SETTLE_MS,
  PROGRESS_MARKER_SECONDS,
  RATE_ZERO_BEFORE,
  RATE_ZERO_STEP_MS,
  SETTINGS_FOR_REPLACE,
  STATUS_SETTLE_MS,
  OPTIONS_BEFORE_INIT,
  PROPS_BEFORE_INIT,
  SUBTITLE_LANGUAGE,
  TEXT_TRACK_CHECK_MS,
  SUBTITLE_PROBE_SECONDS,
  METADATA_SEEK_TO_SECONDS,
  type MetadataPart,
  BG_APP_PAUSE_CHECK_MS,
  readAppState,
} from './eventLog';
import { EventLogPanel } from './EventLogPanel';
import { LOOPING_SCENARIOS, type ScenarioName } from './deepLink';
import {
  CMCD_HEADER_SOURCE,
  CMCD_NONE_SOURCE,
  CMCD_TOKENS,
  type CmcdPhase,
  AUDIO_REPLACEMENT_SOURCE,
  BACKGROUND_HOLD_ID,
  CACHE_FREE_SOURCE,
  CACHE_NEWER_SOURCE,
  CACHE_TOKEN,
  FIXTURE_BASE,
  HEADER_TOKEN,
  LIFTED_SOURCE,
  LIMITED_SOURCE,
  LIMIT_TOKENS,
  type LimitPhase,
  HELD_REPLACEMENT_SOURCE,
  POSTER_HOLD_IDS,
  POSTER_NEXT_SOURCE,
  RETRY_TOKEN,
  SCENARIO_SOURCES,
  SCENARIO_TEXT_LANGUAGES,
  ROTATED_180_SOURCE,
  scenarioSource,
} from './fixtures';

/**
 * replaceSourceAsync() is awaited here and, for a new source, followed by play() from
 * JS, so the flow needs one tap on an idle player. A separate play tap after the
 * replacement could be issued while the new source already plays, and iOS delivers such
 * taps only once the player is idle again (e2e/CONTEXT.md). The rejection handler is the
 * second `then` argument, so a failure of the play() that follows is never logged as the
 * replacement rejecting.
 */
function replaceSource(
  player: VideoPlayer,
  target: 'hls' | 'mp4' | 'null' | 'audio-tracks' | 'cache' | 'held' | 'poster'
) {
  const report = (phase: 'requested' | 'resolved' | 'rejected') =>
    eventLog.handle({ type: 'replaceSource', phase, source: target });
  report('requested');
  player
    .replaceSourceAsync(
      target === 'null'
        ? null
        : target === 'audio-tracks'
          ? AUDIO_REPLACEMENT_SOURCE
          : target === 'cache'
            ? SCENARIO_SOURCES['mp4-cache']
            : target === 'held'
              ? HELD_REPLACEMENT_SOURCE
              : target === 'poster'
                ? POSTER_NEXT_SOURCE
                : scenarioSource(target)
    )
    .then(
      () => {
        report('resolved');
        if (target === 'null') {
          reportStatusAfterRelease(player);
        } else {
          try {
            player.play();
          } catch (error) {
            eventLog.log(`play after replace threw: ${String(error)}`);
          }
        }
      },
      () => report('rejected')
    );
}

// Scenarios with the native controls (#5272; controlsStyles is Android only), and what each
// hides. mp4-controls hides nothing: smoke-controls-default.yaml finds every Media3 view
// there, so a hidden one in the other flows means hidden, not a wrong id.
// mp4-bg-*: the app goes to the background and comes back (useAppStateLog)
const BACKGROUND_SCENARIOS: readonly ScenarioName[] = [
  'mp4-bg-play',
  'mp4-bg-pause',
  'mp4-bg-pip-play',
  'mp4-bg-pip-pause',
];
// PiP allowed, auto-enter off, the view fills the window
const FULL_WINDOW_PIP_SCENARIOS: readonly ScenarioName[] = [
  'mp4-bg-pip-play',
  'mp4-bg-pip-pause',
];

const CONTROLS_STYLES: Partial<Record<ScenarioName, ControlsStyles>> = {
  'mp4-controls': {},
  'mp4-controls-styles': {
    hideSeekBar: true,
    hidePosition: true,
    hideDuration: true,
  },
  'mp4-controls-no-play-pause': { hidePlayPause: true },
  'mp4-controls-visible': {},
};

const STATUS_AFTER_RELEASE_TIMEOUT_MS = 2000;
const STATUS_AFTER_RELEASE_POLL_MS = 50;

/**
 * Reads player.status once replaceSourceAsync(null) has resolved. Read, not listened
 * for: both native players detach every emitter listener while releasing, so no
 * onStatusChange can deliver the idle status (replaceSourceAsync(null) releases the native
 * player like release(), e2e/CONTEXT.md). Native defers the teardown by one main-thread
 * turn, so the status is polled briefly; the last value read is reported either way.
 */
function reportStatusAfterRelease(player: VideoPlayer) {
  const deadline = Date.now() + STATUS_AFTER_RELEASE_TIMEOUT_MS;
  const poll = () => {
    const status = player.status;
    if (status === 'idle' || Date.now() >= deadline) {
      eventLog.handle({ type: 'statusAfterRelease', status });
      return;
    }
    setTimeout(poll, STATUS_AFTER_RELEASE_POLL_MS);
  };
  poll();
}

/**
 * Reads player.status STATUS_SETTLE_MS after onEnd or onError (#5285). Read, not taken
 * from onStatusChange alone: the question is where the status stays, and on Android it
 * went to idle a few milliseconds after both events.
 */
function reportStatusSettled(player: VideoPlayer, after: 'end' | 'error') {
  setTimeout(() => {
    let status;
    try {
      status = player.status;
    } catch {
      return; // the scenario's player was released in the meantime
    }
    eventLog.handle({ type: 'statusSettled', after, status });
  }, STATUS_SETTLE_MS);
}

// subtitles: how far into the second cue (1 s long) the scenario turns the track off.
const TEXT_OFF_DELAY_MS = 300;

/**
 * How a scenario starts its load once every listener is attached. The preload scenario
 * only prepares the source, so a flow can assert that nothing plays until btn-play. The
 * release scenario plays and then calls replaceSourceAsync(null) itself, from JS, once
 * playback has passed PROGRESS_MARKER_SECONDS: a release during playback proves that the
 * release stops playback (the clip must not reach its end), and needs no tap, which iOS
 * would defer until the end anyway. Every other scenario initializes and plays.
 */
// Reads the property from the native player. Before anything is set it must be false (the
// AVPlayer default): a library without the property gives undefined there, while a value
// assigned to it would read back from the JS object alone.
function reportExternalScreen(player: VideoPlayer, phase: 'default' | 'read') {
  const value: unknown = player.usesExternalPlaybackWhileExternalScreenIsActive;
  eventLog.handle({ type: 'externalScreen', phase, value: String(value) });
}

function startScenario(scenario: ScenarioName, player: VideoPlayer) {
  eventLog.handle({ type: 'initialStatus', status: player.status });

  if (LOOPING_SCENARIOS.includes(scenario)) {
    player.loop = true;
  }

  // Set before the load, as an app does in the setup callback of useVideoPlayer.
  if (scenario === 'mp4-progress-1s') {
    // iOS used to crash on 1 ms and below, and on one too long for its clock.
    player.progressUpdateInterval = 1;
    player.progressUpdateInterval = Number.MIN_VALUE;
    player.progressUpdateInterval = Number.MAX_VALUE;
    player.progressUpdateInterval = 1000;
  }
  // Muted before the ad is requested, as a muted autoplay feed is. The ad must not be
  // audible (#5136 review); the volume itself can't be asserted, the log shows the mute.
  if (scenario === 'ads-preroll-muted') {
    player.muted = true;
  }

  // play() before a load that fails without an item: on iOS AVPlayer waits for the item and
  // reports buffering, which must end with the failure.
  if (scenario === 'mp4-subs-main-404' && Platform.OS === 'ios') player.play();
  if (scenario === 'mp4-buffer-config') {
    eventLog.handle({
      type: 'bufferConfigs',
      failures: bufferConfigFailures(),
    });
  }

  // Set before initialize(), as an app does in the useVideoPlayer setup callback.
  if (scenario === 'mp4-props-before-init') {
    player.loop = true;
    player.volume = PROPS_BEFORE_INIT.volume;
    // Android only: on iOS setting rate also starts AVPlayer, which is another scenario.
    if (Platform.OS === 'android') player.rate = PROPS_BEFORE_INIT.rate;
    player.playInBackground = true;
    player.showNotificationControls = true;
    let read = false;
    player.addEventListener('onLoad', () => {
      if (read) return;
      read = true;
      setTimeout(
        () =>
          eventLog.handle({
            type: 'propsRead',
            loop: player.loop,
            volume: player.volume,
            rate: Platform.OS === 'android' ? player.rate : null,
            playInBackground: player.playInBackground,
            showNotificationControls: player.showNotificationControls,
          }),
        300
      );
    });
  }

  // Set before initialize() and read once the source has loaded. The iOS-only ones only on
  // iOS: elsewhere their setters log a dev warning, which LogBox shows over the controls.
  if (scenario === 'mp4-options-before-init') {
    const ios = Platform.OS === 'ios';
    player.mixAudioMode = OPTIONS_BEFORE_INIT.mixAudioMode;
    player.playWhenInactive = OPTIONS_BEFORE_INIT.playWhenInactive;
    if (ios) {
      player.ignoreSilentSwitchMode =
        OPTIONS_BEFORE_INIT.ignoreSilentSwitchMode;
      player.allowsExternalPlayback =
        OPTIONS_BEFORE_INIT.allowsExternalPlayback;
    }
    let read = false;
    player.addEventListener('onLoad', () => {
      if (read) return;
      read = true;
      setTimeout(
        () =>
          eventLog.handle({
            type: 'optionsRead',
            mixAudioMode: player.mixAudioMode,
            playWhenInactive: player.playWhenInactive,
            ignoreSilentSwitchMode: ios ? player.ignoreSilentSwitchMode : null,
            allowsExternalPlayback: ios ? player.allowsExternalPlayback : null,
          }),
        300
      );
    });
  }

  // iOS only: elsewhere the setter logs a dev warning, which LogBox shows over the controls.
  if (scenario === 'mp4-external-screen' && Platform.OS === 'ios') {
    reportExternalScreen(player, 'default');
    try {
      player.usesExternalPlaybackWhileExternalScreenIsActive = true;
    } catch (error) {
      eventLog.log(
        `usesExternalPlaybackWhileExternalScreenIsActive threw: ${String(error)}`
      );
    }
    reportExternalScreen(player, 'read');
  }

  // The player has given up by the time it reports the error: count its requests then.
  if (
    scenario === 'error-503-retry' ||
    scenario === 'error-503-retry-offline'
  ) {
    player.addEventListener('onError', () => {
      fetch(`${FIXTURE_BASE}/__requests?token=${RETRY_TOKEN}`)
        .then((res) => res.json())
        .then(({ count }: { count: number }) =>
          eventLog.handle({ type: 'requestCount', count })
        )
        .catch((error) =>
          eventLog.log(`request count failed: ${String(error)}`)
        );
    });
  }

  // #5321: after the failed load, load a source that works into the same player. The
  // second wait lets the loader go away for the failure first.
  if (scenario === 'error-404-loader-retry') {
    let retried = false;
    player.addEventListener('onError', () => {
      if (retried) return;
      retried = true;
      setTimeout(() => {
        eventLog.log('retry: replaceSourceAsync(mp4)');
        player.replaceSourceAsync(scenarioSource('mp4')).then(
          () => player.play(),
          (error) => eventLog.log(`retry rejected: ${String(error)}`)
        );
      }, 1000);
    });
  }

  // The poster went away for the first source: load the second one.
  if (scenario === 'mp4-poster') {
    let replaced = false;
    player.addEventListener('onProgress', ({ currentTime }) => {
      if (!replaced && currentTime > PROGRESS_MARKER_SECONDS) {
        replaced = true;
        replaceSource(player, 'poster');
      }
    });
  }

  if (scenario === 'mp4-release-mid-playback') {
    let released = false;
    player.addEventListener('onProgress', ({ currentTime }) => {
      if (!released && currentTime > PROGRESS_MARKER_SECONDS) {
        released = true;
        replaceSource(player, 'null');
      }
    });
  }

  if (scenario === 'mp4-cache-manage') {
    runCacheManagement(player, eventLog.forSession());
  }

  if (
    scenario === 'hls-subs-offset' ||
    scenario === 'hls-zero-subs-offset' ||
    scenario === 'hls-subs-huge-time'
  ) {
    // Bound to this scenario: the probe below comes from a timer, and with the three scenarios in
    // one launch (smoke-hls-subs.yaml) it could otherwise land in the next one's log.
    const handle = eventLog.forSession();
    // Turn the external track on once the source is loaded, as an app does from its menu, and
    // log each cue with the position at which it arrived. After the first cue, pause at
    // SUBTITLE_PROBE_SECONDS: the cue left on screen there depends only on how the file is
    // placed on the stream's timeline, not on how late events reach JS.
    let selected = false;
    let probing = false;
    let probed = false;
    let settling: ReturnType<typeof setTimeout> | undefined;
    // While paused, the legible output does not always deliver the cue of a new position.
    // Play a moment and pause again until it does; the cue left then must hold the position.
    const nudge = (attempt: number) => {
      setTimeout(() => {
        if (probed || attempt >= SUBTITLE_PROBE_NUDGES) return;
        player.play();
        setTimeout(() => {
          player.pause();
          nudge(attempt + 1);
        }, SUBTITLE_PROBE_NUDGE_MS);
      }, SUBTITLE_PROBE_WAIT_MS);
    };
    player.addEventListener('onLoad', () => {
      if (selected) return;
      const track = player
        .getAvailableTextTracks()
        .find((candidate) => candidate.label === 'English');
      if (!track) {
        eventLog.log('external subtitle track not listed');
        return;
      }
      selected = true;
      player.selectTextTrack(track);
      eventLog.log(`selectTextTrack ${track.label}`);
    });
    let restored = false;
    player.addEventListener('onTrackChange', (track) => {
      eventLog.log(`onTrackChange ${track ? track.label : 'none'}`);
      if (track || !selected) return;
      // The app's selection is gone without the app asking for it. Recorded as a marker of its
      // own, so that choosing the track again does not hide it: on iOS it can happen when
      // playback starts and on a pause and seek. Where the cues are placed, which is what this
      // scenario checks, can only be seen with the track on.
      handle({ type: 'subtitleSelectionLost' });
      if (probing || restored) return;
      restored = true;
      setTimeout(() => {
        if (probing) return;
        const english = player
          .getAvailableTextTracks()
          .find((candidate) => candidate.label === 'English');
        if (!english) return;
        player.selectTextTrack(english);
        eventLog.log('selectTextTrack English again');
      }, SUBTITLE_RESELECT_MS);
    });
    player.addEventListener('onTextTrackDataChanged', (texts) => {
      handle({
        type: 'subtitleText',
        texts,
        currentTime: player.currentTime,
      });
      const isCue = texts.some((text) => cueInterval(text));
      if (probing) {
        // AVFoundation can deliver the cues between the old position and the new one first.
        if (settling !== undefined) clearTimeout(settling);
        if (isCue) {
          settling = setTimeout(() => {
            probed = true;
            handle({
              type: 'subtitleProbe',
              texts,
              currentTime: player.currentTime,
            });
          }, SUBTITLE_PROBE_SETTLE_MS);
        }
      } else if (isCue) {
        probing = true;
        player.pause();
        player.seekTo(SUBTITLE_PROBE_SECONDS);
        nudge(0);
      }
    });
    // On iOS a pause and a seek can make AVFoundation apply its own selection again, which
    // turns the external track off (seen with #5302). The check is about where the cue is
    // placed, so the track is chosen again once the seek is done.
    let reselected = false;
    player.addEventListener('onSeek', () => {
      if (!probing || reselected) return;
      reselected = true;
      const track = player
        .getAvailableTextTracks()
        .find((candidate) => candidate.label === 'English');
      if (track) player.selectTextTrack(track);
    });
  }

  if (scenario === 'subtitles') {
    // Select the subtitle track as soon as it is listed (on iOS the manifest's default is
    // only provisional when playback starts at once), and turn it off TEXT_OFF_DELAY_MS
    // into the second cue, from JS, so no tap has to land during playback.
    let selected = false;
    let turnedOff = false;
    player.addEventListener('onProgress', () => {
      if (selected) return;
      const track = player.getAvailableTextTracks()[0];
      if (!track) return;
      selected = true;
      player.selectTextTrack(track);
    });
    player.addEventListener('onTextTrackDataChanged', (texts) => {
      if (turnedOff || !texts.some((text) => text.startsWith('Cue B'))) return;
      turnedOff = true;
      setTimeout(() => {
        eventLog.handle({ type: 'textTrackOff' });
        player.selectTextTrack(null);
      }, TEXT_OFF_DELAY_MS);
    });
  }

  if (scenario === 'audio-tracks-replace') {
    // Replace only once the first source has loaded and listed its two tracks, and a
    // second later, so no event of the first source can arrive after the request.
    let loaded = false;
    let listed = false;
    let replaced = false;
    const replaceWhenReady = () => {
      if (!loaded || !listed || replaced) return;
      replaced = true;
      setTimeout(() => replaceSource(player, 'audio-tracks'), 1000);
    };
    player.addEventListener('onLoad', () => {
      loaded = true;
      replaceWhenReady();
    });
    player.addEventListener('onAudioTrackChange', ({ availableTracks }) => {
      if (availableTracks.length === 2) {
        listed = true;
        replaceWhenReady();
      }
    });
  }

  if (scenario === 'mp4-media-session') {
    // Looping, so the flow has all the time it needs between two media keys.
    player.loop = true;
    player.addEventListener('onLoad', () => {
      player.showNotificationControls = true;
    });
  }
  if (scenario === 'mp4-seek-events') runSeekSteps(player, SEEK_EVENTS_STEPS);
  if (scenario === 'mp4-non-finite') runNonFiniteWrites(player);
  if (scenario === 'mp4-seek-edges') runSeekSteps(player, SEEK_EDGES_STEPS);
  if (scenario === 'mp4-rate-zero') runRateZero(player);
  if (scenario === 'mp4-seek-crop') runSeekSteps(player, SEEK_CROP_STEPS);
  if (
    scenario === 'mp4-seek-before-load' ||
    scenario === 'mp4-seek-before-load-held'
  ) {
    runSeekBeforeLoad(player);
  }
  if (scenario === 'mp4-seek-newer-before-ready')
    runNewerSeekBeforeReady(player);
  if (scenario === 'mp4-loop-toggle') {
    // loop switched from JS while the clip plays: on during the first pass, off once the
    // wrap was seen (the marker is derived before this listener runs: it was added first),
    // then a timer after the final onEnd, so the flow can assert that nothing restarted.
    let phase: 'first-pass' | 'looping' | 'last-pass' | 'done' = 'first-pass';
    const setLoop = (enabled: boolean) => {
      eventLog.handle({ type: 'loopSet', enabled });
      player.loop = enabled;
    };
    player.addEventListener('onProgress', ({ currentTime }) => {
      if (phase === 'first-pass' && currentTime > PROGRESS_MARKER_SECONDS) {
        phase = 'looping';
        setLoop(true);
      } else if (
        phase === 'looping' &&
        eventLog.getMarkers().has('evt-loop-wrapped')
      ) {
        phase = 'last-pass';
        setLoop(false);
      }
    });
    player.addEventListener('onEnd', () => {
      if (phase !== 'last-pass') return;
      phase = 'done';
      setTimeout(
        () => eventLog.handle({ type: 'loopOffSettled' }),
        LOOP_OFF_SETTLE_MS
      );
    });
  }

  // hls-subtitles (#5302): play() right at the first readyToPlay, the moment at which
  // AVFoundation used to drop the manifest's default subtitle; selectedTrack is read
  // TEXT_TRACK_CHECK_MS later.
  const defaultSubtitleExpected = DEFAULT_SUBTITLE_SCENARIOS[scenario];
  if (defaultSubtitleExpected) {
    if (
      scenario === 'hls-subtitles-bg' ||
      scenario === 'hls-subtitles-example'
    ) {
      player.playInBackground = true;
      player.showNotificationControls = true;
    }
    let played = false;
    player.addEventListener('onStatusChange', (status) => {
      if (played || status !== 'readyToPlay') return;
      played = true;
      player.play();
      setTimeout(
        () =>
          eventLog.handle({
            type: 'textTrackAfterPlay',
            language: player.selectedTrack?.language ?? null,
            expected: defaultSubtitleExpected,
            label: player.selectedTrack?.label ?? null,
          }),
        TEXT_TRACK_CHECK_MS
      );
    });
  }

  if (scenario === 'mp4-seek-by') {
    // Relative seeks during playback, from JS: a tap would be deferred to the clip's end
    // on iOS. Each step waits until the previous landing was judged (eventLog), and the
    // request is logged before the call, because onSeek can arrive from inside it.
    const steps = [3, -2, -100];
    let next = 0;
    player.addEventListener('onProgress', ({ currentTime }) => {
      const by = steps[next];
      if (by === undefined || eventLog.isSeekByBusy()) return;
      if (next === 0 && currentTime <= PROGRESS_MARKER_SECONDS) return;
      next += 1;
      eventLog.handle({ type: 'seekByRequest', from: currentTime, by });
      try {
        player.seekBy(by);
      } catch (error) {
        eventLog.log(`seekBy(${by}) threw: ${String(error)}`);
      }
    });
  }

  if (scenario === 'error-then-recover') {
    // From JS and only once: the replacement must follow the failure whatever a tap would
    // do (iOS defers taps), and a second onError must not start a second replacement.
    let recovering = false;
    player.addEventListener('onError', () => {
      if (!recovering) {
        recovering = true;
        replaceSource(player, 'mp4');
      }
    });
  }

  if (scenario === 'mp4-rotated') {
    let rotation: 90 | 180 = 90;
    const report = (
      from: 'load' | 'info',
      size: { width: number; height: number; orientation: string }
    ) =>
      eventLog.handle({
        type: 'rotatedSize',
        rotation,
        from,
        width: size.width,
        height: size.height,
        orientation: size.orientation,
        unturned: Platform.OS === 'android',
      });
    player.addEventListener('onLoad', (data) => {
      report('load', data);
      player.source
        .getAssetInformationAsync()
        .then((info) => {
          report('info', info);
          if (rotation === 180) return;
          rotation = 180;
          return player.replaceSourceAsync(ROTATED_180_SOURCE);
        })
        .catch((error) => eventLog.log(`rotated failed: ${String(error)}`));
    });
  }

  if (scenario === 'mp4-replace-fails') {
    // The replacement fails before its player item exists (iOS). play() right after the
    // failure must not move the status either; the good source follows once the status was
    // read (reportStatusSettled).
    let step: 'playing' | 'failing' | 'recovering' = 'playing';
    player.addEventListener('onProgress', ({ currentTime }) => {
      if (step !== 'playing' || currentTime <= PROGRESS_MARKER_SECONDS) return;
      step = 'failing';
      player
        .replaceSourceAsync(SCENARIO_SOURCES['mp4-subs-main-404'])
        .catch(() => {
          // Surfaced by the onError listener.
        });
    });
    player.addEventListener('onError', () => {
      if (step !== 'failing') return;
      step = 'recovering';
      player.play();
      setTimeout(() => replaceSource(player, 'mp4'), 2 * STATUS_SETTLE_MS);
    });
  }

  if (scenario === 'mp4-required') {
    player.addEventListener('onLoad', () => {
      player.source.getAssetInformationAsync().then(
        ({ width, height, duration, fileSize }) =>
          eventLog.handle({
            type: 'assetInformation',
            width,
            height,
            duration,
            fileSize,
          }),
        (error) => eventLog.log(`info failed: ${String(error)}`)
      );
    });
  }

  if (scenario === 'mp4-info-while-loading') {
    // The setup callback runs when the load starts, so this is asked for in the middle of it.
    player.source.getAssetInformationAsync().then(
      ({ width, height, duration, fileSize }) =>
        eventLog.handle({
          type: 'assetInformation',
          width,
          height,
          duration,
          fileSize,
        }),
      (error) => eventLog.log(`info failed: ${String(error)}`)
    );
    return;
  }

  if (scenario === 'mp4-background-loading') {
    // play() while the load is held; the hold ends when the app goes to the background, so the
    // load always ends there. Soon after that: Android 15 cuts the network of such an app.
    let left = false;
    let loadedAt: number | undefined;
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'background' && !left) {
        left = true;
        fetch(`${FIXTURE_BASE}/__release?holdId=${BACKGROUND_HOLD_ID}`).catch(
          () => eventLog.log('release failed')
        );
      }
      if (state === 'active' && left) {
        appState.remove();
        // Reported on return, and only after a stay that was long enough to see the video move.
        if (loadedAt !== undefined && Date.now() - loadedAt >= BACKGROUND_MS) {
          eventLog.handle({ type: 'loadInBackground' });
        }
      }
    });
    player.addEventListener('onLoad', () => {
      if (AppState.currentState === 'background') loadedAt = Date.now();
    });
    player.addEventListener('onProgress', ({ currentTime }) => {
      if (AppState.currentState === 'background' && currentTime > 0.5) {
        eventLog.handle({ type: 'progressInBackground', currentTime });
      }
    });
    player.initialize().catch(() => {
      // Surfaced by the onError listener.
    });
    player.play();
    return;
  }

  // iOS only: there the size of an HLS source is read from its master playlist.
  if (
    (scenario === 'video-tracks' || scenario === 'hls-no-resolution') &&
    Platform.OS === 'ios'
  ) {
    player.addEventListener('onLoad', () => {
      player.source.getAssetInformationAsync().then(
        ({ width, height, duration }) =>
          eventLog.handle({
            type: 'assetInformation',
            width,
            height,
            duration,
          }),
        (error) => eventLog.log(`info failed: ${String(error)}`)
      );
    });
  }

  if (scenario === 'mp4-replace-while-loading') {
    // Not awaited: the replacement has to find this load in flight (the fixture server
    // holds the clip back, see fixtures.ts). A superseded load only rejects; it is not a
    // failure, so onError must stay silent.
    player.initialize().then(
      () => eventLog.handle({ type: 'supersededLoad', outcome: 'resolved' }),
      () => eventLog.handle({ type: 'supersededLoad', outcome: 'rejected' })
    );
    replaceSource(player, 'hls');
    return;
  }

  // hls-subtitles-text (#5303): the English subtitle selected explicitly once the source has
  // loaded, and play() a second later, so the text events do not depend on the default
  // selection surviving an immediate play() (#5302).
  if (scenario === 'hls-subtitles-text') {
    let started = false;
    player.addEventListener('onLoad', () => {
      if (started) return;
      started = true;
      const english = player
        .getAvailableTextTracks()
        .find((track) => track.language?.startsWith(SUBTITLE_LANGUAGE));
      eventLog.log(`text tracks: ${english ? english.id : 'no English track'}`);
      if (english) player.selectTextTrack(english);
      setTimeout(() => player.play(), 1000);
    });
  }

  if (
    BACKGROUND_SCENARIOS.includes(scenario) ||
    scenario === 'mp4-bg-app-pause'
  ) {
    player.loop = true;
    player.playInBackground = scenario.endsWith('-play');
  }

  if (scenario === 'mp4-settings-replace') runSettingsReplace(player);
  if (scenario === 'hls-cmcd') runCmcd(player);
  if (scenario === 'timed-metadata') runTimedMetadata(player);

  const limitHeight = LIMIT_HEIGHTS[scenario];
  if (limitHeight !== undefined) runQualityLimit(scenario, limitHeight, player);

  const start = () =>
    scenario === 'mp4-preload'
      ? player.preload()
      : defaultSubtitleExpected ||
          scenario === 'hls-subtitles-text' ||
          // Reads the position the seek left: on Android initialize() resolves after onLoad,
          // and a play() then would undo the pause there and move it on.
          scenario === 'mp4-seek-newer-before-ready'
        ? player.initialize()
        : player.initialize().then(() => player.play());

  if (scenario === 'mp4-headers' || scenario === 'hls-headers') {
    // The server starts counting this source's requests before the first one is sent.
    const prefix = scenario === 'hls-headers' ? 'hls/' : 'short.mp4';
    player.addEventListener('onEnd', () =>
      setTimeout(() => reportHeaderStats(scenario === 'hls-headers'), 300)
    );
    fetch(
      `${FIXTURE_BASE}/__header-watch?token=${HEADER_TOKEN}&prefix=${prefix}`
    )
      .catch((error) => eventLog.log(`header watch failed: ${String(error)}`))
      .then(start)
      .catch(() => {
        // Surfaced by the onError listener.
      });
    return;
  }

  if (scenario === 'mp4-surface-type') {
    // After the view has its texture surface: an app that loads on a press does that too.
    setTimeout(() => {
      start().catch(() => {
        // Surfaced by the onError listener.
      });
    }, SURFACE_STEP_MS);
    return;
  }

  start().catch(() => {
    // Surfaced by the onError listener.
  });
}

/** hls-cmcd: 1.5 s into each source, what the fixture server saw of it, then the next one. */
function runCmcd(player: VideoPlayer) {
  let phase: CmcdPhase | 'done' = 'query';
  let busy = false;
  const next = {
    query: { phase: 'header', source: CMCD_HEADER_SOURCE },
    header: { phase: 'none', source: CMCD_NONE_SOURCE },
    none: null,
  } as const;
  player.addEventListener('onProgress', ({ currentTime }) => {
    if (busy || phase === 'done' || currentTime < 1.5) return;
    busy = true;
    const current = phase;
    const step = next[current];
    fetch(`${FIXTURE_BASE}/__cmcd?token=${CMCD_TOKENS[current]}`)
      .then((res) => res.json())
      .then((seen) => {
        eventLog.handle({ type: 'cmcd', phase: current, ...seen });
        phase = step?.phase ?? 'done';
        return step ? player.replaceSourceAsync(step.source) : undefined;
      })
      .then(() => {
        busy = false;
        player.play();
      })
      .catch((error) => eventLog.log(`cmcd failed: ${String(error)}`));
  });
}

/**
 * timed-metadata: the clip plays twice (loop), is sought over the first two tags, and is then
 * replaced by a clip without metadata, which plays past the times of all tags. Each part ends
 * with a check of the onTimedMetadata events it had.
 */
const METADATA_CHECK_SECONDS = 6.5;
function runTimedMetadata(player: VideoPlayer) {
  const handle = eventLog.forSession();
  let part: MetadataPart | null = 'first-pass';
  let last = 0;
  const next = (to: MetadataPart | null) => {
    part = to;
    handle({ type: 'timedMetadataPart', part: to });
    // A wrong part ends the scenario: its line, with what came, stays the last one on screen,
    // where the failed-flow log reads it.
    if (eventLog.getMarkers().has('evt-metadata-wrong')) {
      part = null;
      player.pause();
    }
  };
  next(part);
  player.loop = true;
  player.addEventListener('onTimedMetadata', ({ metadata }) =>
    handle({ type: 'timedMetadata', position: player.currentTime, metadata })
  );
  player.addEventListener('onProgress', ({ currentTime }) => {
    const wrapped = currentTime < last - METADATA_SEEK_TO_SECONDS;
    last = currentTime;
    if (part === 'first-pass' && wrapped) next('loop');
    else if (part === 'loop' && wrapped) {
      next('seek');
      player.seekTo(METADATA_SEEK_TO_SECONDS);
    } else if (currentTime > METADATA_CHECK_SECONDS && part === 'seek') {
      next(null);
      const sub = player.addEventListener('onLoad', () => {
        sub.remove();
        next('none-after-replace');
      });
      last = 0;
      replaceSource(player, 'mp4');
    } else if (
      currentTime > METADATA_CHECK_SECONDS &&
      part === 'none-after-replace'
    ) {
      next(null);
    }
  });
}

// The highest rendition of hls-quality within the scenario's limit.
const LIMIT_HEIGHTS: Partial<Record<ScenarioName, number>> = {
  'hls-max-resolution': 180,
  'hls-peak-bitrate': 90,
  'hls-limit-replace': 180,
};

// What the fixture server was asked for by one load (LIMIT_TOKENS).
function reportLimitRequests(phase: LimitPhase, maxHeight: number) {
  return fetch(`${FIXTURE_BASE}/__paths?token=${LIMIT_TOKENS[phase]}`)
    .then((res) => res.json())
    .then((paths: Record<string, number>) => {
      const count = (rendition: string) =>
        Object.entries(paths).reduce(
          (sum, [path, n]) =>
            path.startsWith(`/hls-quality/${rendition}_`) ? sum + n : sum,
          0
        );
      eventLog.handle({
        type: 'limitRequests',
        phase,
        maxHeight,
        segments: [count('v0'), count('v1'), count('v2')],
      });
    })
    .catch((error) => eventLog.log(`limit requests failed: ${String(error)}`));
}

/**
 * The limits in bufferConfig. A load is judged at its end. hls-limit-replace plays without a
 * limit for 1.5 s, replaces the source with one that has a limit, plays it to its end, and
 * replaces it with one without again.
 */
function runQualityLimit(
  scenario: ScenarioName,
  maxHeight: number,
  player: VideoPlayer
) {
  let phase: LimitPhase = scenario === 'hls-limit-replace' ? 'open' : 'limited';
  const enter = (next: LimitPhase) => {
    phase = next;
    eventLog.handle({
      type: 'limitPhase',
      maxHeight: next === 'limited' ? maxHeight : null,
    });
  };
  enter(phase);
  let replacing = false;
  const replace = (next: LimitPhase, source: VideoConfig) => {
    if (replacing) return;
    replacing = true;
    reportLimitRequests(phase, maxHeight)
      .then(() => {
        enter(next);
        return player.replaceSourceAsync(source);
      })
      .then(
        () => {
          replacing = false;
          player.play();
        },
        (error) => eventLog.log(`replace failed: ${String(error)}`)
      );
  };
  player.addEventListener('onProgress', ({ currentTime }) => {
    if (phase === 'open' && currentTime > 1.5) {
      replace('limited', LIMITED_SOURCE);
    }
  });
  player.addEventListener('onEnd', () => {
    if (scenario === 'hls-limit-replace' && phase === 'limited') {
      replace('lifted', LIFTED_SOURCE);
    } else if (phase !== 'open') {
      reportLimitRequests(phase, maxHeight);
    }
  });
}

function reportHeaderStats(expectSegments: boolean) {
  fetch(`${FIXTURE_BASE}/__header-stats?token=${HEADER_TOKEN}`)
    .then((res) => res.json())
    .then(
      (stats: {
        total: number;
        withHeader: number;
        segments: number;
        segmentsWithHeader: number;
      }) => eventLog.handle({ type: 'headerStats', ...stats, expectSegments })
    )
    .catch((error) => eventLog.log(`header stats failed: ${String(error)}`));
}

/**
 * mp4-settings-replace: rate, muted, volume and loop are set on the first progress of the
 * first clip, then the source is replaced from JS. Not in onLoad: on the iOS 18.1 simulator
 * AVPlayer's clock sometimes never starts when the rate changes a few milliseconds after
 * playback starts (plain AVPlayer does the same), and this scenario is not about that.
 * The settings are read once the replacement has loaded, and before anything calls play()
 * again, so only the replacement can have changed them. Never before it has loaded: the first
 * clip still has the settings, so an early read would pass even if the replacement drops them.
 */
function runSettingsReplace(player: VideoPlayer) {
  let stage: 'first' | 'set' | 'replacing' | 'read' = 'first';
  const read = () => {
    if (stage !== 'replacing') return;
    stage = 'read';
    const { rate, muted, loop } = player;
    // Android has no mute of its own: while muted its volume reads 0. Unmuted, it must be
    // the volume set before the replacement, as on iOS.
    player.muted = false;
    eventLog.handle({
      type: 'settingsRead',
      rate,
      muted,
      volume: player.volume,
      loop,
    });
    player.play();
  };
  player.addEventListener('onLoad', () => {
    if (stage === 'replacing') setTimeout(read, 300);
  });
  player.addEventListener('onProgress', ({ currentTime }) => {
    if (stage === 'first' && currentTime > 0) {
      stage = 'set';
      player.rate = SETTINGS_FOR_REPLACE.rate;
      // Volume first: on Android, setting it on a muted player unmutes the player.
      player.volume = SETTINGS_FOR_REPLACE.volume;
      player.muted = SETTINGS_FOR_REPLACE.muted;
      player.loop = SETTINGS_FOR_REPLACE.loop;
      return;
    }
    if (stage !== 'set' || currentTime < 1.5) return;
    stage = 'replacing';
    eventLog.handle({
      type: 'replaceSource',
      phase: 'requested',
      source: 'hls',
    });
    player.replaceSourceAsync(scenarioSource('hls')).then(
      () =>
        eventLog.handle({
          type: 'replaceSource',
          phase: 'resolved',
          source: 'hls',
        }),
      () =>
        eventLog.handle({
          type: 'replaceSource',
          phase: 'rejected',
          source: 'hls',
        })
    );
    setTimeout(() => {
      if (stage === 'replacing') {
        eventLog.log(
          'settings not read yet: the replacement has not loaded after 5 s'
        );
      }
    }, 5000);
  });
}

// How long mp4-cache-manage waits after the replacement that frees the cached file: the
// previous source's asset (iOS) or data source (Android) goes away just after it.
const CACHE_FREE_SETTLE_MS = 1500;

/**
 * mp4-cache-manage: the cache functions, called from JS in a fixed order with no taps. Each
 * step starts once the clip has played to its end with shouldCache (so the whole file is on
 * disk), and once a source without the cache has replaced it, so no player holds the file:
 * files in use are kept by design. Steps: the size is above 0; removeFromVideoCacheAsync()
 * removes the file; after another play clearVideoCacheAsync() empties the cache; then the
 * clip plays again and a second cached file after it, and a limit of three quarters of the
 * size trims the older file and keeps the newer one. Every result goes to the log as a
 * 'cache' event, and eventLog derives the markers.
 */
function runCacheManagement(
  player: VideoPlayer,
  handle: (event: PlayerEvent) => void
) {
  const cached = SCENARIO_SOURCES['mp4-cache-manage'];
  let onEnd: (() => void) | null = null;
  player.addEventListener('onEnd', () => onEnd?.());
  const ended = () =>
    new Promise<void>((resolve) => {
      onEnd = () => {
        onEnd = null;
        resolve();
      };
    });
  const playAgain = async (source = cached) => {
    const end = ended();
    await player.replaceSourceAsync(source);
    player.play();
    await end;
  };
  const free = async () => {
    await player.replaceSourceAsync(CACHE_FREE_SOURCE);
    await new Promise<void>((resolve) =>
      setTimeout(resolve, CACHE_FREE_SETTLE_MS)
    );
  };

  (async () => {
    await ended();
    handle({
      type: 'cache',
      step: 'filled',
      size: await getVideoCacheSizeAsync(),
    });

    await free();
    const removed = await removeFromVideoCacheAsync(cached);
    handle({
      type: 'cache',
      step: 'removed',
      removed,
      size: await getVideoCacheSizeAsync(),
    });

    await playAgain();
    await free();
    await clearVideoCacheAsync();
    handle({
      type: 'cache',
      step: 'cleared',
      size: await getVideoCacheSizeAsync(),
    });

    await playAgain();
    await playAgain(CACHE_NEWER_SOURCE);
    await free();
    // Two files of the same size: three quarters of both fits the newer one only.
    const sizeBefore = await getVideoCacheSizeAsync();
    const bytes = Math.floor((sizeBefore * 3) / 4);
    await setVideoCacheSizeAsync(bytes);
    const size = await getVideoCacheSizeAsync();
    // Read after the size: removing changes it. false = the trim already removed it.
    const olderLeft = await removeFromVideoCacheAsync(cached);
    handle({
      type: 'cache',
      step: 'limited',
      sizeBefore,
      bytes,
      size,
      olderLeft,
    });
  })().catch((error) =>
    handle({ type: 'cacheFailed', message: String(error) })
  );
}

// mp4-required: a require()d asset is a resource of the app on Android, as in a release build,
// because the bundle is embedded; its uri is then the name of that resource.
const REQUIRED_SOURCE: VideoConfig = {
  uri: require('../../../e2e/fixtures/media/short.mp4'),
  initializeOnCreation: false,
};

// mp4-background-loading: how long the app has to stay away after the load ended there.
const BACKGROUND_MS = 2000;

type BufferConfig = NonNullable<VideoConfig['bufferConfig']>;

// mp4-buffer-config: each on a player of its own, created and released at once.
const PARTIAL_BUFFER_CONFIGS: BufferConfig[] = [
  { maxBufferMs: 3000 },
  { minBufferMs: 1500 },
  { bufferForPlaybackAfterRebufferMs: 6000 },
  { minBufferMs: NaN, backBufferDurationMs: -1 },
  { minBufferMs: 15000, bufferingStrategy: 'dependingOnMemory' },
];

function bufferConfigFailures(): string[] {
  const failures: string[] = [];
  const create = (bufferConfig: BufferConfig) =>
    new VideoPlayerClass({
      ...SCENARIO_SOURCES.mp4,
      initializeOnCreation: true,
      bufferConfig,
    }).release();
  for (const config of PARTIAL_BUFFER_CONFIGS) {
    try {
      create(config);
    } catch (error) {
      failures.push(`${JSON.stringify(config)} threw ${String(error)}`);
    }
  }
  try {
    create({ minBufferMs: 20000, maxBufferMs: 10000 });
    failures.push('a minimum over the maximum was taken');
  } catch (error) {
    const { code } = error as { code?: string };
    if (code !== 'player/invalid-buffer-config') failures.push(String(error));
  }
  return failures;
}

const SEEK_STEP_MS = 1200;

/**
 * mp4-non-finite: once the clip has played past 2 s, NaN goes to rate, volume, seekTo and
 * seekBy. The player must ignore all four (Android used to crash on the rate, iOS moved to
 * 0 on the seek): 1 s later it is further on, at rate 1 and volume 1.
 */
function runNonFiniteWrites(player: VideoPlayer) {
  let done = false;
  player.addEventListener('onProgress', ({ currentTime }) => {
    if (done || currentTime <= 2) return;
    done = true;
    const before = player.currentTime;
    player.rate = NaN;
    player.volume = NaN;
    player.seekTo(NaN);
    player.seekBy(NaN);
    setTimeout(
      () =>
        eventLog.handle({
          type: 'nonFiniteCheck',
          before,
          after: player.currentTime,
          rate: player.rate,
          volume: player.volume,
        }),
      1000
    );
  });
}

/**
 * mp4-rate-zero: once the clip has played past PROGRESS_MARKER_SECONDS at RATE_ZERO_BEFORE,
 * rate 0 must pause it and play() must start it again at that rate. The position is read
 * after the pause, RATE_ZERO_STEP_MS later (it stands) and RATE_ZERO_STEP_MS after play().
 */
function runRateZero(player: VideoPlayer) {
  let started = false;
  player.addEventListener('onProgress', ({ currentTime }) => {
    if (started || currentTime <= PROGRESS_MARKER_SECONDS) return;
    started = true;
    player.rate = RATE_ZERO_BEFORE;
    const steps: number[] = [];
    const read = () => steps.push(player.currentTime);
    const wait = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));
    (async () => {
      await wait(500);
      player.rate = 0;
      await wait(500);
      read();
      await wait(RATE_ZERO_STEP_MS);
      read();
      player.play();
      await wait(RATE_ZERO_STEP_MS);
      read();
      eventLog.handle({
        type: 'rateZeroCheck',
        paused: steps[0]!,
        held: steps[1]!,
        resumed: steps[2]!,
        rate: player.rate,
      });
    })();
  });
}
const SEEK_READ_AFTER_MS = 700;
// A seek made before onLoad reports once it is done, which a slow machine can take longer
// than SEEK_READ_AFTER_MS after onLoad. A missing onSeek still fails, after this long.
const SEEK_EVENT_TIMEOUT_MS = 10_000;
const SEEK_EVENT_POLL_MS = 100;

/**
 * mp4-seek-events: once the clip has loaded and played a second, it is paused and sought
 * from JS, one step every SEEK_STEP_MS. Each step is judged on the onSeek it produced and on
 * the position SEEK_READ_AFTER_MS later. Past the end and before the start the expected time
 * is the clip's end and 0.
 */
type SeekStep = [
  string,
  (player: VideoPlayer) => void,
  (player: VideoPlayer) => number,
];

// mp4-seek-events: inside the clip, then past the end and before the start.
const SEEK_EVENTS_STEPS: SeekStep[] = [
  ['seekTo(3)', (p) => p.seekTo(3), () => 3],
  ['seekBy(2)', (p) => p.seekBy(2), () => 5],
  ['seekBy(-1)', (p) => p.seekBy(-1), () => 4],
  ['seekTo(100)', (p) => p.seekTo(100), (p) => p.duration],
  ['seekTo(-5)', (p) => p.seekTo(-5), () => 0],
];

// mp4-seek-edges: the limits reached by other routes: Infinity, a seekBy far past either end,
// and the currentTime setter, which seekTo goes through on iOS but not on Android.
const SEEK_EDGES_STEPS: SeekStep[] = [
  ['seekTo(Infinity)', (p) => p.seekTo(Infinity), (p) => p.duration],
  ['seekTo(2)', (p) => p.seekTo(2), () => 2],
  ['seekBy(1000)', (p) => p.seekBy(1000), (p) => p.duration],
  ['seekBy(-1000)', (p) => p.seekBy(-1000), () => 0],
  ['currentTime = 100', (p) => (p.currentTime = 100), (p) => p.duration],
  ['currentTime = -5', (p) => (p.currentTime = -5), () => 0],
];

// mp4-seek-crop: cropStart 2000, cropEnd 5000, so the clip is 3 s long and time counts from
// cropStart: past the end stops at cropEnd (3), before the start at cropStart (0).
const SEEK_CROP_STEPS: SeekStep[] = [
  ['seekTo(1)', (p) => p.seekTo(1), () => 1],
  ['seekTo(100)', (p) => p.seekTo(100), () => 3],
  ['seekBy(-10)', (p) => p.seekBy(-10), () => 0],
  ['seekTo(Infinity)', (p) => p.seekTo(Infinity), () => 3],
];

/**
 * mp4-seek-before-load: seekTo(100) right after the load starts, before onLoad. Judged after
 * onLoad: the position and the last onSeek must be the end of the clip.
 */
function runSeekBeforeLoad(player: VideoPlayer) {
  let lastSeek: number | null = null;
  player.addEventListener('onSeek', (time) => {
    lastSeek = time;
  });
  // Past the end: before onLoad the duration is not known yet, so only the player can
  // tell where this seek lands (#5315).
  setTimeout(() => player.seekTo(100), 0);
  let checked = false;
  player.addEventListener('onLoad', () => {
    if (checked) return;
    checked = true;
    const giveUpAt = Date.now() + SEEK_EVENT_TIMEOUT_MS;
    const check = () => {
      if (lastSeek === null && Date.now() < giveUpAt) {
        setTimeout(check, SEEK_EVENT_POLL_MS);
        return;
      }
      player.pause();
      eventLog.handle({
        type: 'seekCheck',
        label: 'seekTo(100) before onLoad',
        eventTime: lastSeek,
        position: player.currentTime,
        expected: player.duration,
      });
      eventLog.handle({ type: 'seekChecksDone' });
    };
    setTimeout(check, SEEK_READ_AFTER_MS);
  });
}

function runSeekSteps(player: VideoPlayer, steps: SeekStep[]) {
  let lastSeek: number | null = null;
  player.addEventListener('onSeek', (time) => {
    lastSeek = time;
  });
  let started = false;
  player.addEventListener('onLoad', () => {
    if (started) return;
    started = true;
    setTimeout(() => player.pause(), 1000);
    steps.forEach(([label, run, expected], index) => {
      const at = 1500 + index * SEEK_STEP_MS;
      setTimeout(() => {
        lastSeek = null;
        run(player);
      }, at);
      setTimeout(
        () =>
          eventLog.handle({
            type: 'seekCheck',
            label,
            eventTime: lastSeek,
            position: player.currentTime,
            expected: expected(player),
          }),
        at + SEEK_READ_AFTER_MS
      );
    });
    setTimeout(
      () => eventLog.handle({ type: 'seekChecksDone' }),
      1500 + steps.length * SEEK_STEP_MS
    );
  });
}

/**
 * mp4-seek-newer-before-ready: the file is held, so seekTo(100) comes before the player has
 * an item and waits for it. seekTo(2) follows once the item exists (status loading), before
 * it is ready. The newer seek must win: position and last onSeek 2, not the clip's end.
 * On Android onStatusChange('loading') can come before the timer of seekTo(100): it is then
 * sent first there, so the order is always 100, then 2.
 */
function runNewerSeekBeforeReady(player: VideoPlayer) {
  let lastSeek: number | null = null;
  player.addEventListener('onSeek', (time) => {
    lastSeek = time;
  });
  let olderSent = false;
  const sendOlder = () => {
    if (olderSent) return;
    olderSent = true;
    player.seekTo(100);
  };
  setTimeout(sendOlder, 0);
  let newerSent = false;
  player.addEventListener('onStatusChange', (status) => {
    if (status !== 'loading' || newerSent) return;
    newerSent = true;
    sendOlder();
    player.seekTo(2);
  });
  let checked = false;
  player.addEventListener('onLoad', () => {
    if (checked) return;
    checked = true;
    // Not started (see start()): the position read later is where the seek left it
    player.pause();
    setTimeout(() => {
      eventLog.handle({
        type: 'seekCheck',
        label: 'seekTo(100), then seekTo(2) before ready',
        eventTime: lastSeek,
        position: player.currentTime,
        expected: 2,
      });
      eventLog.handle({ type: 'seekChecksDone' });
    }, SEEK_READ_AFTER_MS);
  });
}

/**
 * mp4-fullscreen-rotate: the app pattern from #5152. Turning the device to landscape calls
 * enterFullscreen() through the VideoView ref, turning it back to portrait calls
 * exitFullscreen(), both from JS. On Android both ran on the JS thread, and the exit
 * touched the view hierarchy and threw CalledFromWrongThreadException (a red screen in
 * debug, a crash in release) from the second rotation on. The calls are caught and
 * reported as evt-fullscreen-call-failed, so the flow can assert on it.
 */
function useFullscreenFollowsRotation(
  enabled: boolean,
  view: React.RefObject<VideoViewRef | null>
) {
  const { width, height } = useWindowDimensions();
  const entered = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const call = (name: 'enterFullscreen' | 'exitFullscreen') => {
      try {
        view.current?.[name]();
      } catch (e) {
        eventLog.handle({
          type: 'fullscreenCallFailed',
          call: name,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    };
    if (width > height) {
      entered.current = true;
      call('enterFullscreen');
    } else if (entered.current) {
      entered.current = false;
      call('exitFullscreen');
    }
  }, [enabled, view, width, height]);
}

const FULLSCREEN_LANDSCAPE_HOLD_MS = 12000;

/**
 * mp4-fullscreen-landscape (#5286): fullscreenOrientation="landscape" with
 * fullscreenAutorotate={false}. Fullscreen opens from JS once the clip has loaded (the
 * device stays upright) and closes FULLSCREEN_LANDSCAPE_HOLD_MS later, so the flow only
 * turns the device in between. The window's shape goes to the log on every change of its
 * size or of the fullscreen state, and the markers judge it (eventLog.ts).
 */
function useFullscreenLandscape(
  enabled: boolean,
  player: VideoPlayer,
  view: React.RefObject<VideoViewRef | null>,
  fullscreen: boolean
) {
  const { width, height } = useWindowDimensions();
  useEffect(() => {
    if (!enabled) return;
    eventLog.handle({
      type: 'windowOrientation',
      landscape: width > height,
      fullscreen,
    });
  }, [enabled, width, height, fullscreen]);
  useEffect(() => {
    if (!enabled) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const call = (name: 'enterFullscreen' | 'exitFullscreen') => {
      try {
        view.current?.[name]();
      } catch (e) {
        eventLog.handle({
          type: 'fullscreenCallFailed',
          call: name,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    };
    let entered = false;
    const subscription = player.addEventListener('onLoad', () => {
      if (entered) return;
      entered = true;
      timers.push(setTimeout(() => call('enterFullscreen'), 500));
      timers.push(
        setTimeout(
          () => call('exitFullscreen'),
          500 + FULLSCREEN_LANDSCAPE_HOLD_MS
        )
      );
    });
    return () => {
      subscription.remove();
      timers.forEach(clearTimeout);
    };
  }, [enabled, player, view]);
}

/**
 * mp4-fullscreen-cycle: an app with its own fullscreen button. enterFullscreen() and
 * exitFullscreen() are called twice each through the VideoView ref, 3 s apart, starting
 * with the first onLoad. No taps: the screen is covered while fullscreen is shown, and iOS
 * would hold a tap back until playback stops. On iOS 18 the first exit was never
 * reported and the second entry was dropped; before that it showed a black screen.
 * A third round calls both back to back, like an effect that enters on mount and exits in
 * its cleanup. On Android the exit missed the fragment the entry had not added yet, and
 * fullscreen opened afterwards and stayed over the app.
 */
const FULLSCREEN_CYCLE_STEP_MS = 3000;
function useFullscreenCycle(
  enabled: boolean,
  player: VideoPlayer,
  view: React.RefObject<VideoViewRef | null>
) {
  useEffect(() => {
    if (!enabled) return;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const calls = [
      'enterFullscreen',
      'exitFullscreen',
      'enterFullscreen',
      'exitFullscreen',
    ] as const;
    const call = (name: (typeof calls)[number]) => {
      eventLog.log(`call ${name}`);
      try {
        view.current?.[name]();
      } catch (e) {
        eventLog.handle({
          type: 'fullscreenCallFailed',
          call: name,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    };
    const sub = player.addEventListener('onLoad', () => {
      if (timers.length > 0) return;
      player.loop = true;
      timers = calls.map((name, index) =>
        setTimeout(() => call(name), (index + 1) * FULLSCREEN_CYCLE_STEP_MS)
      );
      const quick = (calls.length + 1) * FULLSCREEN_CYCLE_STEP_MS;
      timers.push(
        setTimeout(() => {
          call('enterFullscreen');
          call('exitFullscreen');
        }, quick),
        setTimeout(
          () => eventLog.handle({ type: 'fullscreenQuickPairSettled' }),
          quick + FULLSCREEN_CYCLE_STEP_MS
        )
      );
    });
    return () => {
      sub.remove();
      timers.forEach(clearTimeout);
    };
  }, [enabled, player, view]);
}

/**
 * mp4-surface-type (Android): the view starts with a texture view, and surfaceType makes it
 * a surface view while the clip plays; a source that is loaded after that has to show its
 * first frame too. Each change makes a new native view for the same player.
 */
const SURFACE_STEP_MS = 2000;
function useSurfaceType(enabled: boolean, player: VideoPlayer) {
  const [surfaceType, setSurfaceType] = useState<'texture' | 'surface'>(
    'texture'
  );
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = player.addEventListener('onReadyToDisplay', () => {
      if (timer) return;
      timer = setTimeout(() => {
        setSurfaceType('surface');
        timer = setTimeout(() => {
          eventLog.handle({ type: 'surfaceSwitched' });
          replaceSource(player, 'mp4');
        }, SURFACE_STEP_MS);
      }, SURFACE_STEP_MS);
    });
    return () => {
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, player]);
  return enabled ? surfaceType : undefined;
}

/**
 * mp4-surface-type-fullscreen (Android): fullscreen opens, surfaceType changes while it is open,
 * and a new source loads there. Its first frame has to be drawn while fullscreen is still open:
 * the PlayerView that fullscreen shows has to keep the player. Fullscreen closes after that frame,
 * or after SURFACE_FULLSCREEN_FRAME_MS without it.
 */
const SURFACE_FULLSCREEN_FRAME_MS = 10000;
function useSurfaceTypeInFullscreen(
  enabled: boolean,
  player: VideoPlayer,
  view: React.RefObject<VideoViewRef | null>
) {
  const [surfaceType, setSurfaceType] = useState<'texture' | 'surface'>(
    'surface'
  );
  useEffect(() => {
    if (!enabled) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let step: 'start' | 'fullscreen' | 'loading' | 'done' = 'start';
    const exit = () => {
      step = 'done';
      eventLog.log('call exitFullscreen');
      view.current?.exitFullscreen();
    };
    const sub = player.addEventListener('onReadyToDisplay', () => {
      if (step === 'loading') {
        eventLog.handle({ type: 'surfaceFullscreenFrame', inFullscreen: true });
        exit();
        return;
      }
      if (step !== 'start') return;
      step = 'fullscreen';
      timers.push(
        setTimeout(() => {
          eventLog.log('call enterFullscreen');
          view.current?.enterFullscreen();
        }, SURFACE_STEP_MS),
        setTimeout(() => setSurfaceType('texture'), 2 * SURFACE_STEP_MS),
        setTimeout(() => {
          eventLog.handle({ type: 'surfaceSwitched' });
          step = 'loading';
          replaceSource(player, 'mp4');
        }, 3 * SURFACE_STEP_MS),
        setTimeout(
          () => {
            if (step !== 'loading') return;
            eventLog.handle({
              type: 'surfaceFullscreenFrame',
              inFullscreen: false,
            });
            exit();
          },
          3 * SURFACE_STEP_MS + SURFACE_FULLSCREEN_FRAME_MS
        )
      );
    });
    return () => {
      sub.remove();
      timers.forEach(clearTimeout);
    };
  }, [enabled, player, view]);
  return enabled ? surfaceType : undefined;
}

// mp4-resize-modes: every other mode, then back to the one the screen starts with, one
// per second of playback.
const RESIZE_STEPS: readonly { mode: ResizeMode; after: number }[] = [
  { mode: 'cover', after: 1 },
  { mode: 'stretch', after: 2 },
  { mode: 'none', after: 3 },
  { mode: 'contain', after: 4 },
];

/**
 * The resizeMode for VideoView. On mp4-resize-modes it changes while the clip plays,
 * driven by playback position rather than by taps (iOS defers taps during playback). Each
 * change is logged with the position that triggered it, so the flow can assert that
 * playback went on afterwards and that nothing reloaded.
 */
function useResizeMode(enabled: boolean, player: VideoPlayer): ResizeMode {
  const [mode, setMode] = useState<ResizeMode>('contain');
  useEffect(() => {
    if (!enabled) return;
    let next = 0;
    const subscription = player.addEventListener(
      'onProgress',
      ({ currentTime }) => {
        const step = RESIZE_STEPS[next];
        if (step === undefined || currentTime <= step.after) return;
        next += 1;
        eventLog.handle({
          type: 'resizeMode',
          mode: step.mode,
          at: currentTime,
        });
        setMode(step.mode);
      }
    );
    return () => {
      try {
        subscription.remove();
      } catch {
        // The player was released first (the screen is going away): nothing to remove.
      }
    };
  }, [enabled, player]);
  return mode;
}

// The library keeps a released player's native object for 5 s (VideoPlayer.ts, __destroy);
// after that every method throws `player/released`. The call is made past that window, so
// what it does is defined by JS alone and is the same on every platform.
const RELEASED_CALL_DELAY_MS = 5500;

const errorCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'unknown';

/**
 * mp4-release-reuse: once the scenario's player has played past PROGRESS_MARKER_SECONDS it
 * is released with release(), and a new VideoPlayer for the same clip takes its place on
 * the view. Returns the player to show. The second player is released when the screen goes
 * away, so it cannot play on under the next scenario.
 */
function useReleaseAndReuse(enabled: boolean, first: VideoPlayer): VideoPlayer {
  const [second, setSecond] = useState<VideoPlayer | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let created: VideoPlayer | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = first.addEventListener(
      'onProgress',
      ({ currentTime }) => {
        if (created !== null || currentTime <= PROGRESS_MARKER_SECONDS) return;
        // Done with the first player: stop listening before releasing it.
        subscription.remove();
        first.release();
        eventLog.log('release()');
        timer = setTimeout(() => {
          try {
            first.play();
            eventLog.handle({ type: 'releasedCall', code: null });
          } catch (error) {
            eventLog.handle({ type: 'releasedCall', code: errorCode(error) });
          }
        }, RELEASED_CALL_DELAY_MS);

        const player = new VideoPlayerClass(SCENARIO_SOURCES.mp4);
        created = player;
        player.addEventListener('onLoad', () =>
          eventLog.handle({ type: 'secondPlayer', event: 'onLoad' })
        );
        player.addEventListener('onProgress', (progress) =>
          eventLog.handle({
            type: 'secondPlayer',
            event: 'onProgress',
            currentTime: progress.currentTime,
          })
        );
        player.addEventListener('onError', () =>
          eventLog.handle({ type: 'secondPlayer', event: 'onError' })
        );
        setSecond(player);
        player
          .initialize()
          .then(() => player.play())
          .catch(() => {
            // Surfaced by the onError listener.
          });
      }
    );
    return () => {
      subscription.remove();
      if (timer !== undefined) clearTimeout(timer);
      created?.release();
    };
  }, [enabled, first]);
  return second ?? first;
}

/**
 * View-lifecycle and ad scenarios drive themselves from JS: each reacts to a trigger
 * (an event) with one action, optionally after a delay. A trigger fires its action once
 * per scenario. No taps, so nothing depends on when Maestro delivers one (e2e/CONTEXT.md),
 * and the flows only assert markers.
 */
type Trigger =
  | 'progress' // content passed PROGRESS_MARKER_SECONDS outside an ad break
  | 'fullscreenEntered'
  | 'pipEntered'
  | 'adStart'
  | 'adProgress' // the first onAdProgress of the ad
  | 'adBreakEnd';
type Action =
  | 'enterFullscreen'
  | 'exitFullscreen'
  | 'enterPictureInPicture'
  | 'exitPictureInPicture'
  | 'unmountView'
  | 'pauseAd' // player.pause() while an ad plays
  | 'checkAdPaused' // did the ad's clock stand still since pauseAd
  | 'resumeAd' // player.play()
  | 'checkAdResumed' // did the ad's clock move since resumeAd
  | 'skipAd'
  | 'replaceSource' // replaceSourceAsync(a source without ads)
  | 'releaseSource' // replaceSourceAsync(null)
  | 'readAdFlag' // player.isPlayingAd, while the ad is on screen
  | 'readAdFlagAfter'; // ...and after the break ended
// `then` runs `delayMs` after this action ran, so a scenario can script a sequence.
type Reaction = { action: Action; delayMs: number; then?: Reaction };

// The ad's own clock as onAdProgress reports it, for the pause/resume checks. The clock
// must have moved by more than this between two readings to count as running.
const AD_CLOCK_MOVED_SECONDS = 1;
const adClock = { latest: 0, atPause: 0, atResume: 0 };

const REACTIONS: Partial<
  Record<ScenarioName, Partial<Record<Trigger, Reaction>>>
> = {
  'mp4-unmount-fullscreen': {
    progress: { action: 'enterFullscreen', delayMs: 0 },
    fullscreenEntered: { action: 'unmountView', delayMs: 1000 },
  },
  'mp4-unmount-pip': {
    progress: { action: 'enterPictureInPicture', delayMs: 0 },
    pipEntered: { action: 'unmountView', delayMs: 1000 },
  },
  'mp4-pip-restore': {
    progress: { action: 'enterPictureInPicture', delayMs: 0 },
    pipEntered: { action: 'exitPictureInPicture', delayMs: 2000 },
  },
  'ads-preroll-fullscreen': {
    adStart: { action: 'enterFullscreen', delayMs: 1000 },
    adBreakEnd: { action: 'exitFullscreen', delayMs: 2000 },
  },
  // PiP requested during the ad must be refused (evt-pip-entered-during-ad stays off);
  // requested again after the break it must work, and is then left again.
  'ads-preroll-pip': {
    adStart: { action: 'enterPictureInPicture', delayMs: 1000 },
    adBreakEnd: { action: 'enterPictureInPicture', delayMs: 1000 },
    pipEntered: { action: 'exitPictureInPicture', delayMs: 2000 },
  },
  'ads-preroll-unmount': {
    adStart: { action: 'unmountView', delayMs: 2000 },
  },
  // Fullscreen 1 s into the ad, then the VideoView unmounts 2 s after fullscreen was
  // entered, with the ad still on screen: the unmount exit must not crash (iOS ad
  // container) and the ad break must still end.
  'ads-preroll-fullscreen-unmount': {
    adStart: { action: 'enterFullscreen', delayMs: 1000 },
    fullscreenEntered: { action: 'unmountView', delayMs: 2000 },
  },
  // The ad's playback state getters, read while it plays and after it ended.
  'ads-preroll': {
    adProgress: { action: 'readAdFlag', delayMs: 0 },
    adBreakEnd: { action: 'readAdFlagAfter', delayMs: 500 },
  },
  // pause() during the ad stops the ad (its clock stands still), play() continues it.
  'ads-preroll-pause': {
    adStart: {
      action: 'pauseAd',
      delayMs: 3000,
      then: {
        action: 'checkAdPaused',
        delayMs: 3000,
        then: {
          action: 'resumeAd',
          delayMs: 0,
          then: { action: 'checkAdResumed', delayMs: 3000 },
        },
      },
    },
  },
  // The sample ad is skippable after 5 s and lasts about 7 s: skipAd() at 5.5 s ends it early.
  'ads-preroll-skip': {
    adStart: { action: 'skipAd', delayMs: 5500 },
  },
  // The source is replaced / released while the ad is on screen.
  'ads-preroll-replace': {
    adStart: { action: 'replaceSource', delayMs: 3000 },
  },
  'ads-preroll-release': {
    adStart: { action: 'releaseSource', delayMs: 3000 },
  },
};

const PIP_SCENARIOS: readonly ScenarioName[] = [
  'mp4-unmount-pip',
  'mp4-pip-restore',
  'ads-preroll-pip',
];

/**
 * Runs a scenario's REACTIONS. `trigger` is stable across renders (listeners attached in
 * the setup callback keep calling the first one), so it reads the view and the unmount
 * setter through refs.
 */
function useReactions(
  scenario: ScenarioName,
  view: React.RefObject<VideoViewRef | null>,
  unmountView: () => void,
  playerRef: React.RefObject<VideoPlayer | null>
) {
  const fired = useRef(new Set<Trigger>());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const unmountRef = useRef(unmountView);
  unmountRef.current = unmountView;

  const run = (action: Action) => {
    if (action === 'unmountView') {
      unmountRef.current();
      eventLog.handle({ type: 'viewUnmounted' });
      return;
    }
    const player = playerRef.current;
    if (
      player &&
      (action === 'pauseAd' ||
        action === 'checkAdPaused' ||
        action === 'resumeAd' ||
        action === 'checkAdResumed' ||
        action === 'skipAd' ||
        action === 'replaceSource' ||
        action === 'releaseSource' ||
        action === 'readAdFlag' ||
        action === 'readAdFlagAfter')
    ) {
      try {
        if (action === 'pauseAd') {
          adClock.atPause = adClock.latest;
          player.pause();
        } else if (action === 'checkAdPaused') {
          eventLog.handle({
            type: 'adPauseCheck',
            advanced: adClock.latest - adClock.atPause > AD_CLOCK_MOVED_SECONDS,
          });
        } else if (action === 'resumeAd') {
          adClock.atResume = adClock.latest;
          player.play();
        } else if (action === 'checkAdResumed') {
          eventLog.handle({
            type: 'adResumeCheck',
            advanced:
              adClock.latest - adClock.atResume > AD_CLOCK_MOVED_SECONDS,
          });
        } else if (action === 'skipAd') {
          player.skipAd();
        } else if (action === 'replaceSource') {
          replaceSource(player, 'hls');
        } else if (action === 'releaseSource') {
          replaceSource(player, 'null');
        } else {
          eventLog.handle({
            type: 'adPlaybackRead',
            isPlayingAd: player.isPlayingAd,
            during: action === 'readAdFlag',
          });
        }
      } catch (e) {
        eventLog.log(`${action} threw: ${String(e)}`);
      }
      return;
    }
    // What is left are the VideoView ref calls.
    if (
      action !== 'enterFullscreen' &&
      action !== 'exitFullscreen' &&
      action !== 'enterPictureInPicture' &&
      action !== 'exitPictureInPicture'
    ) {
      return;
    }
    try {
      view.current?.[action]();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      eventLog.handle(
        action === 'enterFullscreen' || action === 'exitFullscreen'
          ? { type: 'fullscreenCallFailed', call: action, message }
          : { type: 'pipCallFailed', call: action, message }
      );
    }
  };

  const trigger = useRef((name: Trigger) => {
    const reaction = REACTIONS[scenario]?.[name];
    if (!reaction || fired.current.has(name)) return;
    fired.current.add(name);
    const schedule = (step: Reaction) => {
      eventLog.log(`${name} -> ${step.action} in ${step.delayMs} ms`);
      timers.current.push(
        setTimeout(() => {
          run(step.action);
          if (step.then) schedule(step.then);
        }, step.delayMs)
      );
    };
    schedule(reaction);
  }).current;

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  return trigger;
}

const REMOUNT_AFTER_MS = 1500;
const CONTROLS_STEP_MS = 1000;

/**
 * mp4-controls-visible (Android): Media3 shows its controls while the player is paused and
 * hides them some seconds after it plays. Paused, played until they are gone, paused again,
 * and then the view goes away with the controls shown. All from JS: a tap would race the
 * timeout. The clip loops, so its end never shows the controls.
 */
function stepControls(player: VideoPlayer, unmountView: () => void) {
  let step: 'start' | 'paused' | 'playing' | 'paused-again' | 'done' = 'start';
  let timer: ReturnType<typeof setTimeout> | undefined;
  player.loop = true;
  const progress = player.addEventListener('onProgress', ({ currentTime }) => {
    if (step !== 'start' || currentTime <= PROGRESS_MARKER_SECONDS) return;
    step = 'paused';
    player.pause();
    timer = setTimeout(() => {
      step = 'playing';
      player.play();
    }, CONTROLS_STEP_MS);
  });
  const controls = player.addEventListener(
    'onControlsVisibleChange',
    (visible) => {
      if (step === 'playing' && !visible) {
        step = 'paused-again';
        player.pause();
      } else if (step === 'paused-again' && visible) {
        step = 'done';
        timer = setTimeout(() => {
          const { currentTime } = player;
          eventLog.handle({ type: 'view', phase: 'unmounted', currentTime });
          unmountView();
        }, CONTROLS_STEP_MS);
      }
    }
  );
  return () => {
    progress.remove();
    controls.remove();
    if (timer) clearTimeout(timer);
  };
}

/**
 * mp4-two-views and mp4-view-remount: a VideoView taken off the screen while its player
 * plays. mp4-two-views shows the player in two views and unmounts the second once progress
 * passes PROGRESS_MARKER_SECONDS; the player must keep playing in the first. mp4-view-remount
 * unmounts the only view at the same moment and mounts it again REMOUNT_AFTER_MS later; the
 * player must carry on from where it was, without loading again. Both from JS: no taps.
 */
function useViewSteps(scenario: ScenarioName, player: VideoPlayer) {
  const [mainMounted, setMainMounted] = useState(true);
  const [secondMounted, setSecondMounted] = useState(
    scenario === 'mp4-two-views'
  );
  useEffect(() => {
    if (scenario === 'mp4-controls-visible') {
      return stepControls(player, () => setMainMounted(false));
    }
    if (scenario !== 'mp4-two-views' && scenario !== 'mp4-view-remount') return;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = player.addEventListener('onProgress', ({ currentTime }) => {
      if (done || currentTime <= PROGRESS_MARKER_SECONDS) return;
      done = true;
      eventLog.handle({ type: 'view', phase: 'unmounted', currentTime });
      if (scenario === 'mp4-two-views') {
        setSecondMounted(false);
        return;
      }
      setMainMounted(false);
      timer = setTimeout(() => {
        setMainMounted(true);
        eventLog.handle({
          type: 'view',
          phase: 'remounted',
          currentTime: player.currentTime,
        });
      }, REMOUNT_AFTER_MS);
    });
    return () => {
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [scenario, player]);
  return { mainMounted, secondMounted };
}

/** mp4-bg-*: the player's position and state each time the app leaves or comes back. */
function useAppStateLog(enabled: boolean, player: VideoPlayer) {
  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'inactive' && next !== 'background' && next !== 'active') {
        return;
      }
      eventLog.handle(readAppState(next, player));
    });
    return () => sub.remove();
  }, [enabled, player]);
}

/**
 * mp4-bg-app-pause (W318): the app pauses the player itself when it leaves the foreground, as an
 * app with its own pause-on-background does. That pause reaches the player after the library's
 * own, so on return the player must stay paused: read BG_APP_PAUSE_CHECK_MS after `active`.
 */
function useAppPauseOnLeave(enabled: boolean, player: VideoPlayer) {
  useEffect(() => {
    if (!enabled) return;
    let pausedAt: number | null = null;
    let check: ReturnType<typeof setTimeout> | undefined;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' && pausedAt === null) {
        player.pause();
        pausedAt = player.currentTime;
      } else if (next === 'active' && pausedAt !== null) {
        const from = pausedAt;
        check = setTimeout(
          () =>
            eventLog.handle({
              type: 'appPauseCheck',
              isPlaying: player.isPlaying,
              moved: player.currentTime - from,
            }),
          BG_APP_PAUSE_CHECK_MS
        );
      }
    });
    return () => {
      sub.remove();
      if (check !== undefined) clearTimeout(check);
    };
  }, [enabled, player]);
}

type Control = {
  id: string;
  title: string;
  press: (player: VideoPlayer) => void;
  // Shown only on scenarios that pass this test; every other control is on all of them.
  // Keeps the marker panel where the existing flows expect it.
  when?: (scenario: ScenarioName) => boolean;
};

const hasExternalSubtitles = (scenario: ScenarioName) =>
  SCENARIO_TEXT_LANGUAGES[scenario] !== undefined;

const TEXT_TRACKS_TIMEOUT_MS = 5000;
const TEXT_TRACKS_POLL_MS = 100;

/**
 * Reads getAvailableTextTracks() once the list has as many tracks as the scenario expects
 * and reports it; at the deadline it reports whatever is there, so a short list fails the
 * flow on its marker instead of on a timeout. Polled because the list is filled by the
 * native player on its own schedule: it is not guaranteed to be complete at onLoad.
 */
function reportTextTracks(
  player: VideoPlayer,
  expectedLanguages: readonly string[]
) {
  const deadline = Date.now() + TEXT_TRACKS_TIMEOUT_MS;
  const poll = () => {
    let tracks: ReturnType<VideoPlayer['getAvailableTextTracks']> = [];
    try {
      tracks = player.getAvailableTextTracks();
    } catch (error) {
      eventLog.log(`getAvailableTextTracks threw: ${String(error)}`);
    }
    if (tracks.length >= expectedLanguages.length || Date.now() >= deadline) {
      eventLog.handle({
        type: 'textTracks',
        tracks: tracks.map(({ id, language, selected }) => ({
          id,
          language,
          selected,
        })),
        expectedLanguages,
      });
      return;
    }
    setTimeout(poll, TEXT_TRACKS_POLL_MS);
  };
  poll();
}

// Every control sets an absolute value: a Maestro tap can be delivered long after it was
// issued (see e2e/CONTEXT.md), so none may depend on the player's state at press time.
const CONTROLS: Control[] = [
  { id: 'btn-play', title: 'play', press: (p) => p.play() },
  { id: 'btn-seek-1', title: 'seek 1s', press: (p) => p.seekTo(1) },
  { id: 'btn-seek-5', title: 'seek 5s', press: (p) => p.seekTo(5) },
  {
    id: 'btn-rate-2',
    title: 'rate 2x',
    press: (p) => {
      p.rate = 2;
    },
  },
  {
    id: 'btn-rate-0-5',
    title: 'rate 0.5x',
    press: (p) => {
      p.rate = 0.5;
    },
  },
  {
    id: 'btn-mute',
    title: 'mute',
    press: (p) => {
      p.muted = true;
    },
  },
  {
    id: 'btn-unmute',
    title: 'unmute',
    press: (p) => {
      p.muted = false;
    },
  },
  {
    id: 'btn-volume-low',
    title: 'vol .3',
    press: (p) => {
      p.muted = false;
      p.volume = 0.3;
    },
  },
  {
    id: 'btn-quality-low',
    title: 'quality low',
    press: (p) => {
      const lowest = p
        .getAvailableVideoTracks()
        .reduce<
          VideoTrack | undefined
        >((min, t) => (min === undefined || (t.height ?? Infinity) < (min.height ?? Infinity) ? t : min), undefined);
      if (lowest) p.selectVideoTrack(lowest.id);
    },
  },
  {
    id: 'btn-quality-auto',
    title: 'quality auto',
    press: (p) => p.selectVideoTrack(),
  },
  {
    id: 'btn-audio-es',
    title: 'audio es',
    press: (p) => {
      const es = p.getAvailableAudioTracks().find((t) => t.language === 'es');
      if (es) p.selectAudioTrack(es.id);
    },
  },
  {
    id: 'btn-audio-auto',
    title: 'audio auto',
    press: (p) => p.selectAudioTrack(),
  },
  {
    id: 'btn-loop-on',
    title: 'loop',
    press: (p) => {
      eventLog.setLoopEnabled(true);
      p.loop = true;
    },
  },
  {
    id: 'btn-replace-hls',
    title: 'replace hls',
    press: (p) => replaceSource(p, 'hls'),
  },
  {
    // mp4-media-session: the new source is held back, so a stop finds it loading.
    id: 'btn-replace-held',
    title: 'replace held',
    when: (scenario) => scenario === 'mp4-media-session',
    press: (p) => replaceSource(p, 'held'),
  },
  {
    // mp4-external-screen: read the property back, after a source change.
    id: 'btn-external-screen-check',
    title: 'external screen',
    press: (p) => reportExternalScreen(p, 'read'),
  },
  {
    // mp4-cache: cut the source off at the fixture server, then load it again. It can only
    // play from the disk cache now.
    id: 'btn-cache-replay',
    title: 'replay offline',
    press: (p) => {
      fetch(`${FIXTURE_BASE}/__go-offline?token=${CACHE_TOKEN}`)
        .then((res) => {
          eventLog.log(`go-offline: ${res.status}`);
          replaceSource(p, 'cache');
        })
        .catch((error) => eventLog.log(`go-offline failed: ${String(error)}`));
    },
  },
  {
    id: 'btn-subs-es',
    title: 'subs es',
    when: hasExternalSubtitles,
    press: (p) => {
      const track = p
        .getAvailableTextTracks()
        .find((t) => (t.language ?? '').toLowerCase().startsWith('es'));
      eventLog.handle({ type: 'textTrackSelect', id: track?.id ?? null });
      if (track) p.selectTextTrack(track);
    },
  },
  {
    id: 'btn-subs-off',
    title: 'subs off',
    when: hasExternalSubtitles,
    press: (p) => {
      eventLog.handle({ type: 'textTrackClear' });
      p.selectTextTrack(null);
    },
  },
];

/**
 * The renderLoader of mp4-loader. VideoView mounts it while the source loads and unmounts
 * it once the video is ready to display; both moments go to the event log, so the flow does
 * not depend on catching the loader on screen.
 */
function LoaderProbe() {
  useEffect(() => {
    eventLog.handle({ type: 'loader', shown: true, at: Date.now() });
    return () =>
      eventLog.handle({ type: 'loader', shown: false, at: Date.now() });
  }, []);
  // The label makes the loader an element of the view hierarchy (an empty view may be
  // left out of it), so the flow's last check can see that nothing of it is left.
  return (
    <View testID="video-loader" style={styles.loader}>
      <Text testID="video-loader-label" style={styles.loaderLabel}>
        loading
      </Text>
    </View>
  );
}

// A 2x2 picture, so the poster needs no file and no network.
const POSTER_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQaDgARAwQCgAkDgWBfAdHdAAAAABJRU5ErkJggg==';

/**
 * The poster of mp4-poster. Drawing it lets the held load go on; its ref tells when VideoView
 * takes it off. Made once per screen: a new ref on every render would look like a new image.
 */
function makePoster(): VideoPoster {
  const handle = eventLog.forSession();
  let shows = 0;
  const poster = {
    source: { uri: POSTER_URI },
    testID: 'video-poster',
    onLoad: () => {
      handle({ type: 'poster', step: 'drawn' });
      const id = POSTER_HOLD_IDS[shows];
      if (id === undefined) return;
      fetch(`${FIXTURE_BASE}/__release?holdId=${id}`).catch(() =>
        eventLog.log('release failed')
      );
    },
    ref: (image: unknown) => {
      if (image !== null) return;
      shows += 1;
      handle({ type: 'poster', step: 'gone' });
    },
  };
  return poster;
}

// hls-external-subtitles-select and -off: play() before the load, and the external subtitle
// chosen at onLoad, as an app does to restore a setting. On iOS AVFoundation turned it off a few
// milliseconds later, as playback started, but only when the choice came before that: 10 ms later
// it stayed. Each event the log handles takes about that long, so the log starts with the last
// load, and -select loads the source SUBTITLE_LOADS times, because one start did not always hit it.
// Every second load also seeks at onLoad (an app that restores the position as well).
function startExternalSubtitle(scenario: ScenarioName, player: VideoPlayer) {
  const off = scenario === 'hls-external-subtitles-off';
  const loads = off ? 1 : SUBTITLE_LOADS;
  let load = 0;
  let chosen = false;
  player.addEventListener('onTrackChange', (track) => {
    if (chosen && !track) eventLog.handle({ type: 'textTrackLost' });
  });
  player.addEventListener('onLoad', () => {
    if (chosen || load === loads) return;
    // By its label: on Android the stream's own CEA-608 track can be listed as well.
    const track = player
      .getAvailableTextTracks()
      .find((candidate) => candidate.label === 'English');
    if (track) player.selectTextTrack(track);
    chosen = true;
    load += 1;
    if (!off && load % 2 === 0) player.seekTo(SUBTITLE_SEEK_S);
    if (load < loads) {
      setTimeout(() => {
        chosen = false;
        player
          .replaceSourceAsync(scenarioSource(scenario))
          .catch(() => eventLog.log('replaceSourceAsync() failed'));
        player.play();
      }, SUBTITLE_LOAD_MS);
      return;
    }
    logPlayerEvents(player, scenario);
    eventLog.log(`selectTextTrack ${track ? track.id : 'no track'} (${load})`);
    if (off) {
      // Taken back SUBTITLE_OFF_MS after the choice is applied. iOS applies it at once; Android
      // with the next track selection, so selectedTrack is still empty right after
      // selectTextTrack() and reading it on a plain timer was flaky. Without an onTrackChange for
      // it, at SUBTITLE_OFF_FALLBACK_MS.
      let takenBack = false;
      const takeBack = () => {
        if (takenBack) return;
        takenBack = true;
        chosen = false;
        eventLog.handle({
          type: 'textTrackBeforeOff',
          label: player.selectedTrack?.label ?? null,
        });
        player.selectTextTrack(null);
      };
      const whenApplied = () => setTimeout(takeBack, SUBTITLE_OFF_MS);
      if (track && player.selectedTrack?.id === track.id) {
        whenApplied();
      } else {
        player.addEventListener('onTrackChange', (changed) => {
          if (track && changed?.id === track.id) whenApplied();
        });
      }
      setTimeout(takeBack, SUBTITLE_OFF_FALLBACK_MS);
    }
    setTimeout(
      () =>
        eventLog.handle({
          type: 'textTrackAfterPlay',
          language: player.selectedTrack?.language ?? null,
          expected: off ? 'none' : SUBTITLE_LANGUAGE,
          label: player.selectedTrack?.label ?? null,
        }),
      TEXT_TRACK_CHECK_MS
    );
  });
  player.play();
  player.initialize().catch(() => eventLog.log('initialize() failed'));
}

// Marker derivation lives in eventLog.handle(); this only maps payloads.
function logPlayerEvents(
  player: VideoPlayer,
  scenario: ScenarioName,
  // Scenarios without REACTIONS (e.g. the external-subtitle ones) have nothing to trigger.
  trigger: (t: Trigger) => void = () => {}
) {
  // Bound to this scenario: events of a player whose screen is gone are dropped.
  const handle = eventLog.forSession();
  const expectedLanguages = SCENARIO_TEXT_LANGUAGES[scenario];
  let textTracksReported = false;
  let inAdBreak = false;
  player.addEventListener('onAdsResolved', () =>
    handle({ type: 'onAdsResolved' })
  );
  player.addEventListener('onAdBreakStart', () => {
    inAdBreak = true;
    handle({ type: 'onAdBreakStart' });
  });
  player.addEventListener('onAdStart', ({ skippable }) => {
    handle({ type: 'onAdStart', skippable });
    trigger('adStart');
  });
  player.addEventListener('onAdProgress', ({ currentTime }) => {
    adClock.latest = currentTime;
    handle({ type: 'onAdProgress', currentTime });
    trigger('adProgress');
  });
  player.addEventListener('onAdComplete', () =>
    handle({ type: 'onAdComplete' })
  );
  player.addEventListener('onAdSkipped', () => handle({ type: 'onAdSkipped' }));
  player.addEventListener('onAdBreakEnd', () => {
    inAdBreak = false;
    handle({ type: 'onAdBreakEnd' });
    trigger('adBreakEnd');
  });
  player.addEventListener('onAdError', ({ code, message }) =>
    handle({ type: 'onAdError', message: `${code} ${message}` })
  );
  player.addEventListener('onAdStateChange', (adState) =>
    handle({ type: 'onAdStateChange', state: adState })
  );
  player.addEventListener('onLoadStart', ({ sourceType }) =>
    handle({ type: 'onLoadStart', sourceType })
  );
  player.addEventListener(
    'onLoad',
    ({ duration, width, height, orientation }) => {
      handle({ type: 'onLoad', duration });
      handle({ type: 'loadedShape', width, height, orientation });
      // Once per scenario: Android repeats onLoad after a re-buffer or a replay.
      if (expectedLanguages !== undefined && !textTracksReported) {
        textTracksReported = true;
        reportTextTracks(player, expectedLanguages);
      }
    }
  );
  player.addEventListener('onTrackChange', (track) => {
    // Read inside the listener: by now the selection the event reports is applied, so the
    // getter has to agree with it (an immediate read after selectTextTrack() need not).
    let selectedId: string | null = null;
    try {
      selectedId = player.selectedTrack?.id ?? null;
    } catch (error) {
      eventLog.log(`selectedTrack threw: ${String(error)}`);
    }
    handle({
      type: 'onTrackChange',
      // null is what "off" must be (#5382): undefined would pass for it with `?? null`.
      id: track === undefined ? 'undefined' : (track?.id ?? null),
      language: track?.language ?? null,
      selectedId,
    });
  });
  player.addEventListener('onProgress', ({ currentTime, bufferDuration }) => {
    handle({ type: 'onProgress', currentTime, bufferDuration });
    if (!inAdBreak && currentTime > PROGRESS_MARKER_SECONDS)
      trigger('progress');
  });
  player.addEventListener('onEnd', () => {
    handle({ type: 'onEnd' });
    reportStatusSettled(player, 'end');
  });
  player.addEventListener('onReadyToDisplay', () =>
    handle({ type: 'onReadyToDisplay' })
  );
  player.addEventListener('onError', (error) => {
    handle({ type: 'onError', code: error.code });
    reportStatusSettled(player, 'error');
  });
  player.addEventListener('onStatusChange', (status) =>
    handle({ type: 'onStatusChange', status })
  );
  player.addEventListener(
    'onPlaybackStateChange',
    ({ isPlaying, isBuffering }) =>
      handle({
        type: 'onPlaybackStateChange',
        isPlaying,
        isBuffering,
        at: Date.now(),
      })
  );
  player.addEventListener('onBuffer', (buffering) =>
    handle({ type: 'onBuffer', buffering })
  );
  player.addEventListener('onSeek', (seekTime) =>
    handle({ type: 'onSeek', seekTime })
  );
  player.addEventListener('onTextTrackDataChanged', (texts) =>
    handle({ type: 'onTextTrackDataChanged', texts })
  );
  player.addEventListener('onVolumeChange', ({ muted, volume }) =>
    handle({ type: 'onVolumeChange', muted, volume })
  );
  player.addEventListener('onPlaybackRateChange', (rate) =>
    handle({ type: 'onPlaybackRateChange', rate })
  );
  player.addEventListener('onControlsVisibleChange', (visible) =>
    handle({ type: 'onControlsVisibleChange', visible })
  );
  player.addEventListener(
    'onVideoTrackChange',
    ({ availableTracks, selectedTrackId, activeTrackId }) =>
      handle({
        type: 'onVideoTrackChange',
        tracks: availableTracks,
        selectedTrackId,
        activeTrackId,
      })
  );
  player.addEventListener('onAudioFocusChange', (hasAudioFocus) =>
    handle({ type: 'onAudioFocusChange', hasAudioFocus })
  );
  player.addEventListener('onAudioTrackChange', ({ availableTracks }) => {
    handle({ type: 'onAudioTrackChange', tracks: availableTracks });
    if (scenario !== 'audio-tracks') return;
    // The getter, read a moment later, names the track the event reported selected.
    const eventSelectedId = availableTracks.find((track) => track.selected)?.id;
    setTimeout(
      () =>
        handle({
          type: 'audioTrackGetter',
          eventSelectedId,
          getterId: player.selectedAudioTrackId,
        }),
      300
    );
  });
}

// #5302 review: scenarios that play() at the first readyToPlay and read selectedTrack
// TEXT_TRACK_CHECK_MS later, with the language their manifest marks DEFAULT=YES.
const DEFAULT_SUBTITLE_SCENARIOS: Partial<Record<ScenarioName, string>> = {
  'hls-subtitles': SUBTITLE_LANGUAGE,
  'hls-subtitles-late-view': SUBTITLE_LANGUAGE,
  'hls-subtitles-bg': SUBTITLE_LANGUAGE,
  'hls-subtitles-controls': SUBTITLE_LANGUAGE,
  'hls-subtitles-example': SUBTITLE_LANGUAGE,
  'hls-subtitles-de': 'de',
  'hls-subtitles-forced': SUBTITLE_LANGUAGE,
  // External subtitles start off: nothing may be selected after play().
  'hls-external-subtitles-only': 'none',
};
// hls-external-subtitles-select: how many times it loads the source, and for how long each.
const SUBTITLE_LOADS = 6;
const SUBTITLE_LOAD_MS = 1000;
// ...and where every second load seeks to.
const SUBTITLE_SEEK_S = 3;
// hls-external-subtitles-off: when the choice made at onLoad is taken back, after it is applied,
// and the latest it is taken back when no onTrackChange reports it (before TEXT_TRACK_CHECK_MS).
const SUBTITLE_OFF_MS = 200;
const SUBTITLE_OFF_FALLBACK_MS = 2000;
// hls-subtitles-late-view: when the VideoView is mounted, from the screen's first render.
const LATE_VIEW_MS = 8000;

// hls-subs-offset and hls-zero-subs-offset: how often and how long the paused clip is nudged
// until the cue of the probe position has been delivered.
const SUBTITLE_PROBE_WAIT_MS = 1500;
const SUBTITLE_PROBE_NUDGE_MS = 200;
const SUBTITLE_PROBE_NUDGES = 4;
// How long the text must stay the same for its cue to count as the one left on screen. Longer
// than a nudge, so the player is paused when the position is read.
const SUBTITLE_PROBE_SETTLE_MS = 700;
// How long after a selection lost before the first cue the track is chosen again, once.
const SUBTITLE_RESELECT_MS = 300;

/**
 * One screen per scenario; App.tsx keys it on the scenario, so each one gets a fresh
 * player. Sources set `initializeOnCreation: false`, which makes useVideoPlayer run the
 * setup callback synchronously during the first render: the log is reset and every
 * listener attached there, before this screen starts the load itself. See e2e/CONTEXT.md
 * ("Test app gotchas") for why neither may happen later.
 */
export function ScenarioScreen({ scenario }: { scenario: ScenarioName }) {
  const viewRef = useRef<VideoViewRef>(null);
  const subtitlesLateView =
    scenario === 'hls-subtitles-late-view' ||
    scenario === 'hls-subtitles-example';
  const [viewShown, setViewShown] = useState(!subtitlesLateView);
  useEffect(() => {
    if (!subtitlesLateView) return;
    // Past TEXT_TRACK_CHECK_MS after play(), so the selection is read before there is a view.
    const timer = setTimeout(() => {
      eventLog.log('VideoView mounted');
      setViewShown(true);
    }, LATE_VIEW_MS);
    return () => clearTimeout(timer);
  }, [subtitlesLateView]);
  // error-404-loader-late (#5321): the VideoView mounts only once the load has failed.
  const lateView = scenario === 'error-404-loader-late';
  const [viewMounted, setViewMounted] = useState(!lateView);
  // Unmounting removes only the VideoView; the player lives on with this screen, the way
  // an app's player outlives a view that scrolls away or a screen that closes.
  const [viewRemoved, setViewRemoved] = useState(false);
  const playerRef = useRef<VideoPlayer | null>(null);
  // iPhone simulators cannot enter Picture in Picture, so a PiP scenario there would wait for
  // a PiP that never starts. Say so, and the flow ends instead of timing out.
  useEffect(() => {
    if (
      PIP_SCENARIOS.includes(scenario) &&
      Platform.OS === 'ios' &&
      !Platform.isPad
    ) {
      eventLog.handle({ type: 'pipUnsupportedDevice' });
    }
  }, [scenario]);
  const trigger = useReactions(
    scenario,
    viewRef,
    () => setViewRemoved(true),
    playerRef
  );
  const source =
    scenario === 'mp4-required' ? REQUIRED_SOURCE : scenarioSource(scenario);
  const player = useVideoPlayer(source, (p) => {
    eventLog.reset();
    eventLog.log(`scenario:${scenario}`);
    if (
      scenario === 'hls-external-subtitles-select' ||
      scenario === 'hls-external-subtitles-off'
    ) {
      startExternalSubtitle(scenario, p);
      return;
    }
    logPlayerEvents(p, scenario, trigger);
    if (lateView) {
      p.addEventListener('onError', () => {
        setTimeout(() => setViewMounted(true), 500);
      });
    }
    startScenario(scenario, p);
  });
  playerRef.current = player;
  // A child's effects run first: a loader the new view mounts is logged before this.
  useEffect(() => {
    if (lateView && viewMounted) eventLog.handle({ type: 'lateViewMounted' });
  }, [lateView, viewMounted]);

  const [poster] = useState(scenario === 'mp4-poster' ? makePoster : undefined);

  useFullscreenFollowsRotation(scenario === 'mp4-fullscreen-rotate', viewRef);
  useFullscreenCycle(scenario === 'mp4-fullscreen-cycle', player, viewRef);
  const resizeMode = useResizeMode(scenario === 'mp4-resize-modes', player);
  const surfaceTypeInFullscreen = useSurfaceTypeInFullscreen(
    scenario === 'mp4-surface-type-fullscreen',
    player,
    viewRef
  );
  const surfaceType =
    useSurfaceType(scenario === 'mp4-surface-type', player) ??
    surfaceTypeInFullscreen;
  const shownPlayer = useReleaseAndReuse(
    scenario === 'mp4-release-reuse',
    player
  );
  const { mainMounted, secondMounted } = useViewSteps(scenario, player);
  useAppStateLog(BACKGROUND_SCENARIOS.includes(scenario), player);
  const fillsWindow = FULL_WINDOW_PIP_SCENARIOS.includes(scenario);
  useAppPauseOnLeave(scenario === 'mp4-bg-app-pause', player);

  const [fullscreen, setFullscreen] = useState(false);
  const landscapeLocked = scenario === 'mp4-fullscreen-landscape';
  useFullscreenLandscape(landscapeLocked, player, viewRef, fullscreen);

  const onFullscreenChange = (isFullscreen: boolean) => {
    eventLog.handle({ type: 'onFullscreenChange', fullscreen: isFullscreen });
    setFullscreen(isFullscreen);
    if (isFullscreen) trigger('fullscreenEntered');
  };

  const onPictureInPictureChange = (active: boolean) => {
    // Two event types: `pictureInPicture` feeds the full-window PiP flows (evt-pip-started),
    // `onPictureInPictureChange` the unmount / restore / ad flows (evt-pip-entered, -exited).
    eventLog.handle({ type: 'pictureInPicture', active });
    eventLog.handle({ type: 'onPictureInPictureChange', active });
    if (active) trigger('pipEntered');
  };

  const willEnterFullscreen = useCallback(
    () => eventLog.handle({ type: 'fullscreenWillChange', fullscreen: true }),
    []
  );
  const willExitFullscreen = useCallback(
    () => eventLog.handle({ type: 'fullscreenWillChange', fullscreen: false }),
    []
  );

  if (lateView) {
    return (
      <View style={styles.screen} testID={`scenario-${scenario}`}>
        <Text>scenario:{scenario}</Text>
        {viewMounted ? (
          <VideoView
            player={player}
            style={styles.video}
            renderLoader={<LoaderProbe />}
          />
        ) : (
          <View style={styles.video} />
        )}
        <EventLogPanel />
      </View>
    );
  }

  const content = (
    <View style={styles.screen} testID={`scenario-${scenario}`}>
      <Text>scenario:{scenario}</Text>
      {viewShown && mainMounted && !viewRemoved ? (
        <VideoView
          ref={viewRef}
          player={shownPlayer}
          style={fillsWindow ? StyleSheet.absoluteFill : styles.video}
          resizeMode={resizeMode}
          // #5152 needs the native controls: exitFullscreen() resets the fullscreen button
          // icon, and only a shown controller makes that touch the view hierarchy.
          controls={
            scenario === 'mp4-fullscreen-rotate' ||
            scenario === 'hls-subtitles-controls' ||
            scenario in CONTROLS_STYLES
          }
          // Android only (#5272): the smoke-controls-* flows check the native controls.
          controlsStyles={CONTROLS_STYLES[scenario]}
          onFullscreenChange={onFullscreenChange}
          willEnterFullscreen={willEnterFullscreen}
          willExitFullscreen={willExitFullscreen}
          // Android only. Undefined: the default, a surface view.
          surfaceType={surfaceType}
          renderLoader={
            scenario === 'mp4-loader' ||
            scenario.startsWith('error-404-loader') ? (
              <LoaderProbe />
            ) : undefined
          }
          poster={poster}
          shutterColor={poster ? '#202020' : undefined}
          fullscreenOrientation={landscapeLocked ? 'landscape' : undefined}
          fullscreenAutorotate={landscapeLocked ? false : undefined}
          pictureInPicture={
            scenario === 'hls-subtitles-example' ||
            fillsWindow ||
            PIP_SCENARIOS.includes(scenario)
          }
          autoEnterPictureInPicture={scenario === 'hls-subtitles-example'}
          onPictureInPictureChange={onPictureInPictureChange}
        />
      ) : (
        <View
          style={styles.video}
          testID={viewRemoved ? 'video-view-unmounted' : undefined}
        />
      )}
      {secondMounted ? (
        <VideoView
          player={player}
          style={styles.secondVideo}
          resizeMode="contain"
        />
      ) : null}
      <View style={styles.controls}>
        {CONTROLS.filter(
          ({ when }) => when === undefined || when(scenario)
        ).map(({ id, title, press }) => (
          <Button
            key={id}
            testID={id}
            title={title}
            onPress={() => {
              eventLog.press(id, title);
              press(player);
            }}
          />
        ))}
      </View>
      {/* Text-surface of player state — everything Maestro asserts on lives here */}
      <EventLogPanel />
    </View>
  );
  // A view that fills the window, which iOS takes for fullscreen: inside a full-screen Modal,
  // since this screen sits below the host's header.
  return fillsWindow ? (
    <Modal visible animationType="none" presentationStyle="fullScreen">
      {content}
    </Modal>
  ) : (
    content
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  video: { width: '100%', aspectRatio: 16 / 9 },
  secondVideo: { width: 160, height: 90 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  loader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#202020',
  },
  loaderLabel: { color: '#ffffff' },
});
