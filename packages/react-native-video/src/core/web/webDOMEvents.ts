import type { TextTrack } from '../types/TextTrack';
import { type WebError, VideoError } from '../types/VideoError';
import type { WebMediaProxy } from './WebMediaProxy';

type Emit = (event: string, ...args: any[]) => void;
type Cleanup = () => void;

function on(target: EventTarget, event: string, handler: () => void): Cleanup {
  target.addEventListener(event, handler);
  return () => target.removeEventListener(event, handler);
}

// --- Playback: play/pause, buffering, progress, end, rate, seek ---

export function attachPlaybackListeners(
  video: HTMLVideoElement,
  media: WebMediaProxy,
  emit: Emit
): Cleanup[] {
  // Read directly from video element — store may not have synced yet
  // when the DOM event fires, causing a stale (previous) value.
  const isBuffering = () => video.readyState < video.HAVE_FUTURE_DATA;
  let lastProgressAt = 0;

  return [
    on(video, 'play', () => {
      emit('onPlaybackStateChange', {
        isPlaying: !video.paused,
        isBuffering: isBuffering(),
      });
    }),
    on(video, 'pause', () => {
      emit('onPlaybackStateChange', {
        isPlaying: !video.paused,
        isBuffering: isBuffering(),
      });
    }),
    on(video, 'waiting', () => {
      emit('onBuffer', true);
      emit('onStatusChange', 'loading');
    }),
    on(video, 'canplay', () => {
      emit('onBuffer', false);
      emit('onStatusChange', 'readyToPlay');
    }),
    on(video, 'timeupdate', () => {
      // The browser picks the `timeupdate` rate, so the interval can only
      // thin the events out. The tolerance keeps the default 250 ms from
      // dropping every other event when the browser fires slightly early.
      // A paused element fires `timeupdate` only after a seek, and no other
      // event follows it, so that one always goes out.
      const now = Date.now();
      if (
        !video.paused &&
        now - lastProgressAt < media.progressUpdateInterval - 30
      ) {
        return;
      }
      lastProgressAt = now;
      emit('onProgress', {
        currentTime: video.currentTime,
        bufferDuration: media.bufferAhead,
      });
    }),
    on(video, 'ended', () => {
      emit('onEnd');
      emit('onStatusChange', 'idle');
    }),
    // replaceSourceAsync(null) removes the source: the element fires `emptied` and no `loadstart`.
    // iOS and Android go `idle` there. A new source also empties the element first, but it has a
    // `src` by then, and its `loadstart` follows.
    on(video, 'emptied', () => {
      if (!video.src) emit('onStatusChange', 'idle');
    }),
    // Read directly from video element — store may not have synced yet
    // when the DOM event fires, causing a stale (previous) value.
    on(video, 'ratechange', () => {
      emit('onPlaybackRateChange', video.playbackRate);
    }),
    // A seek loads data again, also on a paused player (`waiting` comes only while playing), as
    // on iOS and Android. `canplay` ends it, or `seeked` when the data was already there.
    on(video, 'seeking', () => {
      emit('onBuffer', true);
    }),
    on(video, 'seeked', () => {
      if (!isBuffering()) emit('onBuffer', false);
      emit('onSeek', video.currentTime);
    }),
  ];
}

// HTMLMediaElement.HAVE_METADATA: the duration and the size of the video are known.
const HAVE_METADATA = 1;

// --- Media info: load, loadstart, ready, volume, error ---

