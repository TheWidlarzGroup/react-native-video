import type { SubtitleStyle } from '../types/SubtitleStyle';

/**
 * The style for the native view. An empty color counts as not set: Android's color parser
 * reads its first character and throws on the main thread.
 */
export const resolveSubtitleStyle = (
  style: SubtitleStyle | undefined
): SubtitleStyle =>
  Object.fromEntries(
    Object.entries(style ?? {}).filter(([, value]) => value !== '')
  );
