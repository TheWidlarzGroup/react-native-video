import { describe, test, expect } from 'bun:test';
import {
  CLEARKEY_KEYS,
  CLEARKEY_KID,
  base64UrlToHex,
  clearKeyLicense,
  hexToBase64Url,
} from './clearkey.mjs';

const KID_B64 = hexToBase64Url(CLEARKEY_KID);

describe('base64url key ids', () => {
  test('round-trip 16 bytes, with or without padding', () => {
    expect(KID_B64).toHaveLength(22);
    expect(base64UrlToHex(KID_B64)).toBe(CLEARKEY_KID);
    expect(base64UrlToHex(`${KID_B64}==`)).toBe(CLEARKEY_KID);
  });

  test('reject what is not 16 bytes of base64url', () => {
    for (const value of [undefined, 1, '', 'abc', `${KID_B64}A`, KID_B64.replace(/.$/, '+')]) {
      expect(base64UrlToHex(value)).toBeNull();
    }
    expect(() => hexToBase64Url('abc')).toThrow();
  });
});

describe('clearKeyLicense', () => {
  test('answers a known key id with its key, as asked for', () => {
    const license = clearKeyLicense(JSON.stringify({ kids: [KID_B64], type: 'temporary' }));
    expect(license).toEqual({
      keys: [{ kty: 'oct', kid: KID_B64, k: hexToBase64Url(CLEARKEY_KEYS[CLEARKEY_KID]) }],
      type: 'temporary',
    });
    expect(Buffer.from(license.keys[0].k, 'base64url').toString('hex')).toBe(
      CLEARKEY_KEYS[CLEARKEY_KID]
    );
  });

  test('says temporary when the request names no type', () => {
    expect(clearKeyLicense(JSON.stringify({ kids: [KID_B64] })).type).toBe('temporary');
  });

  test('answers nothing for an unknown key id, a bad body or no key ids', () => {
    const unknown = hexToBase64Url('00112233445566778899aabbccddeeff');
    for (const body of [
      JSON.stringify({ kids: [unknown] }),
      JSON.stringify({ kids: [KID_B64, unknown] }),
      JSON.stringify({ kids: [] }),
      JSON.stringify({ kids: 'x' }),
      JSON.stringify(null),
      '{',
      '',
    ]) {
      expect(clearKeyLicense(body)).toBeNull();
    }
  });
});
