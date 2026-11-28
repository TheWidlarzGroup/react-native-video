import { getHostComponent } from 'react-native-nitro-modules';
import type {
  ReactNativeVideoViewMethods,
  ReactNativeVideoViewProps,
} from '../../spec/nitro/ReactNativeVideoView.nitro';

/**
 * The native video view: a Nitro Hybrid View (new architecture only). The view config comes from
 * nitrogen, read lazily on the first render. It is required by the package name (exported in
 * package.json), not by a relative path: Metro with package exports (RN 0.79+) loads this file
 * from `lib/module`, one directory deeper than `src`, so a relative path fits only one of them.
 */
export const NativeVideoView = getHostComponent<
  ReactNativeVideoViewProps,
  ReactNativeVideoViewMethods
>(
  'ReactNativeVideoView',

  () =>
    require('react-native-video/nitrogen/generated/shared/json/ReactNativeVideoViewConfig.json')
);
