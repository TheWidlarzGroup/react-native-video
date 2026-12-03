/**
 * The fullscreen and picture in picture commands of a web VideoView (its ref). As on iOS and
 * Android, a view leaves only its own fullscreen or picture in picture: `document` has one of
 * each, and it may belong to another view or to the app. A request the browser refuses (no
 * user gesture, nothing to leave) changes nothing and is not an unhandled rejection.
 *
 * Safari: on an iPhone only the `<video>` itself can go fullscreen (`webkitEnterFullscreen`);
 * `requestFullscreen` exists on elements there but does nothing, and `document.fullscreenEnabled`
 * says so. Older desktop Safari has only the `webkit`-prefixed element API. Picture in picture
 * goes through `webkitSetPresentationMode` where the video supports it, as video.js does: on iOS
 * the standard API may be there and still do nothing.
 */

const ignore = () => {};

// The WebKit additions to the DOM types.
type WebKitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};
type WebKitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};
type WebKitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

const currentDocument = (): WebKitDocument | undefined =>
  typeof document === 'undefined' ? undefined : document;

/** Calls a fullscreen or PiP function that may return a promise, may throw, or neither. */
function attempt(fn: () => Promise<void> | void) {
  try {
    fn()?.catch(ignore);
  } catch {
    // The browser refused (for example no user gesture): nothing changes.
  }
}

/** Whether an element (not only a video) can go fullscreen. False on an iPhone. */
function canFullscreenElements(doc: WebKitDocument | undefined): boolean {
  const flags = [doc?.fullscreenEnabled, doc?.webkitFullscreenEnabled].filter(
    (flag) => flag !== undefined
  );
  // A browser that does not say is asked anyway, as before.
  return flags.length === 0 || flags.some(Boolean);
}

function fullscreenElement(doc: WebKitDocument): Element | null {
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function isFullscreenIn(
  container: HTMLElement,
  doc: WebKitDocument
): boolean {
  const element = fullscreenElement(doc);
  return !!element && (element === container || container.contains(element));
}

function supportsPresentationMode(video: WebKitVideo): boolean {
  return (
    typeof video.webkitSetPresentationMode === 'function' &&
    video.webkitSupportsPresentationMode?.('picture-in-picture') === true
  );
}

export function enterFullscreen(
  container: HTMLElement | null,
  video?: HTMLVideoElement | null,
  doc: WebKitDocument | undefined = currentDocument()
) {
  const element = container as WebKitElement | null;
  if (element && canFullscreenElements(doc)) {
    if (element.requestFullscreen) {
      attempt(() => element.requestFullscreen());
      return;
    }
    if (element.webkitRequestFullscreen) {
      attempt(() => element.webkitRequestFullscreen!());
      return;
    }
  }
  const webkitVideo = video as WebKitVideo | null | undefined;
  if (webkitVideo?.webkitEnterFullscreen) {
    attempt(() => webkitVideo.webkitEnterFullscreen!());
  }
}

export function exitFullscreen(
  container: HTMLElement | null,
  doc: WebKitDocument | undefined = currentDocument(),
  video?: HTMLVideoElement | null
) {
  const webkitVideo = video as WebKitVideo | null | undefined;
  if (
    webkitVideo?.webkitDisplayingFullscreen &&
    webkitVideo.webkitExitFullscreen
  ) {
    attempt(() => webkitVideo.webkitExitFullscreen!());
    return;
  }
  if (!container || !doc || !isFullscreenIn(container, doc)) return;
  if (doc.exitFullscreen) {
    attempt(() => doc.exitFullscreen());
  } else if (doc.webkitExitFullscreen) {
    attempt(() => doc.webkitExitFullscreen!());
  }
}

export function enterPictureInPicture(video: HTMLVideoElement | null) {
  if (!video) return;
  const webkitVideo = video as WebKitVideo;
  if (supportsPresentationMode(webkitVideo)) {
    attempt(() => webkitVideo.webkitSetPresentationMode!('picture-in-picture'));
    return;
  }
  if (video.requestPictureInPicture) {
    attempt(() => video.requestPictureInPicture().then(ignore));
  }
}

export function exitPictureInPicture(
  video: HTMLVideoElement | null,
  doc: WebKitDocument | undefined = currentDocument()
) {
  if (!video) return;
  const webkitVideo = video as WebKitVideo;
  if (
    webkitVideo.webkitPresentationMode === 'picture-in-picture' &&
    webkitVideo.webkitSetPresentationMode
  ) {
    attempt(() => webkitVideo.webkitSetPresentationMode!('inline'));
    return;
  }
  if (!doc || doc.pictureInPictureElement !== video) return;
  if (doc.exitPictureInPicture) attempt(() => doc.exitPictureInPicture());
}

export function canEnterPictureInPicture(
  video: HTMLVideoElement | null,
  doc: WebKitDocument | undefined = currentDocument()
): boolean {
  if (video && supportsPresentationMode(video as WebKitVideo)) return true;
  return doc?.pictureInPictureEnabled ?? false;
}

/** Whether the video is in picture in picture, by the standard API or by Safari's. */
export function isInPictureInPicture(
  video: HTMLVideoElement,
  doc: WebKitDocument | undefined = currentDocument()
): boolean {
  return (
    (video as WebKitVideo).webkitPresentationMode === 'picture-in-picture' ||
    (!!doc && doc.pictureInPictureElement === video)
  );
}

/** Whether the view is in fullscreen: its container (or the video in it), or Safari's video fullscreen. */
export function isViewInFullscreen(
  container: HTMLElement | null,
  video: HTMLVideoElement,
  doc: WebKitDocument | undefined = currentDocument()
): boolean {
  if ((video as WebKitVideo).webkitDisplayingFullscreen) return true;
  return !!container && !!doc && isFullscreenIn(container, doc);
}
