import { expect, test } from 'bun:test';
import type {
  OnLoadData,
  OnLoadStartData,
  OnPlaybackStateChangeData,
  OnProgressData,
  OnVolumeChangeData,
  onLoadData,
  onLoadStartData,
  onPlaybackStateChangeData,
  onProgressData,
  onVolumeChangeData,
} from '../src';
import type {
  onLoadData as NativeOnLoadData,
  onPlaybackStateChangeData as NativeOnPlaybackStateChangeData,
  onProgressData as NativeOnProgressData,
  onVolumeChangeData as NativeOnVolumeChangeData,
} from '../src/spec/nitro/VideoPlayerEventEmitter.nitro';

// Checked by `bun run typecheck:test`: a mismatch makes the tuple below fail to compile.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// The deprecated camelCase names are the PascalCase types, and the interfaces the Nitro spec
// keeps under the native names have the same shape as the public ones.
const same: [
  Same<onLoadData, OnLoadData>,
  Same<onLoadStartData, OnLoadStartData>,
  Same<onPlaybackStateChangeData, OnPlaybackStateChangeData>,
  Same<onProgressData, OnProgressData>,
  Same<onVolumeChangeData, OnVolumeChangeData>,
  Same<NativeOnLoadData, OnLoadData>,
  Same<NativeOnPlaybackStateChangeData, OnPlaybackStateChangeData>,
  Same<NativeOnProgressData, OnProgressData>,
  Same<NativeOnVolumeChangeData, OnVolumeChangeData>,
] = [true, true, true, true, true, true, true, true, true];

test('old and new names of the event payload types are the same types', () => {
  expect(same.every(Boolean)).toBe(true);
});