export function attachMediaInfoListeners(
  video: HTMLVideoElement,
  media: WebMediaProxy,
  emit: Emit
): Cleanup[] {
  // `onLoad` is once per load, and `loadstart` begins one. `durationchange` also comes while the
  // duration of a loaded source grows (a live playlist, a file without a known length), and with
  // Media Source Extensions before the size of the video is known.
  let isLoadReported = false;
  const reportLoad = () => {
    if (
      isLoadReported ||
      video.readyState < HAVE_METADATA ||
      !(video.duration > 0)
    ) {
      return;
    }
    isLoadReported = true;
    emit('onLoad', {
      currentTime: video.currentTime,
      duration: video.duration,
      width: video.videoWidth,
      height: video.videoHeight,
      orientation: 'unknown',
    });
  };

  return [
    on(video, 'durationchange', reportLoad),
    on(video, 'loadedmetadata', reportLoad),
    on(video, 'loadstart', () => {
      isLoadReported = false;
      emit('onLoadStart', {
        sourceType: 'network',
        source: {
          uri: video.currentSrc || video.src,
          config: {
            uri: video.currentSrc || video.src,
            externalSubtitles: [],
          },
          getAssetInformationAsync: async () => ({
            duration: media.duration || NaN,
            width: video.videoWidth,
            height: video.videoHeight,
            orientation: 'unknown',
            bitrate: NaN,
            fileSize: -1n,
            isHDR: false,
            isLive: false,
          }),
        },
      });
      // A new load starts, as native reports it (and as `player.status` reads now). After
      // onLoadStart, as on iOS and Android.
      emit('onStatusChange', 'loading');
      // Loading is buffering, also before play(): iOS and Android report it at the load start.
      emit('onBuffer', true);
    }),
    on(video, 'loadeddata', () => {
      emit('onReadyToDisplay');
    }),
    // Read directly from video element — store may not have synced yet
    // when the DOM event fires, causing a stale (previous) value.
    on(video, 'volumechange', () => {
      emit('onVolumeChange', {
        volume: video.volume,
        muted: video.muted,
      });
    }),
    on(video, 'error', () => {
      emit('onStatusChange', 'error');
      const err = video.error;
      if (!err) {
        console.error('Unknown error occurred in player');
        return;
      }
      const codeMap: Record<number, WebError> = {
        1: 'web/aborted',
        2: 'web/network',
        3: 'web/decode',
        4: 'web/unsupported-source',
      };
      emit(
        'onError',
        new VideoError(codeMap[err.code] ?? 'unknown/unknown', err.message)
      );
    }),
  ];
}

// --- Text tracks: selection, cue changes, timed metadata ---

export function attachTrackListeners(
  video: HTMLVideoElement,
  emit: Emit
): Cleanup[] {
  const cleanups: Cleanup[] = [];
  const textTracks = video.textTracks;

  // One `onTextTrackDataChanged` per subtitle that appears, and one `[]` when it goes away
  // (the cue ends or the track is turned off), same as Android and iOS.
  let textShown = false;
  const emitTextTrackData = (texts: string[]) => {
    if (texts.length === 0 && !textShown) return;
    textShown = texts.length > 0;
    emit('onTextTrackDataChanged', texts);
  };

  const onTrackChange = () => {
    // A disabled track fires no `cuechange` and has no active cues, so turning subtitles
    // off is only seen here.
    if (textShown) {
      let visible = false;
      for (let i = 0; i < textTracks.length; i++) {
        const t = textTracks[i]!;
        if (
          t.kind !== 'metadata' &&
          t.mode === 'showing' &&
          (t.activeCues?.length ?? 0) > 0
        ) {
          visible = true;
          break;
        }
      }
      if (!visible) emitTextTrackData([]);
    }
    let selected: TextTrack | null = null;
    for (let i = 0; i < textTracks.length; i++) {
      const t = textTracks[i]!;
      if (t.mode === 'showing') {
        selected = {
          id: t.id || t.label,
          label: t.label,
          language: t.language,
          selected: true,
        };
        break;
      }
    }
    emit('onTrackChange', selected);
  };
  textTracks.addEventListener('change', onTrackChange);
  cleanups.push(() => textTracks.removeEventListener('change', onTrackChange));

  const cueChangeHandlers = new Map<globalThis.TextTrack, () => void>();

  const attachCueListeners = () => {
    for (let i = 0; i < textTracks.length; i++) {
      const track = textTracks[i]!;
      if (cueChangeHandlers.has(track)) continue;

      const handler = () => {
        const cues = track.activeCues;
        if (!cues) return;

        if (track.kind === 'metadata') {
          const metadata = [];
          for (let j = 0; j < cues.length; j++) {
            const cue = cues[j] as VTTCue;
            metadata.push({
              value: cue.text ?? '',
              identifier: cue.id ?? '',
            });
          }
          if (metadata.length > 0) {
            emit('onTimedMetadata', { metadata });
          }
        } else {
          const texts = [];
          for (let j = 0; j < cues.length; j++) {
            texts.push((cues[j] as VTTCue).text ?? '');
          }
          emitTextTrackData(texts);
        }
      };

      track.addEventListener('cuechange', handler);
      cueChangeHandlers.set(track, handler);
    }
  };

  attachCueListeners();
  textTracks.addEventListener('addtrack', attachCueListeners);
  cleanups.push(() => {
    textTracks.removeEventListener('addtrack', attachCueListeners);
    for (const [track, handler] of cueChangeHandlers) {
      track.removeEventListener('cuechange', handler);
    }
    cueChangeHandlers.clear();
  });

  return cleanups;
}
