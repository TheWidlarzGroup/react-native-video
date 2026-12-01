import { test, expect } from 'bun:test';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const webThumbnails: string = '../src/core/web/thumbnails';
const { WebVideoThumbnail } = await import(webThumbnails);

// The first bytes of a JPEG (SOI and an APP0 marker).
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: Error) => error.message
  );

const make = () => new WebVideoThumbnail(JPEG.slice().buffer, 160, 90, 1, 0.97);

test('a web thumbnail has the native shape: sizes, times and its JPEG bytes', async () => {
  const thumbnail = make();
  expect([
    thumbnail.width,
    thumbnail.height,
    thumbnail.requestedTime,
    thumbnail.actualTime,
  ]).toEqual([160, 90, 1, 0.97]);
  expect([...new Uint8Array(thumbnail.getFileData())]).toEqual([...JPEG]);
  expect([...new Uint8Array(await thumbnail.getFileDataAsync())]).toEqual([
    ...JPEG,
  ]);
  expect(thumbnail.toDataUri()).toBe(
    `data:image/jpeg;base64,${Buffer.from(JPEG).toString('base64')}`
  );
});

test('getFileData hands out a copy: changing it does not change the thumbnail', () => {
  const thumbnail = make();
  new Uint8Array(thumbnail.getFileData()).fill(0);
  expect(new Uint8Array(thumbnail.getFileData())[0]).toBe(0xff);
});

test('saving to a file is not supported on the web', async () => {
  const thumbnail = make();
  expect(await failure(thumbnail.saveToFileAsync('/tmp/x.jpg'))).toMatch(
    /not supported on web/
  );
  expect(await failure(thumbnail.saveToTemporaryFileAsync())).toMatch(
    /not supported on web/
  );
});

test('after dispose() every method fails with a clear error', async () => {
  const thumbnail = make();
  thumbnail.dispose();
  expect(() => thumbnail.getFileData()).toThrow(/disposed/);
  expect(() => thumbnail.toDataUri()).toThrow(/disposed/);
  expect(await failure(thumbnail.getFileDataAsync())).toMatch(/disposed/);
  // The sizes and times stay readable.
  expect(thumbnail.width).toBe(160);
});
