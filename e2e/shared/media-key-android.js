// Sends a media key to the Android emulator through the fixture server (see
// e2e/fixtures/media-key.mjs).
//
// env: KEY (play, pause or stop); FIXTURE_PORT (optional, where the fixture server listens,
// else 8090); ANDROID_SERIAL (optional, which emulator, else the one adb picks).
const port = typeof FIXTURE_PORT === 'undefined' || FIXTURE_PORT === '' ? '8090' : FIXTURE_PORT;
const device = typeof ANDROID_SERIAL === 'undefined' ? '' : ANDROID_SERIAL;
const response = http.post(
  'http://localhost:' + port + '/__media-key?key=' + encodeURIComponent(KEY) + '&device=' + encodeURIComponent(device),
  { body: '' }
);
if (!response.ok) throw new Error('media key ' + KEY + ' failed: HTTP ' + response.status + ' ' + response.body);
