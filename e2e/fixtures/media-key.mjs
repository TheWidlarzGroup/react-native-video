// Sends a media key to the Android emulator's active media session for a Maestro flow (POST
// /__media-key, called from e2e/shared/media-key-android.js), as a headset or the lock screen
// would: `cmd media_session dispatch` goes through the system's media session service, so it
// reaches the player only if the library put a session up (smoke-media-session.yaml).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { defaultAdb } from './gsm.mjs';

const execFileAsync = promisify(execFile);

// Only these values ever reach the process arguments.
const KEYS = new Set(['play', 'pause', 'stop']);

// The key from `?key=play|pause|stop`, or null unless it is exactly one of them.
export function mediaKey(requestUrl) {
  const values = new URL(requestUrl, 'http://x').searchParams.getAll('key');
  return values.length === 1 && KEYS.has(values[0]) ? values[0] : null;
}

export async function sendMediaKey({
  key,
  serial,
  adb = defaultAdb(),
  run = (file, args) => execFileAsync(file, args, { timeout: 30_000 }),
}) {
  const args = [...(serial ? ['-s', serial] : []), 'shell', 'cmd', 'media_session', 'dispatch', key];
  try {
    await run(adb, args);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
