import type { ColorValue, ViewProps } from 'react-native';
import type {
  DirectEventHandler,
  WithDefault,
} from 'react-native/Libraries/Types/CodegenTypes';
import codegenNativeComponent from 'react-native/Libraries/Utilities/codegenNativeComponent';

export interface AirPlayButtonNativeProps extends ViewProps {
  tintColor?: ColorValue;
  activeTintColor?: ColorValue;
  prioritizesVideoDevices?: WithDefault<boolean, true>;
  onWillPresentRoutes?: DirectEventHandler<null>;
  onDidDismissRoutes?: DirectEventHandler<null>;
}

export default codegenNativeComponent<AirPlayButtonNativeProps>(
  'RNCAirPlayButton',
  { excludedPlatforms: ['android'] }
);
