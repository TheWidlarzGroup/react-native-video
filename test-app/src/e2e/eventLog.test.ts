import { beforeEach, describe, expect, test } from 'bun:test';
import {
  BG_APP_PAUSE_MAX_SECONDS,
  BG_HELD_MAX_SECONDS,
  BG_LOOP_STEP_BACK_SECONDS,
  readAppState,
  eventLog,
  LOOP_WRAP_FROM_SECONDS,
  LOOP_WRAP_TO_SECONDS,
  LOOP_TOGGLE_DROP_SECONDS,
  MARKER_IDS,
  PROGRESS_MARKER_SECONDS,
  PROGRESS_SPARSE_GAPS,
  PROGRESS_SPARSE_MIN_GAP_SECONDS,
  OPTIONS_BEFORE_INIT,
  PROPS_BEFORE_INIT,
  RATE_ZERO_BEFORE,
  RETRIED_ONCE_REQUESTS,
  SEEK_BACK_LANDED_SECONDS,
  SEEK_CHECK_TOLERANCE_SECONDS,
  SEEK_FORWARD_LANDED_SECONDS,
  START_POSITION_LANDED_SECONDS,
  CROP_DURATION_SECONDS,
  PAST_DURATION_TOLERANCE_SECONDS,
  STATUS_ERROR_CODE,
  BUFFER_AHEAD_TOLERANCE_SECONDS,
  VOLUME_LOW_THRESHOLD,
  FIXTURE_DURATION_SECONDS,
  FIXTURE_DURATION_TOLERANCE_SECONDS,
  RELEASED_PLAYER_ERROR_CODE,
  RELOAD_START_SECONDS,
  RESTART_AFTER_END_SECONDS,
  LOADER_HELD_MIN_MS,
  LOADER_SOURCE_HOLD_MS,
  RESIZE_MODES,
  SEEK_BY_LANDING_SAMPLES,
  SEEK_BY_TOLERANCE_SECONDS,
  PLAYED_ON_SECONDS,
  REMOUNT_TOLERANCE_SECONDS,
  SETTINGS_FOR_REPLACE,
  FIRST_CUE_TEXT,
  SUBTITLE_TOLERANCE_SECONDS,
  cueInterval,
  SUBTITLE_PROBE_SECONDS,
  METADATA_EARLY_SECONDS,
  METADATA_LATE_SECONDS,
  type MarkerId,
  type MetadataPart,
  type PlayerEvent,
  CONTENT_DURING_AD_SECONDS,
  AD_PROGRESS_ADVANCED_SECONDS,
} from './eventLog';

const markers = (): MarkerId[] => [...eventLog.getMarkers()].sort();
const feed = (...events: PlayerEvent[]) =>
  events.forEach((e) => eventLog.handle(e));
// Log lines without their timestamp prefix.
const lines = (): string[] =>
  eventLog.getEntries().map(({ text }) => text.replace(/^\S+ /, ''));

beforeEach(() => eventLog.reset());

describe('store', () => {
  test('a change produces new snapshots; an unchanged marker set keeps its reference', () => {
    // useSyncExternalStore compares snapshots with Object.is: an in-place mutation would
    // never re-render the EventLogPanel.
    const markers0 = eventLog.getMarkers();
    const entries0 = eventLog.getEntries();
    feed({ type: 'onEnd' });
    expect(eventLog.getMarkers()).not.toBe(markers0);
    expect(eventLog.getEntries()).not.toBe(entries0);

    const markers1 = eventLog.getMarkers();
    feed({ type: 'onProgress', currentTime: 0.2 }); // evt-onProgress, a new marker
    const markers2 = eventLog.getMarkers();
    expect(markers2).not.toBe(markers1);
    feed({ type: 'onProgress', currentTime: 0.3 }); // evt-onProgress is already set
    expect(eventLog.getMarkers()).toBe(markers2);
  });

  test('subscribers are notified once per call and stop after unsubscribing', () => {
    let calls = 0;
    const unsubscribe = eventLog.subscribe(() => calls++);
    feed({ type: 'onError', code: 'x' }); // a marker, the error code and a log line
    expect(calls).toBe(1);
    eventLog.log('a');
    eventLog.reset();
    expect(calls).toBe(3);
    unsubscribe();
    eventLog.log('b');
    expect(calls).toBe(3);
  });

  test('the log keeps the newest 50 entries, each with a stable id', () => {
    for (let i = 0; i < 60; i++) eventLog.log(`line ${i}`);
    const entries = eventLog.getEntries();
    expect(entries).toHaveLength(50);
    expect(entries[0].text).toMatch(/line 10$/);
    expect(entries[49].text).toMatch(/line 59$/);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(50);
    // EventLogPanel keys lines by id: an entry keeps its object when older ones drop off.
    eventLog.log('line 60');
    expect(eventLog.getEntries()[0]).toBe(entries[1]);
  });

  test('ids stay unique across a reset', () => {
    eventLog.log('before');
    const [before] = eventLog.getEntries();
    eventLog.reset();
    eventLog.log('after');
    expect(eventLog.getEntries()[0].id).not.toBe(before.id);
  });

  test('entries are prefixed with a HH:MM:SS.mmm timestamp', () => {
    eventLog.log('x');
    expect(eventLog.getEntries()[0].text).toMatch(
      /^\d{2}:\d{2}:\d{2}\.\d{3} x$/
    );
  });

  test('reset clears markers, entries, error code and all derived state', () => {
    eventLog.setLoopEnabled(true);
    feed(
      { type: 'onError', code: 'boom' },
      { type: 'onEnd' },
      { type: 'onEnd' },
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'onVolumeChange', muted: true, volume: 1 },
      { type: 'onProgress', currentTime: 7.5 },
      { type: 'onSeek', seekTime: 1 }
    );
    eventLog.reset();
    expect(markers()).toEqual([]);
    expect(eventLog.getEntries()).toEqual([]);
    expect(eventLog.getErrorCode()).toBe('');
    feed({ type: 'onError', code: 'boom' }); // the error count restarted too
    expect(markers()).toEqual(['evt-onError']);
    eventLog.reset();

    feed(
      { type: 'onEnd' }, // endCount restarted: no loop verification
      { type: 'onProgress', currentTime: 0.1 }, // no pending seek, loop off, no last progress
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false }, // never seen playing
      { type: 'onVolumeChange', muted: false, volume: 0.9 } // never seen muted
    );
    expect(markers()).toEqual([
      'evt-onEnded',
      'evt-onPlaybackStateChanged',
      'evt-onProgress',
    ]);
  });

  test('MARKER_IDS has no duplicates (EventLogPanel keys markers by id)', () => {
    expect(new Set(MARKER_IDS).size).toBe(MARKER_IDS.length);
  });
});

describe('press', () => {
  test('counts presses per control and logs the title', () => {
    eventLog.press('btn-play', 'play');
    eventLog.press('btn-mute', 'mute');
    eventLog.press('btn-play', 'play');
    expect([...eventLog.getPresses()]).toEqual([
      ['btn-play', 2],
      ['btn-mute', 1],
    ]);
    expect(lines()).toEqual(['press:play', 'press:mute', 'press:play']);
  });

  test('a press produces a new snapshot and notifies subscribers', () => {
    const presses0 = eventLog.getPresses();
    let calls = 0;
    const unsubscribe = eventLog.subscribe(() => calls++);
    eventLog.press('btn-play', 'play');
    unsubscribe();
    expect(eventLog.getPresses()).not.toBe(presses0);
    expect(calls).toBe(1);
  });

  test('reset clears the counts', () => {
    eventLog.press('btn-play', 'play');
    eventLog.reset();
    expect(eventLog.getPresses().size).toBe(0);
  });
});

describe('handle', () => {
  test('onLoad marks and logs the duration', () => {
    feed({ type: 'onLoad', duration: 42 });
    expect(markers()).toEqual(['evt-onLoad']);
    feed({ type: 'onLoad', duration: NaN });
    expect(lines()).toEqual([
      'onLoad duration=42 (#1)',
      'onLoad duration=NaN (#2)',
    ]);
  });

  test('onBuffer(true) twice in a row marks evt-onBuffer-true-repeated', () => {
    feed({ type: 'onBuffer', buffering: true });
    expect(markers()).toEqual(['evt-onBuffer']);
    feed({ type: 'onBuffer', buffering: true });
    expect(markers()).toContain('evt-onBuffer-true-repeated');
    expect(lines()).toEqual(['onBuffer true', 'onBuffer true']);
  });

  test('alternating onBuffer and a repeated false are not a repeat', () => {
    feed(
      { type: 'onBuffer', buffering: true },
      { type: 'onBuffer', buffering: false },
      { type: 'onBuffer', buffering: true },
      { type: 'onBuffer', buffering: false },
      { type: 'onBuffer', buffering: false }
    );
    expect(markers()).not.toContain('evt-onBuffer-true-repeated');
  });

  test('onReadyToDisplay marks; a second one for the same source is a repeat', () => {
    feed({ type: 'onReadyToDisplay' });
    expect(markers()).toEqual(['evt-onReadyToDisplay']);
    feed({ type: 'onReadyToDisplay' });
    expect(markers()).toContain('evt-onReadyToDisplay-repeated');
    expect(lines()).toEqual(['onReadyToDisplay (#1)', 'onReadyToDisplay (#2)']);
  });

  test('the onReadyToDisplay of a replacement source is not a repeat', () => {
    feed(
      { type: 'onReadyToDisplay' },
      { type: 'replaceSource', phase: 'requested', source: 'hls' },
      { type: 'onReadyToDisplay' }
    );
    expect(markers()).not.toContain('evt-onReadyToDisplay-repeated');
  });

  test('a second onLoad for the same source marks evt-onLoad-repeated', () => {
    feed({ type: 'onLoad', duration: 8 });
    expect(markers()).not.toContain('evt-onLoad-repeated');
    feed({ type: 'onLoad', duration: 8 });
    expect(markers()).toContain('evt-onLoad-repeated');
  });

  test('the onLoad of a replacement source is not a repeat', () => {
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'replaceSource', phase: 'requested', source: 'hls' },
      { type: 'onLoad', duration: 8 }
    );
    expect(markers()).not.toContain('evt-onLoad-repeated');
    feed({ type: 'onLoad', duration: 8 }); // a repeat of the replacement
    expect(markers()).toContain('evt-onLoad-repeated');
  });

  test('onBuffer(false) twice in a row marks evt-onBuffer-false-repeated', () => {
    feed(
      { type: 'onBuffer', buffering: true },
      { type: 'onBuffer', buffering: false }
    );
    expect(markers()).not.toContain('evt-onBuffer-false-repeated');
    feed({ type: 'onBuffer', buffering: false });
    expect(markers()).toContain('evt-onBuffer-false-repeated');
    expect(markers()).not.toContain('evt-onBuffer-true-repeated');
  });

  test('the first onBuffer(false) is not a repeat', () => {
    feed({ type: 'onBuffer', buffering: false });
    expect(markers()).not.toContain('evt-onBuffer-false-repeated');
  });

  test('onProgress marks progress past the threshold, exclusive', () => {
    feed({ type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS });
    expect(markers()).toEqual(['evt-onProgress']);
    feed({ type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS + 0.1 });
    expect(markers()).toContain('evt-progress-gt-2s');
    expect(lines()).toEqual([]); // progress is too frequent to log
  });

  describe('seek', () => {
    test('onSeek marks and logs', () => {
      feed({ type: 'onSeek', seekTime: 5 });
      expect(markers()).toEqual(['evt-onSeek']);
      expect(lines()).toEqual(['onSeek 5']);
    });

    test('natural playback never produces the seek markers', () => {
      feed(
        { type: 'onProgress', currentTime: 0.5 },
        { type: 'onProgress', currentTime: 5 },
        { type: 'onProgress', currentTime: 7.9 },
        { type: 'onProgress', currentTime: 1 }
      );
      expect(markers()).not.toContain('evt-seek-fwd-landed');
      expect(markers()).not.toContain('evt-seek-back-landed');
    });

    test('seek markers come only from the first progress after onSeek', () => {
      feed(
        { type: 'onSeek', seekTime: 5 },
        { type: 'onProgress', currentTime: SEEK_FORWARD_LANDED_SECONDS + 0.1 },
        { type: 'onProgress', currentTime: 1 } // seek consumed: ignored
      );
      expect(markers()).toContain('evt-seek-fwd-landed');
      expect(markers()).not.toContain('evt-seek-back-landed');

      feed(
        { type: 'onSeek', seekTime: 1 },
        { type: 'onProgress', currentTime: SEEK_BACK_LANDED_SECONDS - 0.1 }
      );
      expect(markers()).toContain('evt-seek-back-landed');
    });

    test('a seek landing between the thresholds raises neither marker', () => {
      feed(
        { type: 'onSeek', seekTime: 3 },
        { type: 'onProgress', currentTime: SEEK_BACK_LANDED_SECONDS },
        { type: 'onSeek', seekTime: 4 },
        { type: 'onProgress', currentTime: SEEK_FORWARD_LANDED_SECONDS }
      );
      expect(markers()).not.toContain('evt-seek-fwd-landed');
      expect(markers()).not.toContain('evt-seek-back-landed');
    });
  });

  describe('playback state', () => {
    test('paused and resumed are only derived after real playback', () => {
      feed({
        type: 'onPlaybackStateChange',
        isPlaying: false,
        isBuffering: false,
      }); // initial state
      expect(markers()).toEqual(['evt-onPlaybackStateChanged']);
      feed({
        type: 'onPlaybackStateChange',
        isPlaying: true,
        isBuffering: false,
      });
      expect(markers()).toContain('evt-playing');
      expect(markers()).not.toContain('evt-resumed');
      feed({
        type: 'onPlaybackStateChange',
        isPlaying: false,
        isBuffering: false,
      });
      expect(markers()).toContain('evt-paused');
      feed({
        type: 'onPlaybackStateChange',
        isPlaying: true,
        isBuffering: false,
      });
      expect(markers()).toContain('evt-resumed');
      expect(lines()).toEqual([
        'playbackState isPlaying=false isBuffering=false',
        'playbackState isPlaying=true isBuffering=false',
        'playbackState isPlaying=false isBuffering=false',
        'playbackState isPlaying=true isBuffering=false',
      ]);
    });
  });

  describe('errors', () => {
    test('onError marks, stores the code and logs it', () => {
      feed({ type: 'onError', code: 'source/invalid-uri' });
      expect(markers()).toEqual(['evt-onError']);
      expect(eventLog.getErrorCode()).toBe('source/invalid-uri');
      expect(lines()).toEqual(['onError code=source/invalid-uri']);
    });

    test('an error status marks and stores a placeholder code; other statuses only log', () => {
      feed({ type: 'onStatusChange', status: 'loading' });
      expect(markers()).toEqual([]);
      expect(eventLog.getErrorCode()).toBe('');
      feed({ type: 'onStatusChange', status: 'error' });
      expect(markers()).toEqual(['evt-status-error']);
      expect(eventLog.getErrorCode()).toBe(STATUS_ERROR_CODE);
      expect(lines()).toEqual(['status:loading', 'status:error']);
    });

    test('a later onError replaces the placeholder code', () => {
      feed(
        { type: 'onStatusChange', status: 'error' },
        { type: 'onError', code: 'E404' }
      );
      expect(eventLog.getErrorCode()).toBe('E404');
    });

    test('a later error status keeps the code onError reported', () => {
      feed(
        { type: 'onError', code: 'E404' },
        { type: 'onStatusChange', status: 'error' }
      );
      expect(eventLog.getErrorCode()).toBe('E404');
    });

    test('an error status plus one onError is not a repeated onError', () => {
      feed(
        { type: 'onStatusChange', status: 'error' },
        { type: 'onError', code: 'E404' }
      );
      expect(markers()).toEqual(['evt-onError', 'evt-status-error']);
    });

    test('a second onError in one scenario is marked as repeated', () => {
      feed({ type: 'onError', code: 'E404' });
      expect(markers()).toEqual(['evt-onError']);
      feed({ type: 'onError', code: 'E404' });
      expect(markers()).toEqual(['evt-onError', 'evt-onError-repeated']);
    });
  });

  describe('volume', () => {
    test('unmuted is only derived after a real mute', () => {
      feed({ type: 'onVolumeChange', muted: false, volume: 0.9 });
      expect(markers()).toEqual([]);
      feed({ type: 'onVolumeChange', muted: true, volume: 1 });
      expect(markers()).toEqual(['evt-muted']);
      feed({ type: 'onVolumeChange', muted: false, volume: 1 });
      expect(markers()).toEqual(['evt-muted', 'evt-unmuted']);
      expect(lines()).toEqual([
        'onVolumeChange muted=false volume=0.9',
        'onVolumeChange muted=true volume=1',
        'onVolumeChange muted=false volume=1',
      ]);
    });

    test('an event that changes nothing is marked, also as the first one', () => {
      feed({ type: 'onVolumeChange', muted: false, volume: 1 }); // what a new player has
      expect(markers()).toEqual(['evt-volume-change-repeated']);

      eventLog.reset();
      feed(
        { type: 'onVolumeChange', muted: true, volume: 1 },
        { type: 'onVolumeChange', muted: false, volume: 1 },
        { type: 'onVolumeChange', muted: false, volume: 0.5 }
      );
      expect(markers()).not.toContain('evt-volume-change-repeated');
      feed({ type: 'onVolumeChange', muted: false, volume: 0.5 });
      expect(markers()).toContain('evt-volume-change-repeated');
    });

    test('low volume is marked at or below the threshold, and only while unmuted', () => {
      feed({
        type: 'onVolumeChange',
        muted: false,
        volume: VOLUME_LOW_THRESHOLD + 0.01,
      });
      feed({ type: 'onVolumeChange', muted: true, volume: 0.1 });
      expect(markers()).not.toContain('evt-volume-low');
      feed({
        type: 'onVolumeChange',
        muted: false,
        volume: VOLUME_LOW_THRESHOLD,
      });
      expect(markers()).toContain('evt-volume-low');
    });
  });

  test('rate markers match exactly the rates the controls set', () => {
    feed(
      { type: 'onPlaybackRateChange', rate: 1 },
      { type: 'onPlaybackRateChange', rate: 1.5 },
      { type: 'onPlaybackRateChange', rate: 0.25 }
    );
    expect(markers()).toEqual([]);
    feed({ type: 'onPlaybackRateChange', rate: 2 });
    expect(markers()).toEqual(['evt-rate-2x']);
    feed({ type: 'onPlaybackRateChange', rate: 0.5 });
    expect(markers()).toEqual(['evt-rate-0-5x', 'evt-rate-2x']);
    expect(lines()).toEqual([
      'onPlaybackRateChange 1',
      'onPlaybackRateChange 1.5',
      'onPlaybackRateChange 0.25',
      'onPlaybackRateChange 2',
      'onPlaybackRateChange 0.5',
    ]);
  });

  test('every fullscreen change comes after its will event', () => {
    const will = (fullscreen: boolean) =>
      feed({ type: 'fullscreenWillChange', fullscreen });
    const did = (fullscreen: boolean) =>
      feed({ type: 'onFullscreenChange', fullscreen });
    for (const fullscreen of [true, false, true]) {
      will(fullscreen);
      did(fullscreen);
    }
    expect(markers()).not.toContain('evt-fullscreen-will-events');
    will(false);
    did(false);
    expect(markers()).toContain('evt-fullscreen-will-events');
    expect(markers()).not.toContain('evt-fullscreen-will-missing');
    expect(markers()).not.toContain('evt-fullscreen-will-repeated');
  });

  test('a fullscreen change without its will event, or with two', () => {
    feed(
      { type: 'fullscreenWillChange', fullscreen: true },
      { type: 'onFullscreenChange', fullscreen: true },
      { type: 'onFullscreenChange', fullscreen: false }
    );
    expect(markers()).toContain('evt-fullscreen-will-missing');
    feed(
      { type: 'fullscreenWillChange', fullscreen: false },
      { type: 'fullscreenWillChange', fullscreen: false }
    );
    expect(markers()).toContain('evt-fullscreen-will-repeated');
  });

  test('a first frame counts for the new surface only after the switch', () => {
    feed({ type: 'onReadyToDisplay' });
    expect(markers()).not.toContain('evt-surface-switched-frame');
    feed({ type: 'surfaceSwitched' }, { type: 'onReadyToDisplay' });
    expect(markers()).toContain('evt-surface-switched-frame');
  });

  test('the native controls shown, hidden, shown again and gone with their view', () => {
    const visible = (value: boolean) =>
      feed({ type: 'onControlsVisibleChange', visible: value });
    visible(true);
    expect(markers()).toEqual(['evt-controls-shown']);
    visible(false);
    visible(true);
    expect(markers()).toEqual([
      'evt-controls-hidden',
      'evt-controls-shown',
      'evt-controls-shown-again',
    ]);
    feed({ type: 'view', phase: 'unmounted', currentTime: 3 });
    visible(false);
    expect(markers()).toContain('evt-controls-hidden-unmounted');
    expect(markers()).not.toContain('evt-controls-visible-repeated');
    visible(false);
    expect(markers()).toContain('evt-controls-visible-repeated');
  });

  test('controls hidden before they were shown are a repeated value', () => {
    feed({ type: 'onControlsVisibleChange', visible: false });
    expect(markers()).toContain('evt-controls-visible-repeated');
  });

  test('a first frame in fullscreen after the switch, or none, has its own marker', () => {
    feed({ type: 'surfaceFullscreenFrame', inFullscreen: true });
    expect(markers()).toEqual(['evt-surface-fullscreen-frame']);
    expect(lines()).toEqual(['first frame in fullscreen']);
  });

  test('no frame before fullscreen closed is a failure marker', () => {
    feed({ type: 'surfaceFullscreenFrame', inFullscreen: false });
    expect(markers()).toEqual(['evt-surface-fullscreen-no-frame']);
  });

  describe('loop', () => {
    test('the third onEnd verifies loop (AVPlayer reports every pass)', () => {
      feed({ type: 'onEnd' }, { type: 'onEnd' });
      expect(markers()).toEqual(['evt-onEnded']);
      feed({ type: 'onEnd' });
      expect(markers()).toContain('evt-loop-verified');
      expect(lines()).toEqual(['onEnded (#1)', 'onEnded (#2)', 'onEnded (#3)']);
    });

    test('a silent wrap-around verifies loop only while loop is enabled (ExoPlayer)', () => {
      const end = LOOP_WRAP_FROM_SECONDS + 1.5;
      const start = LOOP_WRAP_TO_SECONDS - 0.5;
      feed(
        { type: 'onProgress', currentTime: end },
        { type: 'onProgress', currentTime: start }
      );
      expect(markers()).not.toContain('evt-loop-verified');

      eventLog.setLoopEnabled(true);
      eventLog.setLoopEnabled(false);
      feed(
        { type: 'onProgress', currentTime: end },
        { type: 'onProgress', currentTime: start }
      );
      expect(markers()).not.toContain('evt-loop-verified');

      eventLog.setLoopEnabled(true);
      feed(
        { type: 'onProgress', currentTime: end },
        { type: 'onProgress', currentTime: start }
      );
      expect(markers()).toContain('evt-loop-verified');
    });

    test('the wrap-around bounds are exclusive', () => {
      eventLog.setLoopEnabled(true);
      feed(
        { type: 'onProgress', currentTime: LOOP_WRAP_FROM_SECONDS },
        { type: 'onProgress', currentTime: 0 },
        { type: 'onProgress', currentTime: 8 },
        { type: 'onProgress', currentTime: LOOP_WRAP_TO_SECONDS }
      );
      expect(markers()).not.toContain('evt-loop-verified');
    });

    test('a manual seek back to the start is not mistaken for a wrap', () => {
      eventLog.setLoopEnabled(true);
      feed(
        { type: 'onProgress', currentTime: 8 },
        { type: 'onSeek', seekTime: 0 },
        { type: 'onProgress', currentTime: 0 }
      );
      expect(markers()).not.toContain('evt-loop-verified');
      expect(markers()).toContain('evt-seek-back-landed');
      // The seek has been consumed; the next wrap is a real loop restart.
      feed(
        { type: 'onProgress', currentTime: 7.9 },
        { type: 'onProgress', currentTime: 0.3 }
      );
      expect(markers()).toContain('evt-loop-verified');
    });

    test('progress after btn-seek-1 stays above the wrap threshold', () => {
      eventLog.setLoopEnabled(true);
      feed(
        { type: 'onProgress', currentTime: 8 },
        { type: 'onProgress', currentTime: 1 }
      );
      expect(markers()).not.toContain('evt-loop-verified');
    });
  });
});

