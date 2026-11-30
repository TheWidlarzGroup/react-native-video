import { type ConfigPlugin, createRunOncePlugin } from '@expo/config-plugins';
import type { ConfigProps } from './@types';
import { withAds } from './withAds';
import { getPackageInfo } from './getPackageInfo';
import { withAndroidExtensions } from './withAndroidExtensions';
import { withAndroidPictureInPicture } from './withAndroidPictureInPicture';
import { withBackgroundAudio } from './withBackgroundAudio';
import { withAndroidNotificationControls } from './withAndroidNotificationControls';

const withRNVideo: ConfigPlugin<ConfigProps> = (config, props = {}) => {
  if (props.enableAndroidPictureInPicture) {
    config = withAndroidPictureInPicture(
      config,
      props.enableAndroidPictureInPicture
    );
  }

  if (props.androidExtensions != null) {
    config = withAndroidExtensions(config, props.androidExtensions);
  }

  if (props.enableBackgroundAudio) {
    config = withBackgroundAudio(config, props.enableBackgroundAudio);
  }

  if (props.enableAndroidPlaybackService !== false) {
    config = withAndroidNotificationControls(config);
  }

  // Unset leaves the native projects alone; an explicit `false` reverses an earlier `true`.
  if (props.enableAds != null) {
    config = withAds(config, {
      enabled: props.enableAds,
      reactNativeTestApp: props.reactNativeTestApp,
    });
  }

  return config;
};

const { name, version } = getPackageInfo();

export default createRunOncePlugin(withRNVideo, name, version);
