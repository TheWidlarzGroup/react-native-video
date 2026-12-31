import { Apple, Android, type HybridObject } from 'react-native-nitro-modules';
import type { NativeVideoConfig } from '../../core/types/VideoConfig';
import type { VideoInformation } from '../../core/types/VideoInformation';

export * from '#nitro/VideoPlayerSource';
export * from '#nitro/VideoPlayerSourceFactory';

/**
 * A source for a {@link VideoPlayer}.
 * Source cannot be changed after it is created. If you need to update the source, you need to create a new one.
 * It provides functions to get information about the asset.
 */
@Apple({
  language: 'swift',
  implementation: { className: 'HybridVideoPlayerSource' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridVideoPlayerSource' },
})
export declare class VideoPlayerSource extends HybridObject {
  readonly uri: string;
  readonly config: NativeVideoConfig;
  getAssetInformationAsync(): Promise<VideoInformation>;
}

@Apple({
  language: 'swift',
  implementation: { className: 'HybridVideoPlayerSourceFactory' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridVideoPlayerSourceFactory' },
})
export declare class VideoPlayerSourceFactory extends HybridObject {
  constructor();

  fromUri(uri: string): VideoPlayerSource;
  fromVideoConfig(config: NativeVideoConfig): VideoPlayerSource;
}