describe('lifecycle (ported from #4743)', () => {
  const replaceRequested = () =>
    feed({ type: 'replaceSource', phase: 'requested', source: 'hls' });

  test('the initial status marks idle only when it was idle', () => {
    feed({ type: 'initialStatus', status: 'loading' });
    expect(markers()).toEqual([]);
    feed({ type: 'initialStatus', status: 'idle' });
    expect(markers()).toEqual(['evt-initial-idle']);
    expect(lines()).toEqual(['initialStatus:loading', 'initialStatus:idle']);
  });

  test('only the first readyToPlay is judged against an earlier loading', () => {
    feed(
      { type: 'onStatusChange', status: 'readyToPlay' },
      { type: 'onStatusChange', status: 'loading' }, // a re-buffer
      { type: 'onStatusChange', status: 'readyToPlay' }
    );
    expect(markers()).toEqual([]);
    eventLog.reset();
    feed(
      { type: 'onStatusChange', status: 'loading' },
      { type: 'onStatusChange', status: 'readyToPlay' }
    );
    expect(markers()).toEqual(['evt-ready-after-loading']);
  });

  test('the duration marker accepts the fixture length within its tolerance', () => {
    feed({
      type: 'onLoad',
      duration:
        FIXTURE_DURATION_SECONDS + FIXTURE_DURATION_TOLERANCE_SECONDS + 0.01,
    });
    expect(markers()).toEqual(['evt-onLoad']);
    feed({
      type: 'onLoad',
      duration: FIXTURE_DURATION_SECONDS - FIXTURE_DURATION_TOLERANCE_SECONDS,
    });
    expect(markers()).toContain('evt-duration-fixture');
  });

  test('the replacement start is in order when it comes before the replacement onLoad', () => {
    feed({ type: 'onLoadStart' }, { type: 'onLoad', duration: 8 });
    replaceRequested();
    feed({ type: 'onLoadStart' }, { type: 'onLoad', duration: 8 });
    expect(markers()).toContain('evt-replacement-start-before-load');
    expect(markers()).not.toContain('evt-replacement-load-start-repeated');
  });

  test('a replacement start that comes after its onLoad, or never, is not in order', () => {
    replaceRequested();
    feed({ type: 'onLoad', duration: 8 }, { type: 'onLoadStart' });
    expect(markers()).toContain('evt-replacement-load-started');
    expect(markers()).not.toContain('evt-replacement-start-before-load');
    // A later onLoad (Android re-emits it on a re-buffer) must not repair the order.
    feed({ type: 'onLoad', duration: 8 });
    expect(markers()).not.toContain('evt-replacement-start-before-load');

    eventLog.reset();
    replaceRequested();
    feed({ type: 'onLoad', duration: 8 });
    expect(markers()).not.toContain('evt-replacement-start-before-load');
  });

  test('a second onLoadStart for one replacement is reported as repeated', () => {
    feed({ type: 'onLoadStart' });
    replaceRequested();
    feed({ type: 'onLoadStart' });
    expect(markers()).not.toContain('evt-replacement-load-start-repeated');
    feed({ type: 'onLoadStart' });
    expect(markers()).toContain('evt-replacement-load-start-repeated');
  });

  test('an onLoadStart counts as the replacement starting only after a replacement was requested', () => {
    // The first source's own onLoadStart is not a replacement.
    feed({ type: 'onLoadStart' });
    expect(markers()).not.toContain('evt-replacement-load-started');
    replaceRequested();
    feed({ type: 'onLoadStart' });
    expect(markers()).toContain('evt-replacement-load-started');
    expect(lines()).toContain('onLoadStart');
  });

  test('an onLoad counts as the replacement only after a replacement was requested', () => {
    // Android re-emits onLoad after a re-buffer or a replay: not a replacement.
    feed({ type: 'onLoad', duration: 8 }, { type: 'onLoad', duration: 8 });
    expect(markers()).not.toContain('evt-replacement-loaded');
    replaceRequested();
    feed({ type: 'onLoad', duration: 8 });
    expect(markers()).toContain('evt-replacement-loaded');
    expect(lines()[0]).toBe('onLoad duration=8 (#1)');
  });

  test('the first progress after the replacement onLoad must be near 0', () => {
    replaceRequested();
    feed({ type: 'onLoad', duration: 8 });
    // The position the previous clip ended at does not count as a restart.
    feed({ type: 'onProgress', currentTime: RELOAD_START_SECONDS });
    expect(markers()).not.toContain('evt-reloaded-from-start');
    // Only the FIRST progress after that onLoad is judged.
    feed({ type: 'onProgress', currentTime: 0.1 });
    expect(markers()).not.toContain('evt-reloaded-from-start');
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 0.1 }
    );
    expect(markers()).toContain('evt-reloaded-from-start');
  });

  test('a reload does not disturb a pending seek and vice versa', () => {
    replaceRequested();
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'onSeek', seekTime: 5 },
      { type: 'onProgress', currentTime: 5.2 }
    );
    expect(markers()).toContain('evt-seek-fwd-landed');
    expect(markers()).not.toContain('evt-reloaded-from-start');
  });

  test('an onEnd counts as the replacement ending only after a replacement was requested', () => {
    feed({ type: 'onEnd' }, { type: 'onEnd' });
    expect(markers()).toEqual(['evt-onEnded']);
    replaceRequested();
    feed({ type: 'onEnd' });
    expect(markers()).toContain('evt-ended-after-replace');
  });

  test('replaceSourceAsync phases mark resolved or rejected and are logged', () => {
    replaceRequested();
    expect(markers()).toEqual([]);
    feed({ type: 'replaceSource', phase: 'resolved', source: 'hls' });
    expect(markers()).toEqual(['evt-replace-resolved']);
    feed({ type: 'replaceSource', phase: 'rejected', source: 'hls' });
    expect(markers()).toEqual(['evt-replace-rejected', 'evt-replace-resolved']);
    expect(lines()).toEqual([
      'replaceSource(hls) requested',
      'replaceSource(hls) resolved',
      'replaceSource(hls) rejected',
    ]);
  });

  test('a replaceSourceAsync(null) request is not a replacement', () => {
    feed(
      { type: 'replaceSource', phase: 'requested', source: 'null' },
      { type: 'onLoad', duration: 8 },
      { type: 'onEnd' }
    );
    expect(markers()).toEqual([
      'evt-duration-fixture',
      'evt-onEnded',
      'evt-onLoad',
    ]);
  });

  test('the status read after a release marks idle only when it was idle', () => {
    feed({ type: 'statusAfterRelease', status: 'readyToPlay' });
    expect(markers()).toEqual([]);
    feed({ type: 'statusAfterRelease', status: 'idle' });
    expect(markers()).toEqual(['evt-idle-after-release']);
    expect(lines()).toEqual([
      'statusAfterRelease:readyToPlay',
      'statusAfterRelease:idle',
    ]);
  });

  test('status after the end is readyToPlay, after an error it is error (#5285)', () => {
    feed(
      { type: 'statusSettled', after: 'end', status: 'idle' },
      { type: 'statusSettled', after: 'error', status: 'idle' }
    );
    expect(markers()).toEqual([]);
    feed(
      { type: 'statusSettled', after: 'end', status: 'readyToPlay' },
      { type: 'statusSettled', after: 'error', status: 'error' }
    );
    expect(markers()).toEqual(['evt-error-status-held', 'evt-ready-after-end']);
    expect(lines()).toEqual([
      'status after end:idle',
      'status after error:idle',
      'status after end:readyToPlay',
      'status after error:error',
    ]);
  });

  test('a player that is still playing or buffering after an error is marked', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'onBuffer', buffering: true },
      { type: 'statusSettled', after: 'error', status: 'error' }
    );
    expect(markers()).toContain('evt-played-after-error');
    expect(markers()).toContain('evt-buffering-after-error');
  });

  test('so is one that starts later, until a replacement is requested', () => {
    const progress = {
      type: 'onProgress',
      currentTime: 1,
      bufferDuration: 1,
    } as const;
    feed(
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false },
      { type: 'onBuffer', buffering: false },
      { type: 'statusSettled', after: 'error', status: 'error' }
    );
    expect(markers()).not.toContain('evt-played-after-error');
    expect(markers()).not.toContain('evt-buffering-after-error');
    feed(progress);
    expect(markers()).toContain('evt-played-after-error');
  });

  test('a replacement that plays after the error is not marked', () => {
    feed(
      { type: 'onBuffer', buffering: false },
      { type: 'statusSettled', after: 'error', status: 'error' },
      { type: 'replaceSource', phase: 'requested', source: 'mp4' },
      { type: 'onBuffer', buffering: true },
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'onProgress', currentTime: 1, bufferDuration: 1 }
    );
    expect(markers()).not.toContain('evt-played-after-error');
    expect(markers()).not.toContain('evt-buffering-after-error');
  });

  test('a status that only fits the other event does not mark', () => {
    feed(
      { type: 'statusSettled', after: 'end', status: 'error' },
      { type: 'statusSettled', after: 'error', status: 'readyToPlay' }
    );
    expect(markers()).toEqual([]);
  });

  test('reset clears the lifecycle bookkeeping', () => {
    replaceRequested();
    feed(
      { type: 'onStatusChange', status: 'loading' },
      { type: 'onLoad', duration: 8 }
    );
    eventLog.reset();
    feed(
      { type: 'onLoad', duration: 8 }, // no replacement requested any more
      { type: 'onProgress', currentTime: 0.1 }, // no reload pending
      { type: 'onEnd' },
      { type: 'onStatusChange', status: 'readyToPlay' } // loading not seen any more
    );
    expect(markers()).toEqual([
      'evt-duration-fixture',
      'evt-onEnded',
      'evt-onLoad',
      'evt-onProgress',
    ]);
  });
});

