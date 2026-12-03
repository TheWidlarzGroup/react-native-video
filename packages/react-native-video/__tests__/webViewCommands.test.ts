import { expect, test } from 'bun:test';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const viewCommands: string = '../src/core/web/viewCommands';
const {
  enterFullscreen,
  exitFullscreen,
  enterPictureInPicture,
  exitPictureInPicture,
} = await import(viewCommands);

// `document` has one fullscreen element and one picture in picture element. A view's ref used to
// call document.exitFullscreen()/exitPictureInPicture() whatever was there, so one view left the
// fullscreen of another (or of the app), and with nothing there the promise rejected unhandled.

const element = (children: object[] = []) => ({
  contains: (other: object) => other === undefined || children.includes(other),
});

const fakeDocument = (state: {
  fullscreenElement?: object | null;
  pictureInPictureElement?: object | null;
}) => {
  const calls: string[] = [];
  return {
    calls,
    doc: {
      ...state,
      exitFullscreen: () => {
        calls.push('exitFullscreen');
        return Promise.resolve();
      },
      exitPictureInPicture: () => {
        calls.push('exitPictureInPicture');
        return Promise.resolve();
      },
    },
  };
};

test('web: a view leaves its own fullscreen', () => {
  const container = element();
  const { calls, doc } = fakeDocument({ fullscreenElement: container });
  exitFullscreen(container, doc);
  expect(calls).toEqual(['exitFullscreen']);
});

test('web: a view leaves fullscreen of an element inside it (the <video>)', () => {
  const video = {};
  const container = element([video]);
  const { calls, doc } = fakeDocument({ fullscreenElement: video });
  exitFullscreen(container, doc);
  expect(calls).toEqual(['exitFullscreen']);
});

test("web: a view does not leave another view's fullscreen, nor the app's", () => {
  const { calls, doc } = fakeDocument({ fullscreenElement: element() });
  exitFullscreen(element(), doc);
  expect(calls).toEqual([]);
});

test('web: exitFullscreen without fullscreen does nothing', () => {
  const { calls, doc } = fakeDocument({ fullscreenElement: null });
  exitFullscreen(element(), doc);
  expect(calls).toEqual([]);
});

test('web: a view leaves only its own picture in picture', () => {
  const video = {};
  const own = fakeDocument({ pictureInPictureElement: video });
  exitPictureInPicture(video, own.doc);
  expect(own.calls).toEqual(['exitPictureInPicture']);

  const other = fakeDocument({ pictureInPictureElement: {} });
  exitPictureInPicture(video, other.doc);
  expect(other.calls).toEqual([]);
});

test('web: a refused request is not an unhandled rejection', async () => {
  const rejected: Promise<void>[] = [];
  const refuse = () => {
    const promise = Promise.reject(new Error('not allowed'));
    rejected.push(promise);
    return promise;
  };
  let unhandled = 0;
  const onUnhandled = () => unhandled++;
  process.on('unhandledRejection', onUnhandled);
  try {
    enterFullscreen({ requestFullscreen: refuse });
    enterPictureInPicture({ requestPictureInPicture: refuse });
    await Promise.allSettled(rejected);
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(rejected).toHaveLength(2);
  expect(unhandled).toBe(0);
});
