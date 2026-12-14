import { PluginManager } from './PluginManager.nitro';

const pluginManager = new PluginManager();

/**
 * Whether the plugin is registered with react-native-video. On iOS the native side enables it
 * when the module loads; on Android it is off until `enable()`. A live binding: it follows
 * `enable()` and `disable()`, so read it where you need it instead of copying it into a
 * constant at import time.
 */
export let isEnabled: boolean = pluginManager.isEnabled;

export function enable() {
  pluginManager.enable();
  isEnabled = pluginManager.isEnabled;
}

export function disable() {
  pluginManager.disable();
  isEnabled = pluginManager.isEnabled;
}