describe('video track markers', () => {
  const tracks = [
    { id: 'hi', height: 360 },
    { id: 'mid', height: 180 },
    { id: 'low', height: 90 },
  ];

  test('listing, pinning the lowest rendition, then clearing the pin sets the markers in order', () => {
    feed({ type: 'onVideoTrackChange', tracks });
    expect(markers()).toEqual(['evt-video-tracks-listed']);

    feed({ type: 'onVideoTrackChange', tracks, selectedTrackId: 'low' });
    expect(markers()).toEqual([
      'evt-video-track-pinned',
      'evt-video-tracks-listed',
    ]);

    feed({ type: 'onVideoTrackChange', tracks });
    expect(markers()).toEqual([
      'evt-video-track-auto',
      'evt-video-track-pinned',
      'evt-video-tracks-listed',
    ]);
  });

  test('pinning a rendition other than the lowest does not count as pinned', () => {
    feed({ type: 'onVideoTrackChange', tracks, selectedTrackId: 'mid' });
    expect(markers()).toEqual(['evt-video-tracks-listed']);
  });

  test('automatic selection alone is not a restore: it needs a pin first', () => {
    feed({ type: 'onVideoTrackChange', tracks });
    feed({ type: 'onVideoTrackChange', tracks });
    expect(markers()).toEqual(['evt-video-tracks-listed']);
  });

  test('a partial rendition list is not the full ladder', () => {
    feed({
      type: 'onVideoTrackChange',
      tracks: tracks.slice(1),
      selectedTrackId: 'low',
    });
    expect(markers()).toEqual([]);
  });
});

describe('fullscreen orientation markers (#5286)', () => {
  test('landscape in fullscreen, held, then portrait after the exit', () => {
    feed(
      { type: 'windowOrientation', landscape: false, fullscreen: false },
      { type: 'onFullscreenChange', fullscreen: true },
      { type: 'windowOrientation', landscape: false, fullscreen: true },
      { type: 'windowOrientation', landscape: true, fullscreen: true }
    );
    expect(markers()).toEqual([
      'evt-fullscreen-entered',
      'evt-fullscreen-landscape',
    ]);
    feed(
      { type: 'onFullscreenChange', fullscreen: false },
      { type: 'windowOrientation', landscape: true, fullscreen: false },
      { type: 'windowOrientation', landscape: false, fullscreen: false }
    );
    expect(markers()).toEqual([
      'evt-fullscreen-entered',
      'evt-fullscreen-exited',
      'evt-fullscreen-landscape',
      'evt-portrait-after-exit',
    ]);
  });

  test('portrait in fullscreen after landscape means the lock was lost', () => {
    feed(
      { type: 'windowOrientation', landscape: true, fullscreen: true },
      { type: 'windowOrientation', landscape: false, fullscreen: true }
    );
    expect(markers()).toContain('evt-fullscreen-turned-portrait');
  });

  test('portrait before fullscreen is not a portrait after the exit', () => {
    feed({ type: 'windowOrientation', landscape: false, fullscreen: false });
    expect(markers()).toEqual([]);
  });
});

describe('audio track markers', () => {
  const en = { language: 'en' };
  const es = { language: 'es' };

  test('the alternate track is marked once it is selected out of two, then the default restore', () => {
    feed({
      type: 'onAudioTrackChange',
      tracks: [
        { ...en, selected: false },
        { ...es, selected: true },
      ],
    });
    expect(markers()).toEqual(['evt-audio-alt-selected']);
    feed({
      type: 'onAudioTrackChange',
      tracks: [
        { ...en, selected: true },
        { ...es, selected: false },
      ],
    });
    expect(markers()).toEqual([
      'evt-audio-alt-selected',
      'evt-audio-default-restored',
    ]);
  });

  test('a replacement source that lists both tracks is marked, the first source is not (#5291)', () => {
    const both = [
      { ...en, selected: true },
      { ...es, selected: false },
    ];
    feed({ type: 'onAudioTrackChange', tracks: both });
    expect(markers()).not.toContain('evt-audio-tracks-after-replace');
    feed(
      { type: 'replaceSource', phase: 'requested', source: 'audio-tracks' },
      { type: 'onAudioTrackChange', tracks: [] } // Android: the list empties first
    );
    expect(markers()).not.toContain('evt-audio-tracks-after-replace');
    feed({ type: 'onAudioTrackChange', tracks: both });
    expect(markers()).toContain('evt-audio-tracks-after-replace');
  });

  test('the default track alone never sets either marker (not a real restore)', () => {
    feed({
      type: 'onAudioTrackChange',
      tracks: [
        { ...en, selected: true },
        { ...es, selected: false },
      ],
    });
    expect(markers()).toEqual([]);
  });

  test('a single listed track does not count as the alternate being selected', () => {
    feed({ type: 'onAudioTrackChange', tracks: [{ ...es, selected: true }] });
    expect(markers()).toEqual([]);
  });
});

describe('fullscreen', () => {
  test('onFullscreenChange marks entered and exited', () => {
    feed(
      { type: 'onFullscreenChange', fullscreen: true },
      { type: 'onFullscreenChange', fullscreen: false }
    );
    expect(markers()).toEqual([
      'evt-fullscreen-entered',
      'evt-fullscreen-exited',
    ]);
  });

  test('a second round is counted only in order: entered, exited, entered, exited', () => {
    feed(
      { type: 'onFullscreenChange', fullscreen: true },
      { type: 'onFullscreenChange', fullscreen: false }
    );
    expect(markers()).not.toContain('evt-fullscreen-reentered');
    feed({ type: 'onFullscreenChange', fullscreen: true });
    expect(markers()).toContain('evt-fullscreen-reentered');
    expect(markers()).not.toContain('evt-fullscreen-exited-again');
    feed({ type: 'onFullscreenChange', fullscreen: false });
    expect(markers()).toContain('evt-fullscreen-exited-again');
  });

  test('entries without a reported exit between them are not a re-entry', () => {
    feed(
      { type: 'onFullscreenChange', fullscreen: true },
      { type: 'onFullscreenChange', fullscreen: true }
    );
    expect(markers()).toEqual(['evt-fullscreen-entered']);
    // An exit that follows is the first one, not the second.
    feed({ type: 'onFullscreenChange', fullscreen: false });
    expect(markers()).not.toContain('evt-fullscreen-exited-again');
  });

  test('the settle after a back-to-back enter and exit marks only its own marker', () => {
    feed({ type: 'fullscreenQuickPairSettled' });
    expect(markers()).toEqual(['evt-fullscreen-quick-pair-settled']);
  });

  test('a ref call that threw marks evt-fullscreen-call-failed and logs the message', () => {
    feed({
      type: 'fullscreenCallFailed',
      call: 'exitFullscreen',
      message: 'boom',
    });
    expect(markers()).toEqual(['evt-fullscreen-call-failed']);
    expect(lines()).toEqual(['exitFullscreen() threw: boom']);
  });
});

describe('progress interval', () => {
  const progressEvery = (step: number, count: number, from = 0) =>
    Array.from({ length: count }, (_, i) => ({
      type: 'onProgress' as const,
      currentTime: from + i * step,
    }));

  test('progress about once a second marks evt-progress-sparse', () => {
    feed(...progressEvery(1, PROGRESS_SPARSE_GAPS + 1));
    expect(markers()).toContain('evt-progress-sparse');
  });

  test('the default intervals never do', () => {
    feed(...progressEvery(0.25, 30));
    feed(...progressEvery(0.5, 15, 10));
    expect(markers()).not.toContain('evt-progress-sparse');
  });

  test('a short gap restarts the count', () => {
    feed(...progressEvery(1, PROGRESS_SPARSE_GAPS), {
      type: 'onProgress',
      currentTime:
        PROGRESS_SPARSE_GAPS - 1 + PROGRESS_SPARSE_MIN_GAP_SECONDS / 2,
    });
    expect(markers()).not.toContain('evt-progress-sparse');
  });

  test('a seek is not a gap', () => {
    feed(
      { type: 'onProgress', currentTime: 0 },
      { type: 'onSeek', seekTime: 5 },
      { type: 'onProgress', currentTime: 5 },
      { type: 'onProgress', currentTime: 5.25 }
    );
    expect(markers()).not.toContain('evt-progress-sparse');
  });
});

describe('the shape in onLoad', () => {
  test('a wide video is landscape-right', () => {
    feed({
      type: 'loadedShape',
      width: 640,
      height: 360,
      orientation: 'landscape-right',
    });
    expect(markers()).toEqual(['evt-orientation-landscape']);
  });

  test('unknown counts only for a size that is known', () => {
    const unknown = { type: 'loadedShape', orientation: 'unknown' } as const;
    feed({ ...unknown, width: 0, height: 0 });
    expect(markers()).toEqual([]);
    feed({ ...unknown, width: 640, height: 360 });
    expect(markers()).toEqual(['evt-orientation-unknown']);
  });
});

describe('poster', () => {
  test('drawn, hidden after the first frame, and the same for the next source', () => {
    feed({ type: 'poster', step: 'drawn' });
    expect(markers()).toContain('evt-poster-drawn');
    feed({ type: 'onReadyToDisplay' }, { type: 'poster', step: 'gone' });
    expect(markers()).toContain('evt-poster-hidden');
    expect(markers()).not.toContain('evt-poster-back');
    feed(
      { type: 'replaceSource', phase: 'requested', source: 'poster' },
      { type: 'poster', step: 'drawn' }
    );
    expect(markers()).toContain('evt-poster-back');
    expect(markers()).not.toContain('evt-poster-back-hidden');
    feed({ type: 'onReadyToDisplay' }, { type: 'poster', step: 'gone' });
    expect(markers()).toContain('evt-poster-back-hidden');
    expect(markers()).not.toContain('evt-poster-dropped-early');
  });

  test('gone before the first frame is dropped early, not hidden', () => {
    feed({ type: 'poster', step: 'drawn' }, { type: 'poster', step: 'gone' });
    expect(markers()).toContain('evt-poster-dropped-early');
    expect(markers()).not.toContain('evt-poster-hidden');
  });

  test('a poster drawn over the first frame does not count', () => {
    feed({ type: 'onReadyToDisplay' }, { type: 'poster', step: 'drawn' });
    expect(markers()).not.toContain('evt-poster-drawn');
  });
});

describe('loader', () => {
  test('a loader that covers the held load marks shown, before-load, hidden and held', () => {
    feed({ type: 'loader', shown: true, at: 1000 });
    expect(markers()).toEqual(['evt-loader-before-load', 'evt-loader-shown']);
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'loader', shown: false, at: 1000 + LOADER_SOURCE_HOLD_MS + 300 }
    );
    expect(markers()).toContain('evt-loader-hidden');
    expect(markers()).toContain('evt-loader-held');
    expect(lines()).toEqual([
      'loader shown',
      'onLoad duration=8 (#1)',
      `loader hidden after ${LOADER_SOURCE_HOLD_MS + 300} ms`,
    ]);
  });

  test('a loader taken off right after it mounted is hidden but not held', () => {
    feed(
      { type: 'loader', shown: true, at: 1000 },
      { type: 'loader', shown: false, at: 1000 + LOADER_HELD_MIN_MS - 1 }
    );
    expect(markers()).toContain('evt-loader-hidden');
    expect(markers()).not.toContain('evt-loader-held');
  });

  test('progress at 0 s while the source loads does not stop before-load (Android)', () => {
    feed(
      { type: 'onProgress', currentTime: 0 },
      { type: 'onProgress', currentTime: 0 },
      { type: 'loader', shown: true, at: 1 }
    );
    expect(markers()).toContain('evt-loader-before-load');
  });

  test('a loader that first mounts after onLoad or progress is not before-load', () => {
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'loader', shown: true, at: 1 }
    );
    expect(markers()).toContain('evt-loader-shown');
    expect(markers()).not.toContain('evt-loader-before-load');

    eventLog.reset();
    feed(
      { type: 'onProgress', currentTime: 0.2 },
      { type: 'loader', shown: true, at: 1 }
    );
    expect(markers()).not.toContain('evt-loader-before-load');
  });

  test('hidden is only marked after the loader was shown', () => {
    feed({ type: 'loader', shown: false, at: 5000 });
    expect(markers()).not.toContain('evt-loader-hidden');
    expect(markers()).not.toContain('evt-loader-held');
  });
  test('a loader mounted after onError is back, and back-hidden once it goes', () => {
    feed(
      { type: 'loader', shown: true, at: 1 },
      { type: 'onError', code: 'source/missing-read-file-permission' },
      { type: 'loader', shown: false, at: 2 }
    );
    expect(markers()).not.toContain('evt-loader-back');
    feed({ type: 'loader', shown: true, at: 3 });
    expect(markers()).toContain('evt-loader-back');
    expect(markers()).not.toContain('evt-loader-back-hidden');
    feed({ type: 'loader', shown: false, at: 4 });
    expect(markers()).toContain('evt-loader-back-hidden');
  });

  test('a loader that first mounts right after onError is not back', () => {
    feed(
      { type: 'onError', code: 'player/playback-failed' },
      { type: 'loader', shown: true, at: 1 },
      { type: 'loader', shown: false, at: 1300 }
    );
    expect(markers()).not.toContain('evt-loader-back');
    expect(markers()).not.toContain('evt-loader-back-hidden');
  });

  test('a loader that never went away is not back', () => {
    feed(
      { type: 'loader', shown: true, at: 1 },
      { type: 'onError', code: 'source/missing-read-file-permission' },
      { type: 'loader', shown: false, at: 2000 }
    );
    expect(markers()).not.toContain('evt-loader-back');
    expect(markers()).not.toContain('evt-loader-back-hidden');
  });

  test('the asset information is marked only with a file size where it was read', () => {
    const info = {
      type: 'assetInformation',
      width: 640,
      height: 360,
      duration: 8.01,
      fileSize: BigInt(211765),
    } as const;
    feed({ ...info, duration: NaN }, { ...info, fileSize: BigInt(-1) });
    expect(markers()).toEqual([]);
    feed(info);
    expect(markers()).toEqual(['evt-asset-information-ok']);
  });

  test('the size of a turned clip has no sign, and its orientation is the right one', () => {
    const size = (
      rotation: 90 | 180,
      width: number,
      height: number,
      orientation: string,
      unturned = false
    ) =>
      feed({
        type: 'rotatedSize',
        rotation,
        from: 'info',
        width,
        height,
        orientation,
        unturned,
      });
    size(90, -360, 640, 'portrait');
    size(90, 640, 360, 'portrait');
    size(90, 360, 640, 'landscape-right');
    size(180, -640, -360, 'landscape-left');
    size(180, 640, 360, 'portrait-upside-down');
    expect(markers()).toEqual([]);
    size(90, 360, 640, 'portrait');
    expect(markers()).toEqual(['evt-rotated-90-info']);
    size(180, 640, 360, 'landscape-left');
    expect(markers()).toContain('evt-rotated-180-info');
    eventLog.reset();
    size(90, 640, 360, 'portrait', true);
    expect(markers()).toEqual(['evt-rotated-90-info']);
  });

  test('a load that ends in the background is marked', () => {
    feed({ type: 'loadInBackground' });
    expect(markers()).toEqual(['evt-load-in-background']);
  });

  test('the buffer configs are marked only when none failed', () => {
    feed({ type: 'bufferConfigs', failures: ['{} threw'] });
    expect(markers()).toEqual([]);
    feed({ type: 'bufferConfigs', failures: [] });
    expect(markers()).toEqual(['evt-buffer-configs-ok']);
  });

  test('a position reported in the background is marked', () => {
    feed({ type: 'progressInBackground', currentTime: 1.25 });
    expect(markers()).toEqual(['evt-progress-in-background']);
    expect(lines()[0]).toBe('position 1.3 in the background');
  });

  test("the asset information is marked only for the fixture clip's", () => {
    feed({ type: 'assetInformation', width: 640, height: 360, duration: NaN });
    feed({ type: 'assetInformation', width: NaN, height: NaN, duration: -1 });
    feed({ type: 'assetInformation', width: 320, height: 180, duration: 8 });
    expect(markers()).toEqual([]);
    feed({ type: 'assetInformation', width: 640, height: 360, duration: 8.01 });
    expect(markers()).toEqual(['evt-asset-information-ok']);
    feed({ type: 'assetInformation', width: NaN, height: NaN, duration: 8 });
    expect(markers()).toContain('evt-asset-information-no-size');
  });

  test('a view mounted after the failure is marked', () => {
    feed({ type: 'lateViewMounted' });
    expect(markers()).toEqual(['evt-late-view-mounted']);
  });
});

