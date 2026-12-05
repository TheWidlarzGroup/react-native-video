import { beforeEach, describe, expect, it } from 'bun:test';

import { drmPluginManager, resetNativeMocks } from './helpers/nativeMocks';

// Dynamic, so the fakes are registered before the plugin creates its PluginManager.
const Drm = await import('../../drm-plugin/src/index');

describe('@react-native-video/drm', () => {
  beforeEach(() => {
    Drm.disable();
    resetNativeMocks();
  });

  it('isEnabled follows enable() and disable()', () => {
    expect(Drm.isEnabled).toBe(false);

    Drm.enable();
    expect(drmPluginManager.isEnabled).toBe(true);
    expect(Drm.isEnabled).toBe(true);

    Drm.disable();
    expect(Drm.isEnabled).toBe(false);

    Drm.enable();
    expect(Drm.isEnabled).toBe(true);
  });
});
