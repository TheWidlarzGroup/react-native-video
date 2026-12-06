// ClearKey licenses for the encrypted fixture media/dash-clearkey/ (made by generate.sh,
// checked by dash-clearkey.test.mjs). Test keys, public on purpose: they protect nothing but
// that fixture.
//
// The request and the answer are the W3C ClearKey JSON that Android's ClearKey MediaDrm sends
// and reads: `{"kids":["<base64url>"],"type":"temporary"}` and
// `{"keys":[{"kty":"oct","kid":"<base64url>","k":"<base64url>"}],"type":"temporary"}`.

/** Key id → key, both 16 bytes in hex. */
export const CLEARKEY_KEYS = Object.freeze({
  a7e61c373e219033c21091fa607bf3b8: '76a6c65c5ea762046bd749a2e632ccbb',
});

export const CLEARKEY_KID = Object.keys(CLEARKEY_KEYS)[0];

const HEX_16 = /^[0-9a-f]{32}$/;

/** 16 bytes in hex → base64url without padding, as ClearKey JSON carries them. */
export function hexToBase64Url(hex) {
  if (!HEX_16.test(hex)) throw new Error(`expected 16 bytes in hex, got ${hex}`);
  return Buffer.from(hex, 'hex').toString('base64url');
}

/** A ClearKey key id (base64url, padded or not) → hex, or null when it is not 16 bytes. */
export function base64UrlToHex(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{22}(==)?$/.test(value)) return null;
  return Buffer.from(value, 'base64url').toString('hex');
}

/**
 * The license for a ClearKey request body, or null when the body is not a request for keys
 * this server has. Each key id is answered as it was asked for.
 */
export function clearKeyLicense(body, keys = CLEARKEY_KEYS) {
  let request;
  try {
    request = JSON.parse(body);
  } catch {
    return null;
  }
  if (!request || !Array.isArray(request.kids) || request.kids.length === 0) return null;
  const answered = [];
  for (const kid of request.kids) {
    const hex = base64UrlToHex(kid);
    const key = hex === null ? undefined : keys[hex];
    if (key === undefined) return null;
    answered.push({ kty: 'oct', kid, k: hexToBase64Url(key) });
  }
  return { keys: answered, type: typeof request.type === 'string' ? request.type : 'temporary' };
}