describe('players that change views', () => {
  test('the move and the first frame of each player after it are marked apart', () => {
    feed({ type: 'viewsMoved' });
    expect(markers()).toEqual(['evt-views-moved']);
    feed({ type: 'frameAfterMove', player: 'first' });
    expect(markers()).toEqual([
      'evt-frame-after-move-first',
      'evt-views-moved',
    ]);
    feed({ type: 'frameAfterMove', player: 'second' });
    expect(markers()).toEqual([
      'evt-frame-after-move-first',
      'evt-frame-after-move-second',
      'evt-views-moved',
    ]);
  });
});

describe('session', () => {
  test('a handler bound to the current scenario applies its events', () => {
    const handle = eventLog.forSession();
    handle({ type: 'onEnd' });
    expect(markers()).toEqual(['evt-onEnded']);
  });

  test("after a reset, the previous scenario's handler changes nothing", () => {
    const previous = eventLog.forSession();
    eventLog.reset(); // the next scenario starts
    const current = eventLog.forSession();
    previous({ type: 'onError', code: 'player/playback-failed' });
    expect(markers()).toEqual([]);
    current({ type: 'onEnd' });
    expect(markers()).toEqual(['evt-onEnded']);
  });
});

describe('start position', () => {
  test('only the first progress of the scenario tells where playback started', () => {
    feed({
      type: 'onProgress',
      currentTime: START_POSITION_LANDED_SECONDS + 1,
    });
    expect(markers()).toContain('evt-started-at-position');
  });

  test('playback that started at 0 never satisfies it, however far it gets', () => {
    feed(
      { type: 'onProgress', currentTime: 0.1 },
      { type: 'onProgress', currentTime: START_POSITION_LANDED_SECONDS + 1 }
    );
    expect(markers()).not.toContain('evt-started-at-position');
  });
});

describe('crop', () => {
  test('an onLoad with the length of the cropped part marks evt-duration-crop', () => {
    feed({ type: 'onLoad', duration: CROP_DURATION_SECONDS + 0.2 });
    expect(markers()).toContain('evt-duration-crop');
  });

  test('the whole 8 s clip is not the cropped part', () => {
    feed({ type: 'onLoad', duration: FIXTURE_DURATION_SECONDS });
    expect(markers()).not.toContain('evt-duration-crop');
  });

  test('progress past the reported duration marks evt-progress-past-duration', () => {
    feed(
      { type: 'onLoad', duration: CROP_DURATION_SECONDS },
      { type: 'onProgress', currentTime: CROP_DURATION_SECONDS }
    );
    expect(markers()).not.toContain('evt-progress-past-duration');
    feed({
      type: 'onProgress',
      currentTime:
        CROP_DURATION_SECONDS + PAST_DURATION_TOLERANCE_SECONDS + 0.1,
    });
    expect(markers()).toContain('evt-progress-past-duration');
  });

  test('progress before any onLoad, or with an unknown duration, is not judged', () => {
    feed({ type: 'onProgress', currentTime: 100 });
    feed(
      { type: 'onLoad', duration: NaN },
      { type: 'onProgress', currentTime: 100 }
    );
    expect(markers()).not.toContain('evt-progress-past-duration');
  });
});

describe('audio focus', () => {
  test('a loss marks evt-audio-focus-lost, the focus coming back evt-audio-focus-regained', () => {
    feed({ type: 'onAudioFocusChange', hasAudioFocus: false });
    expect(markers()).toContain('evt-audio-focus-lost');
    expect(markers()).not.toContain('evt-audio-focus-regained');
    feed({ type: 'onAudioFocusChange', hasAudioFocus: true });
    expect(markers()).toContain('evt-audio-focus-regained');
    expect(lines()).toEqual([
      'onAudioFocusChange false',
      'onAudioFocusChange true',
    ]);
  });

  test('focus that was never lost is not regained', () => {
    feed({ type: 'onAudioFocusChange', hasAudioFocus: true });
    expect(markers()).not.toContain('evt-audio-focus-regained');
  });
});

describe('request count', () => {
  test('the first request and one retry mark evt-retried-once', () => {
    feed({ type: 'requestCount', count: RETRIED_ONCE_REQUESTS });
    expect(markers()).toContain('evt-retried-once');
    expect(lines()).toEqual([`requests: ${RETRIED_ONCE_REQUESTS}`]);
  });

  test('the default retry count does not', () => {
    feed({ type: 'requestCount', count: 4 });
    expect(markers()).not.toContain('evt-retried-once');
  });
});

describe('cache management (mp4-cache-manage)', () => {
  test('each step marks only when the cache reported what the step promises', () => {
    feed(
      { type: 'cache', step: 'filled', size: 1000 },
      { type: 'cache', step: 'removed', removed: true, size: 0 },
      { type: 'cache', step: 'cleared', size: 0 },
      {
        type: 'cache',
        step: 'limited',
        sizeBefore: 2000,
        bytes: 1500,
        size: 1000,
        olderLeft: false,
      }
    );
    expect(markers()).toEqual([
      'evt-cache-cleared',
      'evt-cache-filled',
      'evt-cache-newest-kept',
      'evt-cache-removed',
      'evt-cache-within-limit',
    ]);
  });

  test('an empty cache, a failed remove, files left after clear or above the limit do not mark', () => {
    feed(
      { type: 'cache', step: 'filled', size: 0 },
      { type: 'cache', step: 'removed', removed: false, size: 0 },
      { type: 'cache', step: 'removed', removed: true, size: 10 },
      { type: 'cache', step: 'cleared', size: 10 },
      {
        type: 'cache',
        step: 'limited',
        sizeBefore: 1000,
        bytes: 500,
        size: 600,
        olderLeft: false,
      }
    );
    expect(markers()).toEqual([]);
  });

  test('a limit that was never below the size proves nothing', () => {
    feed({
      type: 'cache',
      step: 'limited',
      sizeBefore: 0,
      bytes: 0,
      size: 0,
      olderLeft: false,
    });
    expect(markers()).not.toContain('evt-cache-within-limit');
  });

  test('within the limit is not the newest kept when the older file is left or nothing is', () => {
    const limited = {
      type: 'cache',
      step: 'limited',
      sizeBefore: 2000,
      bytes: 1500,
    } as const;
    feed({ ...limited, size: 1000, olderLeft: true });
    feed({ ...limited, size: 0, olderLeft: false });
    expect(markers()).toEqual(['evt-cache-within-limit']);
  });

  test('a failed call has its own marker and line', () => {
    feed({ type: 'cacheFailed', message: 'TypeError: not a function' });
    expect(markers()).toEqual(['evt-cache-call-failed']);
    expect(lines()).toEqual(['cache call failed: TypeError: not a function']);
  });
});

describe('seek checks', () => {
  test('steps whose event and position are near the expected time pass both markers', () => {
    feed(
      {
        type: 'seekCheck',
        label: 'a',
        eventTime: 3,
        position: 3.1,
        expected: 3,
      },
      { type: 'seekCheck', label: 'b', eventTime: 0, position: 0, expected: 0 },
      { type: 'seekChecksDone' }
    );
    expect(markers()).toContain('evt-seek-events-ok');
    expect(markers()).toContain('evt-seek-positions-ok');
  });

  test('an event past the end or a missing event is a mismatch; the positions can still pass', () => {
    feed(
      {
        type: 'seekCheck',
        label: 'a',
        eventTime: 100,
        position: 8,
        expected: 8,
      },
      {
        type: 'seekCheck',
        label: 'b',
        eventTime: null,
        position: 0,
        expected: 0,
      },
      { type: 'seekChecksDone' }
    );
    expect(markers()).toContain('evt-seek-event-mismatch');
    expect(markers()).not.toContain('evt-seek-events-ok');
    expect(markers()).toContain('evt-seek-positions-ok');
  });

  test('a position off by more than the tolerance is a mismatch', () => {
    feed(
      {
        type: 'seekCheck',
        label: 'a',
        eventTime: 5,
        position: 5 + SEEK_CHECK_TOLERANCE_SECONDS + 0.05,
        expected: 5,
      },
      { type: 'seekChecksDone' }
    );
    expect(markers()).toContain('evt-seek-position-mismatch');
    expect(markers()).not.toContain('evt-seek-positions-ok');
  });

  test('done without any step marks nothing ok', () => {
    feed({ type: 'seekChecksDone' });
    expect(markers()).toEqual([]);
  });
});

describe('onPlaybackStateChange repeats', () => {
  test('alternating states are not a repeat', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: true },
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false },
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false }
    );
    expect(markers()).not.toContain('evt-playback-state-repeated');
  });

  test('the same isPlaying with another isBuffering is not a repeat', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: true },
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false }
    );
    expect(markers()).not.toContain('evt-playback-state-repeated');
  });

  test('the same state twice in a row is a repeat', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'onBuffer', buffering: false },
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false }
    );
    expect(markers()).toContain('evt-playback-state-repeated');
  });
});

describe('external subtitles', () => {
  const listed = [
    { id: 'external-0', language: 'en', selected: false },
    { id: 'external-1', language: 'es', selected: false },
  ];
  const expectedLanguages = ['en', 'es'];

  test('a complete list marks the count, the languages and the default selection', () => {
    feed({ type: 'textTracks', tracks: listed, expectedLanguages });
    expect(markers()).toEqual([
      'evt-text-track-default-none',
      'evt-text-track-languages-ok',
      'evt-text-track-languages-present',
      'evt-text-tracks-listed',
    ]);
    expect(lines()).toEqual(['textTracks external-0:en external-1:es']);
  });

  test('language tags are compared by their base language, in any order', () => {
    feed({
      type: 'textTracks',
      tracks: [
        { id: 'external-1', language: 'es-ES', selected: false },
        { id: 'external-0', language: 'EN_us', selected: true },
      ],
      expectedLanguages,
    });
    expect(markers()).toEqual([
      'evt-text-track-default-selected',
      'evt-text-track-languages-ok',
      'evt-text-track-languages-present',
      'evt-text-tracks-listed',
    ]);
  });

  test('a short list, a wrong language or a missing language marks neither', () => {
    feed({ type: 'textTracks', tracks: listed.slice(0, 1), expectedLanguages });
    expect(markers()).toEqual(['evt-text-track-default-none']);

    eventLog.reset();
    feed({
      type: 'textTracks',
      tracks: [
        listed[0]!,
        { id: 'external-1', language: 'fr', selected: false },
      ],
      expectedLanguages,
    });
    expect(markers()).toEqual([
      'evt-text-track-default-none',
      'evt-text-tracks-listed',
    ]);

    eventLog.reset();
    feed({
      type: 'textTracks',
      tracks: [listed[0]!, { id: 'external-1', selected: false }],
      expectedLanguages,
    });
    expect(markers()).toEqual([
      'evt-text-track-default-none',
      'evt-text-tracks-listed',
    ]);
  });

  test('languages-present needs every expected language, and tolerates extra tracks', () => {
    // A player-provided track next to the external one (no language): present, not exact.
    feed({
      type: 'textTracks',
      tracks: [
        { id: 'text-0', selected: false },
        { id: 'external-1', language: 'es', selected: false },
      ],
      expectedLanguages: ['es'],
    });
    expect(markers()).toEqual([
      'evt-text-track-default-none',
      'evt-text-track-languages-present',
    ]);

    eventLog.reset();
    feed({
      type: 'textTracks',
      tracks: [{ id: 'external-0', language: 'en', selected: false }],
      expectedLanguages: ['es'],
    });
    expect(markers()).toEqual([
      'evt-text-track-default-none',
      'evt-text-tracks-listed',
    ]);

    // Nothing expected proves nothing.
    eventLog.reset();
    feed({ type: 'textTracks', tracks: [], expectedLanguages: [] });
    expect(markers()).not.toContain('evt-text-track-languages-present');
  });

  test('a change before any request is the platform default and marks nothing', () => {
    feed(
      { type: 'textTracks', tracks: listed, expectedLanguages },
      {
        type: 'onTrackChange',
        id: 'external-0',
        language: 'en',
        selectedId: 'external-0',
      }
    );
    expect(markers()).not.toContain('evt-track-change-selected');
    expect(markers()).not.toContain('evt-track-change-repeated');
  });

  test('select then clear: one change each, ids agree with the list and the getter', () => {
    feed(
      { type: 'textTracks', tracks: listed, expectedLanguages },
      { type: 'textTrackSelect', id: 'external-1' },
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      }
    );
    expect(markers()).toEqual([
      'evt-selected-id-matches-list',
      'evt-text-track-default-none',
      'evt-text-track-languages-ok',
      'evt-text-track-languages-present',
      'evt-text-tracks-listed',
      'evt-track-change-selected',
    ]);
    feed(
      { type: 'textTrackClear' },
      { type: 'onTrackChange', id: null, language: null, selectedId: null }
    );
    expect(markers()).toContain('evt-track-cleared');
    expect(markers()).not.toContain('evt-track-change-repeated');
  });

  test('undefined in place of a track is neither a selection nor a cleared track', () => {
    feed(
      { type: 'textTracks', tracks: listed, expectedLanguages },
      { type: 'textTrackSelect', id: 'external-0' },
      {
        type: 'onTrackChange',
        id: 'undefined',
        language: null,
        selectedId: null,
      }
    );
    expect(markers()).not.toContain('evt-track-change-selected');
    feed(
      {
        type: 'onTrackChange',
        id: 'external-0',
        language: 'en',
        selectedId: 'external-0',
      },
      { type: 'textTrackClear' },
      {
        type: 'onTrackChange',
        id: 'undefined',
        language: null,
        selectedId: null,
      }
    );
    expect(markers()).toContain('evt-track-change-selected');
    expect(markers()).not.toContain('evt-track-cleared');
  });

  test('the id must be the requested one, be in the list and match the getter', () => {
    const select = { type: 'textTrackSelect', id: 'external-1' } as const;
    // Another track than the requested one.
    feed({ type: 'textTracks', tracks: listed, expectedLanguages }, select, {
      type: 'onTrackChange',
      id: 'external-0',
      language: 'en',
      selectedId: 'external-0',
    });
    expect(markers()).toContain('evt-track-change-selected');
    expect(markers()).not.toContain('evt-selected-id-matches-list');

    // The getter still reports something else.
    eventLog.reset();
    feed({ type: 'textTracks', tracks: listed, expectedLanguages }, select, {
      type: 'onTrackChange',
      id: 'external-1',
      language: 'es',
      selectedId: null,
    });
    expect(markers()).not.toContain('evt-selected-id-matches-list');

    // An id that was never listed.
    eventLog.reset();
    feed(
      { type: 'textTracks', tracks: listed.slice(0, 1), expectedLanguages },
      select,
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      }
    );
    expect(markers()).not.toContain('evt-selected-id-matches-list');
  });

  test('a second change for one request marks evt-track-change-repeated', () => {
    feed(
      { type: 'textTrackSelect', id: 'external-1' },
      { type: 'onTrackChange', id: null, language: null, selectedId: null },
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      }
    );
    expect(markers()).toContain('evt-track-change-repeated');
  });

  test('a new request starts a new count', () => {
    feed(
      { type: 'textTrackSelect', id: 'external-1' },
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      },
      { type: 'textTrackClear' },
      { type: 'onTrackChange', id: null, language: null, selectedId: null },
      { type: 'textTrackSelect', id: 'external-1' },
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      }
    );
    expect(markers()).not.toContain('evt-track-change-repeated');
  });

  test('a clear only counts after a selection was reported', () => {
    feed(
      { type: 'textTrackClear' },
      { type: 'onTrackChange', id: null, language: null, selectedId: null }
    );
    expect(markers()).not.toContain('evt-track-cleared');
  });

  test('a select with no match in the list requests nothing', () => {
    feed(
      { type: 'textTrackSelect', id: null },
      {
        type: 'onTrackChange',
        id: 'external-1',
        language: 'es',
        selectedId: 'external-1',
      }
    );
    expect(markers()).toEqual([]);
    expect(lines()[0]).toBe('selectTextTrack no match in the list');
  });
});

