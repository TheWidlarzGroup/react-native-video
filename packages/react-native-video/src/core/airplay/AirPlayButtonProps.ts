import type { ColorValue, ViewProps } from 'react-native';

export interface AirPlayButtonProps extends ViewProps {
  /**
   * The color of the icon while nothing plays over AirPlay.
   *
   * @default the tint color of the app
   */
  tintColor?: ColorValue;

  /**
   * The color of the icon while the app plays over AirPlay.
   *
   * @default the system's color for an active route
   */
  activeTintColor?: ColorValue;

  /**
   * Whether the list puts devices that can show video first and the button uses the video
   * icon. Set it to `false` for an audio player.
   *
   * @default true
   */
  prioritizesVideoDevices?: boolean;

  /**
   * Called just before the list of devices opens.
   */
  onWillPresentRoutes?: () => void;

  /**
   * Called once the list of devices has closed.
   */
  onDidDismissRoutes?: () => void;
}
