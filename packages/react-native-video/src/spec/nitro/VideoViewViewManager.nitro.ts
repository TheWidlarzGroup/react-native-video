import { Apple, Android, type HybridObject } from 'react-native-nitro-modules';
import type { NativeControlsStyles } from '../../core/types/ControlsStyles';
import type { FullscreenOrientation } from '../../core/types/FullscreenOrientation';
import type { VideoResizeMode } from '../../core/types/ResizeMode';
import type { SubtitleStyle } from '../../core/types/SubtitleStyle';
import type { VideoPlayer } from './VideoPlayer.nitro';
import type { VideoListenerSubscription } from './VideoPlayerEventEmitter.nitro';

export * from '#nitro/VideoViewViewManager';
export * from '#nitro/VideoViewViewManagerFactory';

export type SurfaceType = 'surface' | 'texture' | 'secureSurface';

// @internal
@Apple({
  language: 'swift',
  implementation: { className: 'HybridVideoViewViewManager' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridVideoViewViewManager' },
})
export declare class VideoViewViewManager extends HybridObject {
  player?: VideoPlayer;
  controls: boolean;
  pictureInPicture: boolean;
  autoEnterPictureInPicture: boolean;
  resizeMode: VideoResizeMode;
  enterFullscreen(): void;
  exitFullscreen(): void;
  enterPictureInPicture(): void;
  exitPictureInPicture(): void;
  canEnterPictureInPicture(): boolean;
  keepScreenAwake: boolean;
  surfaceType: SurfaceType;
  controlsStyles: NativeControlsStyles;

  fullscreenOrientation: FullscreenOrientation;
  fullscreenAutorotate: boolean;

  subtitleStyle: SubtitleStyle;

  // Event listeners

  /**
   * Adds a listener for the `onPictureInPictureChange` event.
   * @see {@link VideoViewEvents.onPictureInPictureChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnPictureInPictureChangeListener(
    listener: (isInPictureInPicture: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `onFullscreenChange` event.
   * @see {@link VideoViewEvents.onFullscreenChange}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addOnFullscreenChangeListener(
    listener: (fullscreen: boolean) => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `willEnterFullscreen` event.
   * @see {@link VideoViewEvents.willEnterFullscreen}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addWillEnterFullscreenListener(
    listener: () => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `willExitFullscreen` event.
   * @see {@link VideoViewEvents.willExitFullscreen}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addWillExitFullscreenListener(
    listener: () => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `willEnterPictureInPicture` event.
   * @see {@link VideoViewEvents.willEnterPictureInPicture}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addWillEnterPictureInPictureListener(
    listener: () => void
  ): VideoListenerSubscription;

  /**
   * Adds a listener for the `willExitPictureInPicture` event.
   * @see {@link VideoViewEvents.willExitPictureInPicture}
   * @param listener - The listener to add.
   * @returns A subscription object that can be used to remove the listener.
   */
  addWillExitPictureInPictureListener(
    listener: () => void
  ): VideoListenerSubscription;

  /**
   * Clears all listeners from the event emitter.
   */
  clearAllListeners(): void;
}

// @internal
@Apple({
  language: 'swift',
  implementation: { className: 'HybridVideoViewViewManagerFactory' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridVideoViewViewManagerFactory' },
})
export declare class VideoViewViewManagerFactory extends HybridObject {
  constructor();

  createViewManager(nitroId: number): VideoViewViewManager;
}