describe('buffer ahead (bufferDuration)', () => {
  const duration = 8;

  test('an amount ahead of the playhead marks only evt-buffer-ahead-positive', () => {
    feed(
      { type: 'onLoad', duration },
      { type: 'onProgress', currentTime: 0.5, bufferDuration: 7.5 },
      { type: 'onProgress', currentTime: 4, bufferDuration: 4 },
      { type: 'onProgress', currentTime: 8, bufferDuration: 0 }
    );
    expect(markers()).toContain('evt-buffer-ahead-positive');
    expect(markers()).not.toContain('evt-buffer-ahead-negative');
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
  });

  test('zero all the way never marks evt-buffer-ahead-positive', () => {
    feed(
      { type: 'onLoad', duration },
      { type: 'onProgress', currentTime: 1, bufferDuration: 0 },
      { type: 'onProgress', currentTime: 2, bufferDuration: Number.NaN }
    );
    expect(markers()).not.toContain('evt-buffer-ahead-positive');
    expect(markers()).not.toContain('evt-buffer-ahead-negative');
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
  });

  test('a negative value marks evt-buffer-ahead-negative', () => {
    feed(
      { type: 'onLoad', duration },
      { type: 'onProgress', currentTime: 3, bufferDuration: -0.1 }
    );
    expect(markers()).toContain('evt-buffer-ahead-negative');
  });

  test('the end position of the buffer reported as bufferDuration is caught', () => {
    // iOS before #5246: the whole 8 s clip is buffered, so the value stays at 8.
    feed(
      { type: 'onLoad', duration },
      { type: 'onProgress', currentTime: 0.5, bufferDuration: 8 }
    );
    // Within the tolerance while playback is this close to the start...
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
    feed({
      type: 'onProgress',
      currentTime: BUFFER_AHEAD_TOLERANCE_SECONDS + 0.5,
      bufferDuration: 8,
    });
    // ...and past it as soon as currentTime exceeds the tolerance.
    expect(markers()).toContain('evt-buffer-ahead-beyond-duration');
  });

  test('the tolerance is inclusive', () => {
    feed(
      { type: 'onLoad', duration },
      {
        type: 'onProgress',
        currentTime: 4,
        bufferDuration: 4 + BUFFER_AHEAD_TOLERANCE_SECONDS,
      }
    );
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
  });

  test('without a usable duration the rule is not applied', () => {
    feed({ type: 'onProgress', currentTime: 4, bufferDuration: 100 });
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
    feed(
      { type: 'onLoad', duration: Number.NaN },
      { type: 'onProgress', currentTime: 4, bufferDuration: 100 }
    );
    expect(markers()).not.toContain('evt-buffer-ahead-beyond-duration');
  });

  test('an onProgress without bufferDuration marks none of the three', () => {
    feed({ type: 'onLoad', duration }, { type: 'onProgress', currentTime: 4 });
    expect(
      markers().filter((marker) => marker.startsWith('evt-buffer-ahead'))
    ).toEqual([]);
  });
});

describe('a load superseded by replaceSourceAsync()', () => {
  test('its rejection and its resolution are separate markers', () => {
    feed({ type: 'supersededLoad', outcome: 'rejected' });
    expect(markers()).toEqual(['evt-superseded-load-rejected']);
    expect(lines()).toEqual(['superseded load rejected']);
    eventLog.reset();
    feed({ type: 'supersededLoad', outcome: 'resolved' });
    expect(markers()).toEqual(['evt-superseded-load-resolved']);
  });

  test('the replacement is judged by the existing replacement markers', () => {
    feed(
      { type: 'replaceSource', phase: 'requested', source: 'hls' },
      { type: 'supersededLoad', outcome: 'rejected' },
      { type: 'replaceSource', phase: 'resolved', source: 'hls' },
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 0.2 },
      { type: 'onEnd' }
    );
    expect(markers()).toEqual(
      [
        'evt-duration-fixture',
        'evt-ended-after-replace',
        'evt-onEnded',
        'evt-onLoad',
        'evt-onProgress',
        'evt-reloaded-from-start',
        'evt-replace-resolved',
        'evt-replacement-loaded',
        'evt-superseded-load-rejected',
      ].sort()
    );
  });
});

describe('recovery from a failed source', () => {
  const failure: PlayerEvent[] = [
    { type: 'onStatusChange', status: 'loading' },
    { type: 'onError', code: 'player/playback-failed' },
    { type: 'onStatusChange', status: 'error' },
  ];

  test('a loading status counts only after the failure', () => {
    feed({ type: 'onStatusChange', status: 'loading' });
    expect(markers()).not.toContain('evt-loading-after-error');
    feed(...failure.slice(1), { type: 'onStatusChange', status: 'loading' });
    expect(markers()).toContain('evt-loading-after-error');
  });

  test('the error status alone is enough for the loading that follows to count', () => {
    feed(
      { type: 'onStatusChange', status: 'error' },
      { type: 'onStatusChange', status: 'loading' }
    );
    expect(markers()).toContain('evt-loading-after-error');
  });

  test('the error status of the failed source is not an error after recovery', () => {
    // onError first, its status after the replacement was already requested.
    feed(
      failure[0]!,
      failure[1]!,
      { type: 'replaceSource', phase: 'requested', source: 'mp4' },
      failure[2]!
    );
    expect(markers()).not.toContain('evt-error-after-recovery');
  });

  test('an error status after the replacement loaded is', () => {
    feed(
      ...failure,
      { type: 'replaceSource', phase: 'requested', source: 'mp4' },
      { type: 'onStatusChange', status: 'loading' },
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 0.3 }
    );
    expect(markers()).toContain('evt-replacement-loaded');
    expect(markers()).toContain('evt-reloaded-from-start');
    expect(markers()).not.toContain('evt-error-after-recovery');
    feed({ type: 'onStatusChange', status: 'error' });
    expect(markers()).toContain('evt-error-after-recovery');
    // One failure, one onError: the status alone does not make it "repeated".
    expect(markers()).not.toContain('evt-onError-repeated');
  });
});

describe('seekBy()', () => {
  const seekByMarkers = () =>
    markers().filter((marker) => marker.startsWith('evt-seek-by'));
  const request = (from: number, by: number): PlayerEvent[] => [
    { type: 'seekByRequest', from, by },
    { type: 'onSeek', seekTime: Math.max(0, from + by) },
  ];

  beforeEach(() => feed({ type: 'onLoad', duration: 8 }));

  test('forward, back and past the start each get their own marker', () => {
    feed(...request(2.3, 3), { type: 'onProgress', currentTime: 5.5 });
    expect(seekByMarkers()).toEqual(['evt-seek-by-forward-landed']);
    feed(...request(5.5, -2), { type: 'onProgress', currentTime: 3.7 });
    expect(seekByMarkers()).toEqual([
      'evt-seek-by-back-landed',
      'evt-seek-by-forward-landed',
    ]);
    feed(...request(3.7, -100), { type: 'onProgress', currentTime: 0.2 });
    expect(seekByMarkers()).toEqual([
      'evt-seek-by-back-landed',
      'evt-seek-by-clamped-to-start',
      'evt-seek-by-forward-landed',
    ]);
    expect(eventLog.isSeekByBusy()).toBe(false);
  });

  test('a seek that did nothing misses, whichever way it was meant to go', () => {
    feed(
      ...request(2.3, 3),
      { type: 'onProgress', currentTime: 2.5 },
      { type: 'onProgress', currentTime: 2.9 }
    );
    expect(seekByMarkers()).toEqual(['evt-seek-by-missed']);
    eventLog.reset();
    feed(
      { type: 'onLoad', duration: 8 },
      ...request(5.5, -2),
      { type: 'onProgress', currentTime: 5.7 },
      { type: 'onProgress', currentTime: 6.1 }
    );
    expect(seekByMarkers()).toEqual(['evt-seek-by-missed']);
  });

  test('one stale progress sample is allowed before the landing', () => {
    expect(SEEK_BY_LANDING_SAMPLES).toBe(2);
    feed(...request(2.3, 3), { type: 'onProgress', currentTime: 2.4 });
    expect(seekByMarkers()).toEqual([]);
    expect(eventLog.isSeekByBusy()).toBe(true);
    feed({ type: 'onProgress', currentTime: 5.6 });
    expect(seekByMarkers()).toEqual(['evt-seek-by-forward-landed']);
  });

  test('the tolerance is inclusive and symmetric', () => {
    feed(...request(2, 3), {
      type: 'onProgress',
      currentTime: 5 + SEEK_BY_TOLERANCE_SECONDS,
    });
    expect(seekByMarkers()).toEqual(['evt-seek-by-forward-landed']);
    feed(...request(6, -2), {
      type: 'onProgress',
      currentTime: 4 - SEEK_BY_TOLERANCE_SECONDS,
    });
    expect(seekByMarkers()).toContain('evt-seek-by-back-landed');
    expect(seekByMarkers()).not.toContain('evt-seek-by-missed');
  });

  test('a seek past the end is expected at the duration', () => {
    feed(...request(6, 100), { type: 'onProgress', currentTime: 7.9 });
    expect(seekByMarkers()).toEqual(['evt-seek-by-forward-landed']);
  });

  test('progress before the onSeek is not the landing', () => {
    feed(
      { type: 'seekByRequest', from: 2.3, by: 3 },
      { type: 'onProgress', currentTime: 2.5 },
      { type: 'onProgress', currentTime: 2.8 }
    );
    expect(seekByMarkers()).toEqual([]);
    expect(eventLog.isSeekByBusy()).toBe(true);
    feed(
      { type: 'onSeek', seekTime: 5.3 },
      { type: 'onProgress', currentTime: 5.4 }
    );
    expect(seekByMarkers()).toEqual(['evt-seek-by-forward-landed']);
  });

  test('an onSeek without a request is an ordinary seek', () => {
    feed(
      { type: 'onSeek', seekTime: 5 },
      { type: 'onProgress', currentTime: 5.1 }
    );
    expect(seekByMarkers()).toEqual([]);
    expect(markers()).toContain('evt-seek-fwd-landed');
  });
});

describe('resizeMode changed while playing', () => {
  const resizeMarkers = () =>
    markers().filter(
      (marker) => marker.includes('resize') && marker !== 'evt-onLoad'
    );
  // The order the scenario applies them in: contain is the mode it starts with.
  const cycle: PlayerEvent[] = [
    { type: 'resizeMode', mode: 'cover', at: 1.1 },
    { type: 'resizeMode', mode: 'stretch', at: 2.1 },
    { type: 'resizeMode', mode: 'none', at: 3.1 },
    { type: 'resizeMode', mode: 'contain', at: 4.1 },
  ];

  beforeEach(() =>
    feed(
      { type: 'onStatusChange', status: 'loading' },
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 0.5 }
    )
  );

  test('the cycle is complete only once every mode was applied', () => {
    expect(RESIZE_MODES.length).toBe(4);
    feed(...cycle.slice(0, 3));
    expect(resizeMarkers()).toEqual([]);
    feed(cycle[3]!);
    expect(resizeMarkers()).toEqual(['evt-resize-modes-cycled']);
  });

  test('progress counts only after the last change, and only past its position', () => {
    feed(...cycle.slice(0, 3), { type: 'onProgress', currentTime: 3.6 });
    expect(resizeMarkers()).toEqual([]);
    feed(cycle[3]!, { type: 'onProgress', currentTime: 4.1 });
    expect(resizeMarkers()).toEqual(['evt-resize-modes-cycled']);
    feed({ type: 'onProgress', currentTime: 4.4 });
    expect(resizeMarkers()).toEqual([
      'evt-progress-after-resize',
      'evt-resize-modes-cycled',
    ]);
  });

  test('the load before the first change is not a reload', () => {
    feed(...cycle, { type: 'onProgress', currentTime: 5 });
    expect(resizeMarkers()).not.toContain('evt-reload-after-resize');
  });

  test('an onLoad after a change is a reload', () => {
    feed(cycle[0]!, { type: 'onLoad', duration: 8 });
    expect(resizeMarkers()).toEqual(['evt-reload-after-resize']);
  });

  test('so is the loading status', () => {
    feed(cycle[0]!, { type: 'onStatusChange', status: 'loading' });
    expect(resizeMarkers()).toEqual(['evt-reload-after-resize']);
  });
});

describe('loop switched during playback', () => {
  const loopMarkers = () =>
    markers().filter(
      (marker) => marker.includes('loop') || marker.includes('wrapped')
    );
  const firstPass: PlayerEvent[] = [
    { type: 'onLoad', duration: 8 },
    { type: 'onProgress', currentTime: 2.2 },
    { type: 'loopSet', enabled: true },
    { type: 'onProgress', currentTime: 7.8 },
  ];

  test('a fall back in progress with loop on is a wrap, with or without an onEnd', () => {
    // Android: silent.
    feed(...firstPass, { type: 'onProgress', currentTime: 0.6 });
    expect(loopMarkers()).toEqual(['evt-loop-wrapped']);
    eventLog.reset();
    // iOS: each pass reports onEnd; with loop on it is not the end the flow waits for.
    feed(
      ...firstPass,
      { type: 'onEnd' },
      { type: 'onProgress', currentTime: 0.6 }
    );
    expect(loopMarkers()).toEqual(['evt-loop-wrapped']);
  });

  test('the fall has to be larger than the threshold', () => {
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'loopSet', enabled: true },
      { type: 'onProgress', currentTime: 6 },
      { type: 'onProgress', currentTime: 6 - LOOP_TOGGLE_DROP_SECONDS }
    );
    expect(loopMarkers()).toEqual([]);
    feed(
      { type: 'onProgress', currentTime: 6 },
      { type: 'onProgress', currentTime: 5.9 - LOOP_TOGGLE_DROP_SECONDS }
    );
    expect(loopMarkers()).toEqual(['evt-loop-wrapped']);
  });

  test('without the scenario switching loop, a fall in progress marks nothing here', () => {
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 7.8 },
      { type: 'onProgress', currentTime: 0.2 },
      { type: 'onEnd' }
    );
    expect(loopMarkers()).toEqual([]);
  });

  test('after loop is switched off the next end is an onEnd and nothing wraps', () => {
    feed(
      ...firstPass,
      { type: 'onProgress', currentTime: 0.4 },
      { type: 'loopSet', enabled: false },
      { type: 'onProgress', currentTime: 7.9 },
      { type: 'onEnd' },
      { type: 'loopOffSettled' }
    );
    expect(loopMarkers()).toEqual([
      'evt-ended-after-loop-off',
      'evt-loop-off-settled',
      'evt-loop-wrapped',
    ]);
  });

  test('a restart after loop was switched off is reported', () => {
    feed(
      ...firstPass,
      { type: 'onProgress', currentTime: 0.4 },
      { type: 'loopSet', enabled: false },
      { type: 'onProgress', currentTime: 7.9 },
      { type: 'onProgress', currentTime: 0.3 }
    );
    expect(loopMarkers()).toEqual([
      'evt-loop-wrapped',
      'evt-wrapped-after-loop-off',
    ]);
  });
});

describe('release() and a new player', () => {
  test('the second player has its own markers, apart from the first one', () => {
    feed(
      { type: 'secondPlayer', event: 'onLoad' },
      { type: 'secondPlayer', event: 'onProgress', currentTime: 0.5 }
    );
    expect(markers()).toEqual(['evt-second-player-loaded']);
    feed({
      type: 'secondPlayer',
      event: 'onProgress',
      currentTime: PROGRESS_MARKER_SECONDS + 0.1,
    });
    expect(markers()).toEqual([
      'evt-second-player-loaded',
      'evt-second-player-progress',
    ]);
    expect(lines()).toEqual(['second player onLoad']);
  });

  test('an error of the second player is not the scenario player failing', () => {
    feed({ type: 'secondPlayer', event: 'onError' });
    expect(markers()).toEqual(['evt-second-player-error']);
    expect(eventLog.getErrorCode()).toBe('');
  });

  test('a call on the released player counts as rejected only with the released code', () => {
    feed({ type: 'releasedCall', code: RELEASED_PLAYER_ERROR_CODE });
    expect(markers()).toEqual(['evt-released-call-rejected']);
    eventLog.reset();
    feed({ type: 'releasedCall', code: null });
    expect(markers()).toEqual(['evt-released-call-accepted']);
    expect(lines()).toEqual(['play() on the released player: did not throw']);
    eventLog.reset();
    feed({ type: 'releasedCall', code: 'unknown/unknown' });
    expect(markers()).toEqual(['evt-released-call-accepted']);
  });
});

