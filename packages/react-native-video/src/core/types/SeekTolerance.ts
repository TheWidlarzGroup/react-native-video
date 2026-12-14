/**
 * How precisely a seek lands.
 *
 * - `exact` - on the requested time. The player decodes from the keyframe before it, which
 *   takes longer, most of all with long distances between keyframes.
 * - `keyframe` - on a keyframe (sync sample) near the requested time. Faster, for example
 *   while the user drags a seek bar.
 */
export type SeekTolerance = 'exact' | 'keyframe';
