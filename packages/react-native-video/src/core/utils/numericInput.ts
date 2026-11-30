// Numbers from JS reach the native players as they are. A NaN rate crashed Android
// (PlaybackParameters rejects it on the main thread), and a NaN seek moved iOS to 0, so
// values a setter cannot use are ignored, as `progressUpdateInterval` already does, with a
// warning in development.

declare const __DEV__: boolean | undefined;

export function warnIgnoredValue(name: string, value: number) {
  // `__DEV__` does not exist in a web bundle
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(
      `react-native-video: ${name} = ${value} was ignored, it must be a finite number.`
    );
  }
}

/** `rate` and `volume`: only finite numbers are used. */
export function acceptFinite(name: string, value: number): boolean {
  if (typeof value === 'number' && Number.isFinite(value)) return true;
  warnIgnoredValue(name, value);
  return false;
}

/**
 * Seek times: NaN is no position and is ignored. ±Infinity are kept: like any time out of
 * range, the player clamps them to the start or the end of the video.
 */
export function acceptSeekTime(name: string, value: number): boolean {
  if (typeof value === 'number' && !Number.isNaN(value)) return true;
  warnIgnoredValue(name, value);
  return false;
}

/** Volume is documented as 0.0–1.0: a finite value outside it is clamped. */
export const clampVolume = (value: number) => Math.max(0, Math.min(1, value));

/**
 * Web: an HTMLMediaElement throws on a non-finite `currentTime`, so the clamp happens
 * here. Returns null when there is no position to go to (+Infinity before the duration
 * is known).
 */
export function clampSeekTime(time: number, duration: number): number | null {
  const end = Number.isFinite(duration) ? duration : Infinity;
  const target = Math.max(0, Math.min(time, end));
  return Number.isFinite(target) ? target : null;
}