describe('views taken off the screen', () => {
  test('playback that goes on past the unmount position without a pause is marked', () => {
    feed(
      { type: 'onProgress', currentTime: 2.1 },
      { type: 'view', phase: 'unmounted', currentTime: 2.1 },
      { type: 'onProgress', currentTime: 2.1 + PLAYED_ON_SECONDS - 0.1 }
    );
    expect(markers()).not.toContain('evt-played-on-after-unmount');
    feed({ type: 'onProgress', currentTime: 2.1 + PLAYED_ON_SECONDS });
    expect(markers()).toContain('evt-played-on-after-unmount');
    expect(markers()).not.toContain('evt-paused-after-unmount');
  });

  test('the pause at the end of the clip, after playback went on, is not counted', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'view', phase: 'unmounted', currentTime: 2 },
      { type: 'onProgress', currentTime: 2 + PLAYED_ON_SECONDS },
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false }
    );
    expect(markers()).toContain('evt-played-on-after-unmount');
    expect(markers()).not.toContain('evt-paused-after-unmount');
  });

  test('a pause after the unmount is marked and stops the played-on marker', () => {
    feed(
      { type: 'onPlaybackStateChange', isPlaying: true, isBuffering: false },
      { type: 'view', phase: 'unmounted', currentTime: 2 },
      { type: 'onPlaybackStateChange', isPlaying: false, isBuffering: false },
      { type: 'onProgress', currentTime: 5 }
    );
    expect(markers()).toContain('evt-paused-after-unmount');
    expect(markers()).not.toContain('evt-played-on-after-unmount');
  });

  test('a remount continues when its first progress is not before the unmount position', () => {
    feed(
      { type: 'view', phase: 'unmounted', currentTime: 2.5 },
      { type: 'view', phase: 'remounted', currentTime: 4 },
      { type: 'onProgress', currentTime: 2.5 - REMOUNT_TOLERANCE_SECONDS }
    );
    expect(markers()).toContain('evt-continued-after-remount');
  });

  test('a remount that starts over, or loads again, is not a continuation', () => {
    feed(
      { type: 'view', phase: 'unmounted', currentTime: 2.5 },
      { type: 'view', phase: 'remounted', currentTime: 4 },
      { type: 'onLoad', duration: 8 },
      { type: 'onProgress', currentTime: 0.1 }
    );
    expect(markers()).not.toContain('evt-continued-after-remount');
    expect(markers()).toContain('evt-onLoad-after-remount');
  });
});

describe('settings after replaceSourceAsync', () => {
  test('the settings set before the replacement are kept', () => {
    feed({ type: 'settingsRead', ...SETTINGS_FOR_REPLACE });
    expect(markers()).toEqual(['evt-settings-kept-after-replace']);
  });

  test('any setting back at its default is lost', () => {
    feed({ type: 'settingsRead', ...SETTINGS_FOR_REPLACE, rate: 1 });
    expect(markers()).toEqual(['evt-settings-lost-after-replace']);
  });
});

describe('request headers', () => {
  const stats = { total: 5, withHeader: 5, segments: 4, segmentsWithHeader: 4 };

  test('every watched request with the header, segments included, is sent', () => {
    feed({ type: 'headerStats', ...stats, expectSegments: true });
    expect(markers()).toEqual(['evt-headers-sent']);
  });

  test('one request without it, or no segments where they are expected, is missing', () => {
    feed({
      type: 'headerStats',
      ...stats,
      segmentsWithHeader: 3,
      withHeader: 4,
      expectSegments: true,
    });
    expect(markers()).toEqual(['evt-headers-missing']);
    eventLog.reset();
    feed({
      type: 'headerStats',
      total: 1,
      withHeader: 1,
      segments: 0,
      segmentsWithHeader: 0,
      expectSegments: true,
    });
    expect(markers()).toEqual(['evt-headers-missing']);
    eventLog.reset();
    feed({
      type: 'headerStats',
      total: 0,
      withHeader: 0,
      segments: 0,
      segmentsWithHeader: 0,
      expectSegments: false,
    });
    expect(markers()).toEqual(['evt-headers-missing']);
  });
});

describe('background and back', () => {
  const playbackAt = (isPlaying: boolean, at: number): PlayerEvent => ({
    type: 'onPlaybackStateChange',
    isPlaying,
    isBuffering: false,
    at,
  });

  test('a player stopped while away and playing again after the return resumed', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 3,
        isPlaying: false,
      },
      playbackAt(false, 0),
      {
        type: 'appState',
        state: 'active',
        at: 5_000,
        currentTime: 3,
        isPlaying: false,
      }
    );
    expect(markers()).not.toContain('evt-bg-resumed');
    feed(playbackAt(true, 5_100));
    expect(markers()).toContain('evt-bg-resumed');
  });

  test('picture in picture shows as evt-pip-started, only when it starts', () => {
    feed({ type: 'pictureInPicture', active: false });
    expect(markers()).not.toContain('evt-pip-started');
    feed({ type: 'pictureInPicture', active: true });
    expect(markers()).toContain('evt-pip-started');
  });

  test('playback that advanced at least half the time away kept playing', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 10_000,
        currentTime: 2,
        isPlaying: true,
      },
      {
        type: 'appState',
        state: 'active',
        at: 15_000,
        currentTime: 6.5,
        isPlaying: true,
      }
    );
    expect(markers()).toEqual(['evt-bg-kept-playing', 'evt-bg-resumed']);
  });

  test('a loop wrap while away still counts as playing', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 6,
        isPlaying: true,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5_000,
        currentTime: 3,
        isPlaying: true,
      }
    );
    expect(markers()).toEqual(['evt-bg-kept-playing', 'evt-bg-resumed']);
  });

  // The flow is away for about 10 s and the clip is 8 s: the positions at the two ends alone
  // lose a pass, and Android sends no onEnd for it.
  const away = (positions: number[]): PlayerEvent[] => [
    {
      type: 'appState',
      state: 'background',
      at: 0,
      currentTime: 3,
      isPlaying: true,
    },
    ...positions.map(
      (currentTime): PlayerEvent => ({
        type: 'onProgress',
        currentTime,
        bufferDuration: 0,
      })
    ),
    {
      type: 'appState',
      state: 'active',
      at: 10_000,
      currentTime: positions[positions.length - 1] ?? 3,
      isPlaying: true,
    },
  ];

  test('a loop pass longer than the clip without onEnd kept playing', () => {
    feed(...away([4, 5, 6, 7, 7.8, 0.3, 1, 2, 3, 4, 5]));
    expect(markers()).toContain('evt-bg-kept-playing');
    expect(markers()).not.toContain('evt-bg-paused');
  });

  test('a clip that stopped at its end while away (a lost loop) did not keep playing', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 3,
        isPlaying: true,
      },
      { type: 'onEnd' },
      playbackAt(false, 5000),
      {
        type: 'appState',
        state: 'active',
        at: 10_000,
        currentTime: 8.01,
        isPlaying: false,
      }
    );
    expect(markers()).not.toContain('evt-bg-kept-playing');
    expect(markers()).not.toContain('evt-bg-paused');
  });

  test('a loop pass with onEnd (iOS) and a short stop that ended kept playing', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 3,
        isPlaying: true,
      },
      { type: 'onEnd' },
      playbackAt(false, 5000),
      playbackAt(true, 5100),
      {
        type: 'appState',
        state: 'active',
        at: 10_000,
        currentTime: 4.9,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-kept-playing');
  });

  test('a player that reports playing but stays where it was did not', () => {
    feed(...away([3, 3, 3]));
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('steps back by half the clip or less are not playback', () => {
    const back = 3 + BG_LOOP_STEP_BACK_SECONDS;
    feed(...away([4, 3, 4, 3, 4, 3]));
    expect(markers()).not.toContain('evt-bg-kept-playing');
    eventLog.reset();
    // Exactly the limit: 4 s forward count, the step back does not.
    feed(...away([back, 3]));
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a step back by just over half the clip is a loop pass', () => {
    // 4.1 s forward and 8 - 4.1 s of the pass: 8 of the 10 s.
    feed(...away([3 + BG_LOOP_STEP_BACK_SECONDS + 0.1, 3]));
    expect(markers()).toContain('evt-bg-kept-playing');
  });

  test('a pass whose first position after the wrap is late still counts', () => {
    feed(...away([5.9, 1.4, 3.2]));
    expect(markers()).toContain('evt-bg-kept-playing');
  });

  test('a player paused in the background, with no progress, is not playing', () => {
    const [left, back] = away([]) as [PlayerEvent, PlayerEvent];
    feed(left, playbackAt(false, 50), playbackAt(true, 9900), back);
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a player stopped while away and back where it was is paused', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 2.2,
        isPlaying: true,
      },
      playbackAt(false, 50),
      playbackAt(true, 4900),
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 2.3,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a loop pass right after the resume is not a move, even without onEnd', () => {
    const returned = (currentTime: number): PlayerEvent[] => [
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 7.9,
        isPlaying: false,
      },
      playbackAt(false, 5),
      playbackAt(true, 6100),
      {
        type: 'appState',
        state: 'active',
        at: 6400,
        currentTime,
        isPlaying: true,
      },
    ];
    feed(...returned(0.2));
    expect(markers()).toContain('evt-bg-paused');
    // What a red run needs in its log (scripts/e2e/failed-flow-log.mjs prints the panel).
    expect(lines()).toContain(
      'away 6.4 s, stopped 6.1 s, moved 0.30 s from 7.90 s, resumed 0.30 s before, loop passes 1'
    );
    eventLog.reset();
    // Further than a late JS explains: it did not hold its position.
    feed(...returned(1.5));
    expect(markers()).not.toContain('evt-bg-paused');
  });

  // The red runs of the CI loop: the player was stopped for the whole time away, and played on
  // before JS heard that the app is active.
  const held = (
    moved: number,
    resumedAt: number | null,
    at = 10_000
  ): PlayerEvent[] => [
    playbackAt(false, 0),
    {
      type: 'appState',
      state: 'background',
      at: 250,
      currentTime: 4,
      isPlaying: false,
    },
    ...(resumedAt === null ? [] : [playbackAt(true, resumedAt)]),
    {
      type: 'appState',
      state: 'active',
      at,
      currentTime: 4 + moved,
      isPlaying: true,
    },
  ];
  const isHeld = (events: PlayerEvent[]) => {
    eventLog.reset();
    feed(...events);
    return markers().includes('evt-bg-paused');
  };

  test('a late JS after the return is not a move', () => {
    // The red runs of the CI loop: [moved, ms from the resume JS heard to `app active`].
    const runs: [number, number][] = [
      [0.54, 697],
      [0.79, 819],
      [0.56, 874],
      [0.98, 792],
      [0.74, 549],
      [0.7, 996],
      [0.64, 708],
      [0.76, 821],
      [0.53, 952],
      [0.63, 972],
      [0.55, 600],
      [0.86, 1205],
      [1.01, 1619],
      [0.57, 813],
    ];
    for (const [moved, heard] of runs) {
      expect(isHeld(held(moved, 10_000 - heard))).toBe(true);
    }
    // The one where JS heard of the resume only after it heard that the app is active.
    expect(isHeld(held(0.54, null))).toBe(true);
    expect(isHeld(held(BG_HELD_MAX_SECONDS, null))).toBe(true);
  });

  test('a player that moved further than it played after its resume is not paused', () => {
    const over = BG_HELD_MAX_SECONDS + 0.01;
    expect(isHeld(held(over, null))).toBe(false);
    expect(isHeld(held(0.05 + over, 9_950))).toBe(false);
    expect(isHeld(held(1.6 + over, 8_400))).toBe(false);
    // A pause that came 1 s late.
    expect(isHeld(held(1, null))).toBe(false);
  });

  test('a player that says it is stopped and plays on is not paused', () => {
    // The clip is 8 s: it is back a pass further, so what is seen is the time away minus 8 s.
    // An absence of 6 to 8.75 s is too close to the clip to tell.
    for (const seconds of [9, 9.5, 10, 12, 13.5]) {
      expect(isHeld(held(seconds - 8, null, 250 + seconds * 1000))).toBe(false);
    }
  });

  test('a player that was stopped for less than 75 % of the time away is not paused', () => {
    // Even at the position it had: 7.3 and 7.4 of the 9.75 s away.
    expect(isHeld(held(0, 7_550))).toBe(false);
    expect(isHeld(held(0, 7_650))).toBe(true);
    // What playback in the background looks like: it resumed soon after the leave.
    expect(isHeld(held(7, 2_800))).toBe(false);
    // It stopped late, and is back where it was when the app left.
    eventLog.reset();
    const [, left, back] = held(0, null) as [
      PlayerEvent,
      PlayerEvent,
      PlayerEvent,
    ];
    feed(left, playbackAt(true, 300), playbackAt(false, 4_000), back);
    expect(markers()).not.toContain('evt-bg-paused');
  });

  test('a resume that the log shows counts as heard before the return', () => {
    feed(...held(0.64, 9_600));
    expect(lines()).toContain(
      'away 9.8 s, stopped 9.3 s, moved 0.64 s from 4.00 s, resumed 0.40 s before, loop passes 0'
    );
  });

  test('the time of an app state is taken after the position is read', () => {
    let clock = 1000;
    // Each read waits for the player's thread.
    const player = {
      get currentTime() {
        clock += 400;
        return 4.4;
      },
      get isPlaying() {
        clock += 300;
        return true;
      },
    };
    expect(readAppState('active', player, () => clock)).toEqual({
      type: 'appState',
      state: 'active',
      at: 1700,
      currentTime: 4.4,
      isPlaying: true,
    });
  });

  test('a stop reported before the app state is counted from the leave', () => {
    feed(
      playbackAt(false, 9860),
      {
        type: 'appState',
        state: 'background',
        at: 10000,
        currentTime: 3.28,
        isPlaying: false,
      },
      playbackAt(true, 19980),
      {
        type: 'appState',
        state: 'active',
        at: 20360,
        currentTime: 3.86,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('the state read at the leave is enough when no stop was reported', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 2,
        isPlaying: false,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 2,
        isPlaying: false,
      }
    );
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a paused player put back on the keyframe before it is paused, not a wrap', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 7.465,
        isPlaying: false,
      },
      playbackAt(true, 10600),
      {
        type: 'appState',
        state: 'active',
        at: 10900,
        currentTime: 5.97,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a stopped player further back than one keyframe interval is not paused', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 7,
        isPlaying: false,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 4.5,
        isPlaying: false,
      }
    );
    expect(markers()).not.toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a stopped player that comes back ahead is not paused', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 2,
        isPlaying: false,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 4,
        isPlaying: false,
      }
    );
    expect(markers()).not.toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a position that held without a stop is not paused', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 2,
        isPlaying: true,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 2.1,
        isPlaying: true,
      }
    );
    expect(markers()).not.toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('a short stop at the loop point does not make a playing clip held', () => {
    feed(
      {
        type: 'appState',
        state: 'background',
        at: 0,
        currentTime: 6,
        isPlaying: true,
      },
      playbackAt(false, 2000),
      { type: 'onEnd' },
      playbackAt(true, 2100),
      {
        type: 'appState',
        state: 'active',
        at: 5000,
        currentTime: 3,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-kept-playing');
    expect(markers()).not.toContain('evt-bg-paused');
  });

  test('the leave moment is the first non-active state: inactive, then background', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 2,
        isPlaying: true,
      },
      // JS ran again only on return: background and active come together.
      {
        type: 'appState',
        state: 'background',
        at: 5_000,
        currentTime: 6,
        isPlaying: true,
      },
      {
        type: 'appState',
        state: 'active',
        at: 5_010,
        currentTime: 6,
        isPlaying: true,
      }
    );
    expect(markers()).toEqual(['evt-bg-kept-playing', 'evt-bg-resumed']);
  });

  test('two loop wraps while away count as playing for the whole time', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 7.7,
        isPlaying: true,
      },
      { type: 'onEnd' },
      { type: 'onEnd' },
      {
        type: 'appState',
        state: 'active',
        at: 9_000,
        currentTime: 0.36,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-kept-playing');
    expect(markers()).not.toContain('evt-bg-paused');
  });

  test('a leave just before the end that wraps on return is still held', () => {
    feed(
      {
        type: 'appState',
        state: 'inactive',
        at: 0,
        currentTime: 7.87,
        isPlaying: false,
      },
      { type: 'onEnd' },
      {
        type: 'appState',
        state: 'active',
        at: 9_000,
        currentTime: 0,
        isPlaying: true,
      }
    );
    expect(markers()).toContain('evt-bg-paused');
    expect(markers()).not.toContain('evt-bg-kept-playing');
  });

  test('coming back without having left marks nothing', () => {
    feed({
      type: 'appState',
      state: 'active',
      at: 5_000,
      currentTime: 3,
      isPlaying: true,
    });
    expect(markers()).toEqual([]);
  });
});

