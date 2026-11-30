import { describe, test, expect } from 'bun:test';
import { mediaKey, sendMediaKey } from './media-key.mjs';

describe('mediaKey', () => {
  test('accepts play, pause and stop', () => {
    for (const key of ['play', 'pause', 'stop']) expect(mediaKey(`/__media-key?key=${key}`)).toBe(key);
  });

  test('rejects anything else, a missing key and repeats', () => {
    for (const url of [
      '/__media-key',
      '/__media-key?key=',
      '/__media-key?key=next',
      '/__media-key?key=play%20;rm',
      '/__media-key?key=play&key=stop',
    ]) {
      expect(mediaKey(url)).toBeNull();
    }
  });
});

describe('sendMediaKey', () => {
  function harness(result) {
    const calls = [];
    return {
      calls,
      run: async (file, args) => {
        calls.push([file, ...args]);
        if (result instanceof Error) throw result;
        return result;
      },
    };
  }

  test('dispatches the key on the emulator adb picks', async () => {
    const h = harness({ stdout: '' });
    expect(await sendMediaKey({ key: 'pause', adb: 'adb', run: h.run })).toEqual({ ok: true });
    expect(h.calls).toEqual([['adb', 'shell', 'cmd', 'media_session', 'dispatch', 'pause']]);
  });

  test('dispatches the key on the given emulator', async () => {
    const h = harness({ stdout: '' });
    await sendMediaKey({ key: 'stop', serial: 'emulator-5556', adb: '/sdk/adb', run: h.run });
    expect(h.calls).toEqual([
      ['/sdk/adb', '-s', 'emulator-5556', 'shell', 'cmd', 'media_session', 'dispatch', 'stop'],
    ]);
  });

  test('reports adb failing to run', async () => {
    const h = harness(new Error('error: no emulators found'));
    expect(await sendMediaKey({ key: 'play', run: h.run })).toEqual({
      ok: false,
      error: 'error: no emulators found',
    });
  });
});
