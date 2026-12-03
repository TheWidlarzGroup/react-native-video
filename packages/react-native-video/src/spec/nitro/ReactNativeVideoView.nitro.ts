import type {
  HybridView,
  HybridViewMethods,
  HybridViewProps,
} from 'react-native-nitro-modules';
import type { NativeControlsStyles } from '../../core/types/ControlsStyles';
import type { FullscreenOrientation } from '../../core/types/FullscreenOrientation';
import type { VideoResizeMode } from '../../core/types/ResizeMode';
import type { SubtitleStyle } from '../../core/types/SubtitleStyle';
import type { VideoPlayer } from './VideoPlayer.nitro';

export type SurfaceType = 'surface' | 'texture' | 'secureSurface';

/**
 * Props of the native video view (a Nitro Hybrid View). `VideoView` sets every one of them, so
 * none is optional except the player and the event callbacks.
 * @internal
 */
export interface ReactNativeVideoViewProps extends HybridViewProps {
  player?: VideoPlayer;
  controls: boolean;
  pictureInPicture: boolean;
  autoEnterPictureInPicture: boolean;
  resizeMode: VideoResizeMode;
  keepScreenAwake: boolean;
  surfaceType: SurfaceType;
  controlsStyles: NativeControlsStyles;
  fullscreenOrientation: FullscreenOrientation;
  fullscreenAutorotate: boolean;
  subtitleStyle: SubtitleStyle;

  onPictureInPictureChange?: (isInPictureInPicture: boolean) => void;
  onFullscreenChange?: (fullscreen: boolean) => void;
  willEnterFullscreen?: () => void;
  willExitFullscreen?: () => void;
  willEnterPictureInPicture?: () => void;
  willExitPictureInPicture?: () => void;
}

/**
 * Methods of the native video view, reached through `hybridRef`. They are called on the JS
 * thread; the native side moves the UI work to the main thread.
 * @internal
 */
export interface ReactNativeVideoViewMethods extends HybridViewMethods {
  enterFullscreen(): void;
  exitFullscreen(): void;
  enterPictureInPicture(): void;
  exitPictureInPicture(): void;
  canEnterPictureInPicture(): boolean;
}

/** @internal */
export type ReactNativeVideoView = HybridView<
  ReactNativeVideoViewProps,
  ReactNativeVideoViewMethods,
  { ios: 'swift'; android: 'kotlin' }
>;
