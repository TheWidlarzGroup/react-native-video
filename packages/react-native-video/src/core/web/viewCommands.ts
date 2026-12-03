/**
 * The fullscreen and picture in picture commands of a web VideoView (its ref). As on iOS and
 * Android, a view leaves only its own fullscreen or picture in picture: `document` has one of
 * each, and it may belong to another view or to the app. A request the browser refuses (no
 * user gesture, nothing to leave) changes nothing and is not an unhandled rejection.
 */

const ignore = () => {};

function isFullscreenIn(container: HTMLElement, doc: Document): boolean {
  const element = doc.fullscreenElement;
  return !!element && (element === container || container.contains(element));
}

export function enterFullscreen(container: HTMLElement | null) {
  container?.requestFullscreen?.()?.catch(ignore);
}

export function exitFullscreen(
  container: HTMLElement | null,
  doc: Document = document
) {
  if (!container || !isFullscreenIn(container, doc)) return;
  doc.exitFullscreen?.()?.catch(ignore);
}

export function enterPictureInPicture(video: HTMLVideoElement | null) {
  video?.requestPictureInPicture?.()?.catch(ignore);
}

export function exitPictureInPicture(
  video: HTMLVideoElement | null,
  doc: Document = document
) {
  if (!video || doc.pictureInPictureElement !== video) return;
  doc.exitPictureInPicture?.()?.catch(ignore);
}
