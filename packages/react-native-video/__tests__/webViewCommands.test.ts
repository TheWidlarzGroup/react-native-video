import { expect, test } from 'bun:test';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const viewCommands: string = '../src/core/web/viewCommands';
const {
  enterFullscreen,
  exitFullscreen,
  enterPictureInPicture,
  exitPictureInPicture,
  canEnterPictureInPicture,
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

// Safari. On an iPhone only the <video> can go fullscreen (webkitEnterFullscreen), and
// document.fullscreenEnabled is false although elements have requestFullscreen. Picture in
// picture goes through webkitSetPresentationMode where the video supports it.

const webkitVideo = (state: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  const video: Record<string, unknown> = {
    webkitEnterFullscreen: () => calls.push('webkitEnterFullscreen'),
    webkitExitFullscreen: () => calls.push('webkitExitFullscreen'),
    webkitSupportsPresentationMode: (mode: string) =>
      mode === 'picture-in-picture',
    webkitSetPresentationMode: (mode: string) =>
      calls.push(`webkitSetPresentationMode ${mode}`),
    requestPictureInPicture: () => {
      calls.push('requestPictureInPicture');
      return Promise.resolve();
    },
    ...state,
  };
  return { calls, video };
};

const fullscreenContainer = (calls: string[]) => ({
  requestFullscreen: () => {
    calls.push('container.requestFullscreen');
    return Promise.resolve();
  },
});

test('web (iPhone Safari): enterFullscreen falls back to the video', () => {
  const { calls, video } = webkitVideo();
  enterFullscreen(fullscreenContainer(calls), video, {
    fullscreenEnabled: false,
  });
  expect(calls).toEqual(['webkitEnterFullscreen']);
});

test('web: where elements can go fullscreen, the container does', () => {
  const { calls, video } = webkitVideo();
  enterFullscreen(fullscreenContainer(calls), video, {
    fullscreenEnabled: true,
  });
  expect(calls).toEqual(['container.requestFullscreen']);
});

test('web (older desktop Safari): the prefixed element API is used', () => {
  const calls: string[] = [];
  const container = {
    webkitRequestFullscreen: () => calls.push('webkitRequestFullscreen'),
  };
  enterFullscreen(container, null, { webkitFullscreenEnabled: true });
  expect(calls).toEqual(['webkitRequestFullscreen']);
});

test("web (iPhone Safari): exitFullscreen leaves the video's own fullscreen", () => {
  const { calls, video } = webkitVideo({ webkitDisplayingFullscreen: true });
  exitFullscreen(element(), { fullscreenElement: null }, video);
  expect(calls).toEqual(['webkitExitFullscreen']);
});

test('web (older desktop Safari): exitFullscreen uses the prefixed document API', () => {
  const calls: string[] = [];
  const container = element();
  exitFullscreen(container, {
    webkitFullscreenElement: container,
    webkitExitFullscreen: () => calls.push('webkitExitFullscreen'),
  });
  expect(calls).toEqual(['webkitExitFullscreen']);
});

test('web (Safari): picture in picture goes through the presentation mode', () => {
  const { calls, video } = webkitVideo();
  enterPictureInPicture(video);
  exitPictureInPicture(video, {}); // not in picture in picture: nothing
  video.webkitPresentationMode = 'picture-in-picture';
  exitPictureInPicture(video, {});
  expect(calls).toEqual([
    'webkitSetPresentationMode picture-in-picture',
    'webkitSetPresentationMode inline',
  ]);
});

test('web: without the presentation mode, picture in picture uses the standard API', () => {
  const { calls, video } = webkitVideo({
    webkitSupportsPresentationMode: () => false,
  });
  enterPictureInPicture(video);
  expect(calls).toEqual(['requestPictureInPicture']);
});

test('web: canEnterPictureInPicture says yes for the presentation mode or the standard API', () => {
  expect(canEnterPictureInPicture(webkitVideo().video, {})).toBe(true);
  expect(canEnterPictureInPicture({}, { pictureInPictureEnabled: true })).toBe(
    true
  );
  expect(canEnterPictureInPicture({}, {})).toBe(false);
});

test('web: a webkit call that throws (no user gesture) changes nothing', () => {
  const video = {
    webkitEnterFullscreen: () => {
      throw new Error('not allowed');
    },
  };
  expect(() =>
    enterFullscreen(null, video, { fullscreenEnabled: false })
  ).not.toThrow();
});
