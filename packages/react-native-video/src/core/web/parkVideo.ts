/**
 * Keeps a playing `<video>` in the document when the view that showed it goes away.
 *
 * A browser pauses a media element that leaves the document. On iOS and Android a player keeps
 * playing without a view (its sound goes on, and a view mounted later shows it where it is). So
 * when a view unmounts while its video plays, the element moves, in the same task, into a hidden
 * 0×0 holder in `document.body` and stays in the document. The next view takes it from there
 * (`mountVideo` moves it), and `release()` takes it out.
 */

const HOLDER_ATTRIBUTE = 'data-react-native-video-holder';

let holder: HTMLElement | null = null;

function getHolder(doc: Document): HTMLElement {
  if (!holder || holder.ownerDocument !== doc) {
    holder = doc.createElement('div');
    holder.setAttribute(HOLDER_ATTRIBUTE, '');
    holder.setAttribute('aria-hidden', 'true');
    Object.assign(holder.style, {
      position: 'fixed',
      width: '0',
      height: '0',
      overflow: 'hidden',
      opacity: '0',
      pointerEvents: 'none',
    });
  }
  if (!holder.isConnected) doc.body.appendChild(holder);
  return holder;
}

/**
 * A view is unmounting. If its container holds the video and the video plays, the video moves to
 * the holder; otherwise nothing happens (a paused video loses nothing by leaving the document).
 */
export function parkVideo(video: HTMLVideoElement, container: Element | null) {
  if (!container || video.parentNode !== container) return;
  if (video.paused || !video.isConnected) return;
  getHolder(video.ownerDocument).appendChild(video);
}

/** Takes the video out of the holder, if it is there (the player is released). */
export function unparkVideo(video: HTMLVideoElement) {
  const parent = video.parentElement;
  if (parent?.hasAttribute(HOLDER_ATTRIBUTE)) parent.removeChild(video);
}
