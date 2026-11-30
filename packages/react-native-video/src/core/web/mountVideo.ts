/**
 * Puts the player's `<video>` into a view's container. The element of the player the view
 * showed before leaves it: both would fill the container, one under the other. An element that
 * is in place already is not touched, so playback goes on.
 */
export function mountVideo(container: HTMLElement, video: HTMLVideoElement) {
  for (const child of Array.from(container.children)) {
    if (child !== video) child.remove();
  }
  if (video.parentNode !== container) {
    container.appendChild(video);
  }
}
