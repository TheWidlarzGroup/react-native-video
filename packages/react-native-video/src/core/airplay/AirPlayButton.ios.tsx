import NativeAirPlayButton from '../../spec/fabric/AirPlayButtonNativeComponent';
import type { AirPlayButtonProps } from './AirPlayButtonProps';

// AVRoutePickerView has no intrinsic size, so without one the button would be invisible.
const defaultStyle = { width: 44, height: 44 };

/**
 * A button that opens the system's list of AirPlay devices.
 *
 * @note Renders nothing on Android and web.
 * @platform iOS
 */
export function AirPlayButton({
  style,
  ...props
}: AirPlayButtonProps): React.JSX.Element {
  return <NativeAirPlayButton {...props} style={[defaultStyle, style]} />;
}