describe('external screen', () => {
  test('false before it is set marks evt-external-screen-default, undefined does not', () => {
    feed({ type: 'externalScreen', phase: 'default', value: 'undefined' });
    expect(markers()).not.toContain('evt-external-screen-default');
    feed({ type: 'externalScreen', phase: 'default', value: 'false' });
    expect(markers()).toContain('evt-external-screen-default');
    expect(lines()).toEqual([
      'externalScreen default undefined',
      'externalScreen default false',
    ]);
  });

  test('a true read marks evt-external-screen-on, after a replacement also -kept', () => {
    feed({ type: 'externalScreen', phase: 'read', value: 'true' });
    expect(markers()).toContain('evt-external-screen-on');
    expect(markers()).not.toContain('evt-external-screen-kept');
    feed({ type: 'onLoad', duration: 8 });
    feed({ type: 'replaceSource', phase: 'requested', source: 'hls' });
    feed(
      { type: 'onLoad', duration: 8 },
      { type: 'externalScreen', phase: 'read', value: 'true' }
    );
    expect(markers()).toContain('evt-external-screen-kept');
  });
});

describe('text tracks', () => {
  test('onTrackChange with the English subtitle marks evt-text-track-en; none does not', () => {
    feed({ type: 'onTrackChange', id: null, language: null, selectedId: null });
    expect(markers()).not.toContain('evt-text-track-en');
    feed({
      type: 'onTrackChange',
      id: 'text-0',
      language: 'en',
      selectedId: 'text-0',
    });
    expect(markers()).toContain('evt-text-track-en');
    expect(lines()).toEqual([
      'onTrackChange none (selectedTrack=none)',
      'onTrackChange text-0:en (selectedTrack=text-0)',
    ]);
  });

  test('a chosen text track that goes off on its own has its marker', () => {
    feed({ type: 'textTrackLost' });
    expect(markers()).toEqual(['evt-text-track-lost']);
    expect(lines()).toEqual(['text track lost']);
  });

  test('a track that is on before it is taken back has its marker; none has not', () => {
    feed({ type: 'textTrackBeforeOff', label: null });
    expect(markers()).toEqual([]);
    feed({ type: 'textTrackBeforeOff', label: 'English' });
    expect(markers()).toEqual(['evt-text-track-on-before-off']);
    expect(lines()).toEqual([
      'text track before off: none',
      'text track before off: English',
    ]);
  });

  test('the default kept after play() marks evt-default-text-track-kept; a dropped one does not', () => {
    feed({ type: 'textTrackAfterPlay', language: null });
    expect(markers()).not.toContain('evt-default-text-track-kept');
    expect(lines()).toEqual(['textTrackAfterPlay none']);
    feed({ type: 'textTrackAfterPlay', language: 'en-US' });
    expect(markers()).toContain('evt-default-text-track-kept');
  });

  test('a variant checks its own default language and logs the label', () => {
    feed({
      type: 'textTrackAfterPlay',
      language: 'en',
      expected: 'de',
      label: 'English',
    });
    expect(markers()).toContain('evt-default-text-track-dropped');
    expect(markers()).not.toContain('evt-default-text-track-kept');
    feed({
      type: 'textTrackAfterPlay',
      language: 'de',
      expected: 'de',
      label: 'Deutsch',
    });
    expect(markers()).toContain('evt-default-text-track-kept');
    expect(lines()).toEqual([
      'textTrackAfterPlay en (English)',
      'textTrackAfterPlay de (Deutsch)',
    ]);
  });

  test('subtitle text marks evt-text-track-data, the first cue its own marker', () => {
    feed({ type: 'onTextTrackDataChanged', texts: [] });
    feed({ type: 'onTextTrackDataChanged', texts: ['', '  '] });
    expect(markers()).not.toContain('evt-text-track-data');
    feed({ type: 'onTextTrackDataChanged', texts: ['Subtitle cue two'] });
    expect(markers()).toContain('evt-text-track-data');
    expect(markers()).not.toContain('evt-text-track-data-first-cue');
    feed({ type: 'onTextTrackDataChanged', texts: [FIRST_CUE_TEXT] });
    expect(markers()).toContain('evt-text-track-data-first-cue');
    expect(lines()).toContain(
      `onTextTrackDataChanged ${JSON.stringify([FIRST_CUE_TEXT])}`
    );
  });
});

describe('onTextTrackDataChanged', () => {
  const text = (...texts: string[]): PlayerEvent => ({
    type: 'onTextTrackDataChanged',
    texts,
  });

  test('a cue that appears and ends marks shown, then cleared', () => {
    // evt-text-track-data is hls-subtitles-text's reading of the same event.
    feed(text('Cue A'));
    expect(markers()).toEqual(['evt-text-shown', 'evt-text-track-data']);
    feed(text());
    expect(markers()).toEqual([
      'evt-text-cleared',
      'evt-text-shown',
      'evt-text-track-data',
    ]);
  });

  test('a [] after the track was turned off is marked apart from a cue end', () => {
    feed(text('Cue A'), text(), text('Cue B'), { type: 'textTrackOff' });
    expect(markers()).not.toContain('evt-text-cleared-after-off');
    feed(text());
    expect(markers()).toEqual([
      'evt-text-cleared',
      'evt-text-cleared-after-off',
      'evt-text-shown',
      'evt-text-track-data',
    ]);
  });

  test('a [] that follows no text is unpaired: first event or a repeat', () => {
    feed(text());
    expect(markers()).toEqual(['evt-text-cleared-unpaired']);
    eventLog.reset();
    feed(text('Cue A'), text(), text());
    expect(markers()).toContain('evt-text-cleared-unpaired');
  });

  test('turning off with no cue shown clears nothing', () => {
    feed(text('Cue A'), text(), { type: 'textTrackOff' });
    expect(markers()).not.toContain('evt-text-cleared-after-off');
    expect(lines()).toEqual([
      'onTextTrackDataChanged ["Cue A"]',
      'onTextTrackDataChanged []',
      'textTrackOff',
    ]);
  });
});
describe('picture in picture and view lifecycle', () => {
  test('pip exited needs a pip entered first', () => {
    feed({ type: 'onPictureInPictureChange', active: false });
    expect(markers()).toEqual([]);
    feed(
      { type: 'onPictureInPictureChange', active: true },
      { type: 'onPictureInPictureChange', active: false }
    );
    expect(markers()).toEqual(['evt-pip-entered', 'evt-pip-exited']);
  });

  test('pip entered inside an ad break is flagged, outside it is not', () => {
    feed({ type: 'onPictureInPictureChange', active: true });
    expect(markers()).not.toContain('evt-pip-entered-during-ad');
    eventLog.reset();
    feed(
      { type: 'onAdBreakStart' },
      { type: 'onPictureInPictureChange', active: true }
    );
    expect(markers()).toContain('evt-pip-entered-during-ad');
  });

  test('a PiP scenario on a device without PiP marks it', () => {
    feed({ type: 'pipUnsupportedDevice' });
    expect(markers()).toEqual(['evt-pip-unsupported-device']);
    expect(lines()).toEqual([
      'picture in picture is not available on this device',
    ]);
  });

  test('a pip ref call that threw marks and logs; unmount marks', () => {
    feed(
      { type: 'pipCallFailed', call: 'enterPictureInPicture', message: 'no' },
      { type: 'viewUnmounted' }
    );
    expect(markers()).toEqual(['evt-pip-call-failed', 'evt-view-unmounted']);
    expect(lines()).toEqual([
      'enterPictureInPicture() threw: no',
      'view unmounted',
    ]);
  });
});

describe('ads', () => {
  test('a full pre-roll marks resolved, break, ad, end, then content after the ad', () => {
    feed(
      { type: 'onAdsResolved' },
      { type: 'onAdBreakStart' },
      { type: 'onAdStart' },
      { type: 'onProgress', currentTime: 0 },
      { type: 'onAdBreakEnd' },
      { type: 'onAdStateChange', state: 'content' },
      { type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS + 0.1 }
    );
    expect(markers()).toEqual([
      'evt-ad-break-ended',
      'evt-ad-break-started',
      'evt-ad-started',
      'evt-ad-state-content',
      'evt-ads-resolved',
      'evt-content-progress-after-ad',
      'evt-onProgress',
      'evt-progress-gt-2s',
    ]);
  });

  test('content time moving inside a break marks the gate leak and nothing else', () => {
    feed(
      { type: 'onAdBreakStart' },
      { type: 'onProgress', currentTime: CONTENT_DURING_AD_SECONDS },
      { type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS + 1 }
    );
    // The first progress sits exactly on the threshold (exclusive), the second leaks.
    // Neither may count as content progress.
    expect(markers()).toEqual([
      'evt-ad-break-started',
      'evt-content-advanced-during-ad',
      'evt-onProgress',
    ]);
  });

  test('content progress without any ad break is never "after the ad"', () => {
    feed({ type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS + 1 });
    expect(markers()).not.toContain('evt-content-progress-after-ad');
  });

  test('a failed ad request marks the error and the fail-open state', () => {
    feed(
      { type: 'onAdError', message: '1005 timeout' },
      { type: 'onAdStateChange', state: 'failed' }
    );
    expect(markers()).toEqual(['evt-ad-error', 'evt-ad-state-failed']);
    expect(lines()).toEqual(['onAdError 1005 timeout', 'adState:failed']);
  });

  test('reset clears the ad break bookkeeping', () => {
    feed({ type: 'onAdBreakStart' });
    eventLog.reset();
    feed({ type: 'onProgress', currentTime: PROGRESS_MARKER_SECONDS + 1 });
    expect(markers()).toEqual(['evt-onProgress', 'evt-progress-gt-2s']);
  });
});

describe('ad playback', () => {
  test('the ad clock must really move: one progress reading or a small step is not enough', () => {
    feed({ type: 'onAdProgress', currentTime: 0 });
    expect(markers()).toEqual(['evt-ad-progress']);
    feed({
      type: 'onAdProgress',
      currentTime: AD_PROGRESS_ADVANCED_SECONDS - 0.1,
    });
    expect(markers()).not.toContain('evt-ad-progress-advanced');
    feed({ type: 'onAdProgress', currentTime: AD_PROGRESS_ADVANCED_SECONDS });
    expect(markers()).toContain('evt-ad-progress-advanced');
  });

  test('a new ad break starts the ad clock again', () => {
    feed(
      { type: 'onAdProgress', currentTime: 8 },
      { type: 'onAdBreakStart' },
      { type: 'onAdProgress', currentTime: 8.5 }
    );
    // 8 -> 8.5 after a new break is the first reading of that ad, not an advance.
    expect(markers()).not.toContain('evt-ad-progress-advanced');
  });

  test('skippable, complete and skipped are marked from their own events only', () => {
    feed({ type: 'onAdStart', skippable: false });
    expect(markers()).toEqual(['evt-ad-started']);
    feed({ type: 'onAdStart', skippable: true });
    expect(markers()).toContain('evt-ad-skippable');
    expect(markers()).not.toContain('evt-ad-complete');
    feed({ type: 'onAdComplete' }, { type: 'onAdSkipped' });
    expect(markers()).toContain('evt-ad-complete');
    expect(markers()).toContain('evt-ad-skipped');
  });

  test('isPlayingAd is only credited when read in the right phase', () => {
    feed({ type: 'adPlaybackRead', isPlayingAd: false, during: true });
    feed({ type: 'adPlaybackRead', isPlayingAd: true, during: false });
    expect(markers()).toEqual([]);
    feed({ type: 'adPlaybackRead', isPlayingAd: true, during: true });
    feed({ type: 'adPlaybackRead', isPlayingAd: false, during: false });
    expect(markers()).toEqual([
      'evt-is-playing-ad-false-after',
      'evt-is-playing-ad-true',
    ]);
  });

  test('pause and resume checks tell a held clock from a running one', () => {
    feed(
      { type: 'adPauseCheck', advanced: false },
      { type: 'adResumeCheck', advanced: true }
    );
    expect(markers()).toEqual([
      'evt-ad-paused-held',
      'evt-ad-resumed-advanced',
    ]);
    eventLog.reset();
    feed(
      { type: 'adPauseCheck', advanced: true },
      { type: 'adResumeCheck', advanced: false }
    );
    expect(markers()).toEqual(['evt-ad-pause-leaked']);
  });

  test('a break that starts after the content ended is a post-roll; one before it is not', () => {
    feed({ type: 'onAdBreakStart' });
    expect(markers()).not.toContain('evt-ad-break-after-end');
    eventLog.reset();
    feed({ type: 'onEnd' }, { type: 'onAdBreakStart' });
    expect(markers()).toContain('evt-ad-break-after-end');
  });

  test('replacing or releasing the source during an ad closes the break for the log', () => {
    feed(
      { type: 'onAdBreakStart' },
      { type: 'replaceSource', phase: 'requested', source: 'hls' },
      // The replacement's progress is content, not a leak under the (gone) ad.
      { type: 'onProgress', currentTime: 3 }
    );
    expect(markers()).toContain('evt-replaced-during-ad');
    expect(markers()).not.toContain('evt-content-advanced-during-ad');
    eventLog.reset();
    feed(
      { type: 'onAdBreakStart' },
      { type: 'replaceSource', phase: 'requested', source: 'null' }
    );
    expect(markers()).toContain('evt-released-during-ad');
    eventLog.reset();
    feed({ type: 'replaceSource', phase: 'requested', source: 'hls' });
    expect(markers()).not.toContain('evt-replaced-during-ad');
  });

  test('adState playing is marked', () => {
    feed({ type: 'onAdStateChange', state: 'playing' });
    expect(markers()).toEqual(['evt-ad-state-playing']);
  });
});

describe('external subtitles', () => {
  const cue = (text: string, currentTime: number): PlayerEvent => ({
    type: 'subtitleText',
    texts: [text],
    currentTime,
  });
  const probe = (text: string, currentTime: number): PlayerEvent => ({
    type: 'subtitleProbe',
    texts: [text],
    currentTime,
  });

  test('a fixture cue names its interval; other text has none', () => {
    expect(cueInterval('cue 2-4')).toEqual([2, 4]);
    expect(cueInterval('cue 0.5-1.5')).toEqual([0.5, 1.5]);
    expect(cueInterval('Some other subtitle')).toBeNull();
  });

  test('a cue shown inside its interval is in sync', () => {
    feed(cue('cue 2-4', 2.1), cue('cue 4-6', 4.05));
    expect(markers()).toEqual(['evt-subtitle-in-sync', 'evt-subtitle-shown']);
    expect(lines()).toEqual([
      'subtitle "cue 2-4" at 2.10 s',
      'subtitle "cue 4-6" at 4.05 s',
    ]);
  });

  test('a cue shown 1.4 s before its interval (stream starting at 1.4 s) is early', () => {
    feed(cue('cue 2-4', 0.6));
    expect(markers()).toContain('evt-subtitle-early');
    expect(markers()).not.toContain('evt-subtitle-in-sync');
  });

  test('within the tolerance before its start, a cue still counts as in sync', () => {
    feed(cue('cue 2-4', 2 - SUBTITLE_TOLERANCE_SECONDS + 0.01));
    expect(markers()).toEqual(['evt-subtitle-in-sync', 'evt-subtitle-shown']);
  });

  test('a cue shown well after its interval ended is late', () => {
    feed(cue('cue 0-2', 2 + SUBTITLE_TOLERANCE_SECONDS + 0.1));
    expect(markers()).toContain('evt-subtitle-late');
    expect(markers()).not.toContain('evt-subtitle-in-sync');
  });

  test('paused at the probe position, the cue left on screen that holds it is in sync', () => {
    feed(probe('cue 4-6', SUBTITLE_PROBE_SECONDS));
    expect(markers()).toEqual(['evt-subtitle-probe-in-sync']);
    expect(lines()).toEqual(['subtitle probe "cue 4-6" at 5.00 s']);
  });

  test('paused at the probe position, the cue 1.4 s further on is wrong', () => {
    feed(probe('cue 6-8', SUBTITLE_PROBE_SECONDS));
    expect(markers()).toEqual(['evt-subtitle-probe-wrong']);
  });

  test('a cue is judged at the position it is left at, which a nudge moves a little', () => {
    feed(probe('cue 4-6', SUBTITLE_PROBE_SECONDS + 0.4));
    expect(markers()).toEqual(['evt-subtitle-probe-in-sync']);
  });

  test('cues on the way to the probe position are not judged', () => {
    feed(
      cue('cue 0-2', SUBTITLE_PROBE_SECONDS),
      cue('cue 2-4', SUBTITLE_PROBE_SECONDS),
      probe('cue 4-6', SUBTITLE_PROBE_SECONDS)
    );
    expect(markers()).not.toContain('evt-subtitle-probe-wrong');
    expect(markers()).toContain('evt-subtitle-probe-in-sync');
  });

  test('a cue left away from the probe position is not judged', () => {
    feed(probe('cue 0-2', 0.8));
    expect(markers()).toEqual([]);
  });

  test('a lost selection has a marker of its own, next to the result of the check', () => {
    feed(
      { type: 'subtitleSelectionLost' },
      probe('cue 4-6', SUBTITLE_PROBE_SECONDS)
    );
    expect(markers()).toContain('evt-subs-selection-lost');
    expect(markers()).toContain('evt-subtitle-probe-in-sync');
    expect(lines()[0]).toBe('subtitle selection lost');
  });

  test('text that is not a fixture cue marks nothing', () => {
    feed(cue('Hello', 1));
    expect(markers()).toEqual([]);
  });
});

describe('properties set before initialize()', () => {
  test('all kept', () => {
    feed({
      type: 'propsRead',
      loop: true,
      volume: PROPS_BEFORE_INIT.volume,
      rate: PROPS_BEFORE_INIT.rate,
      playInBackground: true,
      showNotificationControls: true,
    });
    expect(markers()).toEqual(['evt-props-kept-after-init']);
  });

  test('one lost', () => {
    feed({
      type: 'propsRead',
      loop: false,
      volume: PROPS_BEFORE_INIT.volume,
      rate: PROPS_BEFORE_INIT.rate,
      playInBackground: true,
      showNotificationControls: true,
    });
    expect(markers()).toEqual(['evt-props-lost-after-init']);
  });

  test('volume or rate back at its default is lost; a rate that was not set is not checked', () => {
    const kept = {
      type: 'propsRead',
      loop: true,
      volume: PROPS_BEFORE_INIT.volume,
      rate: PROPS_BEFORE_INIT.rate,
      playInBackground: true,
      showNotificationControls: true,
    } as const;
    feed({ ...kept, volume: 1 });
    expect(markers()).toEqual(['evt-props-lost-after-init']);
    eventLog.reset();
    feed({ ...kept, rate: 1 });
    expect(markers()).toEqual(['evt-props-lost-after-init']);
    eventLog.reset();
    feed({ ...kept, rate: null });
    expect(markers()).toEqual(['evt-props-kept-after-init']);
  });

  test('progress near the start after an onEnd is a restart; before any end it is not', () => {
    // Without propsRead (any other scenario) an end and a restart mean nothing here.
    feed({ type: 'onEnd' }, { type: 'onProgress', currentTime: 0.5 });
    expect(markers()).not.toContain('evt-restarted-after-end');
    eventLog.reset();
    feed(
      {
        type: 'propsRead',
        loop: true,
        volume: PROPS_BEFORE_INIT.volume,
        rate: PROPS_BEFORE_INIT.rate,
        playInBackground: true,
        showNotificationControls: true,
      },
      { type: 'onProgress', currentTime: 0.5 }
    );
    expect(markers()).not.toContain('evt-restarted-after-end');
    feed(
      { type: 'onEnd' },
      { type: 'onProgress', currentTime: RESTART_AFTER_END_SECONDS - 0.1 }
    );
    expect(markers()).toContain('evt-restarted-after-end');
  });

  test('a silent wrap (Android, no onEnd) is a restart; a jump from mid-clip is not', () => {
    const wrap: PlayerEvent[] = [
      { type: 'onProgress', currentTime: LOOP_WRAP_FROM_SECONDS + 0.5 },
      { type: 'onProgress', currentTime: LOOP_WRAP_TO_SECONDS - 0.5 },
    ];
    feed(...wrap); // no propsRead: any other scenario
    expect(markers()).not.toContain('evt-restarted-after-end');
    eventLog.reset();
    feed(
      {
        type: 'propsRead',
        loop: true,
        volume: PROPS_BEFORE_INIT.volume,
        rate: PROPS_BEFORE_INIT.rate,
        playInBackground: true,
        showNotificationControls: true,
      },
      { type: 'onProgress', currentTime: LOOP_WRAP_FROM_SECONDS - 0.5 },
      { type: 'onProgress', currentTime: LOOP_WRAP_TO_SECONDS - 0.5 }
    );
    expect(markers()).not.toContain('evt-restarted-after-end');
    feed(...wrap);
    expect(markers()).toContain('evt-restarted-after-end');
  });
});

describe('non-finite writes', () => {
  test('playing on at rate 1 and volume 1 is ignored', () => {
    feed({
      type: 'nonFiniteCheck',
      before: 2.1,
      after: 3.1,
      rate: 1,
      volume: 1,
    });
    expect(markers()).toEqual(['evt-non-finite-ignored']);
  });

  test('a jump back, a stop or a changed rate or volume is applied', () => {
    for (const bad of [
      { before: 2.1, after: 0.9, rate: 1, volume: 1 },
      { before: 2.1, after: 2.1, rate: 1, volume: 1 },
      { before: 2.1, after: 3.1, rate: NaN, volume: 1 },
      { before: 2.1, after: 3.1, rate: 1, volume: 0 },
    ]) {
      eventLog.reset();
      feed({ type: 'nonFiniteCheck', ...bad });
      expect(markers()).toEqual(['evt-non-finite-applied']);
    }
  });
});

describe('options set before initialize()', () => {
  const kept = {
    type: 'optionsRead',
    mixAudioMode: OPTIONS_BEFORE_INIT.mixAudioMode,
    playWhenInactive: OPTIONS_BEFORE_INIT.playWhenInactive,
    ignoreSilentSwitchMode: OPTIONS_BEFORE_INIT.ignoreSilentSwitchMode,
    allowsExternalPlayback: OPTIONS_BEFORE_INIT.allowsExternalPlayback,
  } as const;

  test('all kept (iOS), and the iOS-only ones not checked where they were not set', () => {
    feed(kept);
    expect(markers()).toEqual(['evt-options-kept-after-init']);
    eventLog.reset();
    feed({
      ...kept,
      ignoreSilentSwitchMode: null,
      allowsExternalPlayback: null,
    });
    expect(markers()).toEqual(['evt-options-kept-after-init']);
  });

  test('any one back at its default is lost', () => {
    for (const changed of [
      { mixAudioMode: 'auto' },
      { playWhenInactive: false },
      { ignoreSilentSwitchMode: 'auto' },
      { allowsExternalPlayback: true },
    ]) {
      eventLog.reset();
      feed({ ...kept, ...changed });
      expect(markers()).toEqual(['evt-options-lost-after-init']);
    }
  });
});

describe('onLoadStart sourceType', () => {
  test('network and local each mark their own marker; no sourceType marks neither', () => {
    feed({ type: 'onLoadStart', sourceType: 'network' });
    expect(markers()).toEqual(['evt-source-network']);
    eventLog.reset();
    feed({ type: 'onLoadStart', sourceType: 'local' });
    expect(markers()).toEqual(['evt-source-local']);
    expect(lines()).toEqual(['onLoadStart local']);
    eventLog.reset();
    feed({ type: 'onLoadStart' });
    expect(markers()).toEqual([]);
  });
});

describe('selectedAudioTrackId after onAudioTrackChange', () => {
  test('the same id matches, another id or none does not', () => {
    feed({ type: 'audioTrackGetter', eventSelectedId: 'a1', getterId: 'a1' });
    expect(markers()).toEqual(['evt-audio-getter-matched']);
    eventLog.reset();
    feed({ type: 'audioTrackGetter', eventSelectedId: 'a1', getterId: 'a0' });
    expect(markers()).toEqual(['evt-audio-getter-mismatch']);
    eventLog.reset();
    feed({
      type: 'audioTrackGetter',
      eventSelectedId: 'a1',
      getterId: undefined,
    });
    expect(markers()).toEqual(['evt-audio-getter-mismatch']);
  });

  test('an event with no selected track compares nothing', () => {
    feed({
      type: 'audioTrackGetter',
      eventSelectedId: undefined,
      getterId: 'a1',
    });
    expect(markers()).toEqual([]);
  });
});

describe('CMCD', () => {
  const cmcd = (
    phase: 'query' | 'header' | 'none',
    counts: [segments: number, query: number, header: number],
    said: Record<string, string> = {}
  ) => {
    eventLog.reset();
    const [segments, query, header] = counts;
    feed({ type: 'cmcd', phase, segments, query, header, said });
    return markers();
  };
  const inQuery = { query: 'bl=100,sid="y"' };
  const inHeaders = {
    session: 'com.example-tenant="acme",com.example-tier=2,sid="y"',
    request: 'bl=100,com.example-note="say \\"hi\\""',
  };

  test('is right where the source asked for it', () => {
    expect(cmcd('query', [4, 4, 0], inQuery)).toEqual(['evt-cmcd-query']);
    expect(cmcd('header', [4, 0, 4], inHeaders)).toEqual(['evt-cmcd-header']);
    expect(cmcd('none', [4, 0, 0])).toEqual(['evt-cmcd-none']);
  });

  test('is wrong when a segment lacks it, has it elsewhere, or there is none', () => {
    const wrong = ['evt-cmcd-wrong'];
    expect(cmcd('query', [4, 0, 0])).toEqual(wrong);
    expect(cmcd('query', [4, 3, 0], inQuery)).toEqual(wrong);
    expect(cmcd('query', [4, 4, 1], inQuery)).toEqual(wrong);
    expect(cmcd('query', [0, 0, 0])).toEqual(wrong);
    expect(cmcd('query', [4, 4, 0], { query: 'bl=100' })).toEqual(wrong);
    expect(cmcd('header', [4, 4, 0], inQuery)).toEqual(wrong);
    expect(cmcd('none', [4, 1, 0], inQuery)).toEqual(wrong);
    expect(cmcd('none', [0, 0, 0])).toEqual(wrong);
  });

  test('needs the custom keys', () => {
    const { session, request } = inHeaders;
    expect(cmcd('header', [4, 0, 4], { session: 'sid="y"', request })).toEqual([
      'evt-cmcd-wrong',
    ]);
    expect(cmcd('header', [4, 0, 4], { session, request: 'bl=100' })).toEqual([
      'evt-cmcd-wrong',
    ]);
  });
});

describe('timed metadata', () => {
  const txxx = (value: string) => ({ identifier: 'TXXX', value });
  const tag = (position: number, ...metadata: ReturnType<typeof txxx>[]) => ({
    type: 'timedMetadata' as const,
    position,
    metadata,
  });
  const part = (name: MetadataPart | null) => ({
    type: 'timedMetadataPart' as const,
    part: name,
  });
  const all = [
    tag(1.1, txxx('tag-1')),
    tag(3.05, { identifier: 'TIT2', value: 'title-3' }, txxx('tag-3')),
    tag(5.2, txxx('tag-5')),
  ];

  test('every tag once, in order and near its time, in each part', () => {
    feed(part('first-pass'), ...all, part('loop'), ...all, part('seek'));
    expect(markers()).toEqual(['evt-metadata-first-pass', 'evt-metadata-loop']);
    feed(tag(5.1, txxx('tag-5')), part(null), ...all);
    feed(part('none-after-replace'), part(null));
    expect(markers()).not.toContain('evt-metadata-wrong');
    expect(markers()).toContain('evt-metadata-seek');
    expect(markers()).toContain('evt-metadata-none-after-replace');
  });

  test('the end tag is not checked, whether it comes or not', () => {
    const end = tag(7.02, { identifier: 'id3/TXXX', value: 'end' });
    feed(part('first-pass'), ...all, end, part('loop'), ...all, part(null));
    expect(markers()).toEqual(['evt-metadata-first-pass', 'evt-metadata-loop']);
  });

  test('iOS puts id3/ before the frame', () => {
    feed(
      part('seek'),
      tag(5, { identifier: 'id3/TXXX', value: 'tag-5' }),
      part(null)
    );
    expect(markers()).toEqual(['evt-metadata-seek']);
  });

  test('a missing, repeated, late, early, empty or different tag is wrong', () => {
    const [first, second, third] = all as [
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
    ];
    for (const events of [
      [],
      [first, third],
      [first, first, second, third],
      [second, first, third],
      [tag(1 + METADATA_LATE_SECONDS + 0.1, txxx('tag-1')), second, third],
      [tag(1 - METADATA_EARLY_SECONDS - 0.1, txxx('tag-1')), second, third],
      [first, tag(1.2), second, third],
      [first, tag(3, txxx('tag-3')), second, third],
      [tag(1, txxx('')), second, third],
    ]) {
      eventLog.reset();
      feed(part('first-pass'), ...events, part(null));
      expect(markers()).toEqual(['evt-metadata-wrong']);
    }
  });

  test('a tag of the replaced source is wrong', () => {
    feed(part('none-after-replace'), all[0]!, part(null));
    expect(markers()).toEqual(['evt-metadata-wrong']);
  });
});

describe('bufferConfig limits', () => {
  const requests = (
    phase: 'open' | 'limited' | 'lifted',
    segments: [number, number, number],
    maxHeight = 180
  ) => feed({ type: 'limitRequests', phase, maxHeight, segments });

  test('a load within its limit held it', () => {
    requests('limited', [0, 4, 0]);
    expect(markers()).toEqual(['evt-limit-held']);
    eventLog.reset();
    requests('limited', [0, 0, 4], 90);
    expect(markers()).toEqual(['evt-limit-held']);
  });

  test('one segment above the limit exceeds it', () => {
    requests('limited', [1, 3, 0]);
    expect(markers()).toEqual(['evt-limit-exceeded']);
    eventLog.reset();
    requests('limited', [0, 1, 3], 90);
    expect(markers()).toEqual(['evt-limit-exceeded']);
  });

  test('a load that asked for nothing proves nothing', () => {
    requests('limited', [0, 0, 0]);
    requests('open', [0, 4, 0]);
    expect(markers()).toEqual([]);
  });

  test('a load without a limit has to reach the best rendition', () => {
    requests('open', [2, 0, 0]);
    requests('lifted', [4, 0, 0]);
    expect(markers()).toEqual(['evt-limit-lifted', 'evt-limit-open-top']);
    eventLog.reset();
    requests('lifted', [0, 4, 0]);
    expect(markers()).toEqual(['evt-limit-not-lifted']);
  });

  test('the active track counts only while there is a limit', () => {
    const tracks = [
      { id: 'hi', height: 360 },
      { id: 'mid', height: 180 },
    ];
    const active = (activeTrackId?: string) =>
      feed({ type: 'onVideoTrackChange', tracks, activeTrackId });
    active('hi');
    feed({ type: 'limitPhase', maxHeight: 180 });
    active('mid');
    active(undefined);
    feed({ type: 'limitPhase', maxHeight: null });
    active('hi');
    expect(markers()).not.toContain('evt-limit-active-over');
    feed({ type: 'limitPhase', maxHeight: 180 });
    active('hi');
    expect(markers()).toContain('evt-limit-active-over');
  });
});

describe('rate 0, then play()', () => {
  const check = (
    paused: number,
    held: number,
    resumed: number,
    rate = RATE_ZERO_BEFORE
  ): PlayerEvent => ({ type: 'rateZeroCheck', paused, held, resumed, rate });

  test('paused and played on at the rate from before', () => {
    feed(check(3, 3.02, 4.6));
    expect(markers()).toEqual([
      'evt-rate-zero-paused',
      'evt-rate-zero-resumed',
    ]);
  });

  test('play() that does nothing fails', () => {
    feed(check(3, 3, 3, 0));
    expect(markers()).toEqual(['evt-rate-zero-failed', 'evt-rate-zero-paused']);
  });

  test('playing on at another rate fails', () => {
    feed(check(3, 3, 4.5, 1));
    expect(markers()).toContain('evt-rate-zero-failed');
    expect(markers()).not.toContain('evt-rate-zero-resumed');
  });

  test('a player that rate 0 did not pause fails', () => {
    feed(check(3, 4.5, 6));
    expect(markers()).toEqual(['evt-rate-zero-failed']);
  });
});

describe('the app pauses the player on leaving (W318)', () => {
  const check = (isPlaying: boolean, moved: number): PlayerEvent => ({
    type: 'appPauseCheck',
    isPlaying,
    moved,
  });

  test('still paused where it was', () => {
    feed(check(false, 0.02));
    expect(markers()).toEqual(['evt-bg-app-pause-held']);
  });

  test('playing again after the return', () => {
    feed(check(true, 1.8));
    expect(markers()).toEqual(['evt-bg-app-pause-resumed']);
  });

  test('paused, but it played on for a while', () => {
    feed(check(false, 1.6));
    expect(markers()).toEqual(['evt-bg-app-pause-resumed']);
  });

  test('the late JS that mp4-bg-pause allows for does not count here', () => {
    expect(BG_APP_PAUSE_MAX_SECONDS).toBeLessThan(BG_HELD_MAX_SECONDS);
    feed(check(false, BG_APP_PAUSE_MAX_SECONDS));
    expect(markers()).toEqual(['evt-bg-app-pause-held']);
    eventLog.reset();
    feed(check(false, BG_APP_PAUSE_MAX_SECONDS + 0.01));
    expect(markers()).toEqual(['evt-bg-app-pause-resumed']);
  });
});
