import { useEffect, useInsertionEffect, useRef } from 'react';
import type { VideoPlayer } from '../VideoPlayer.web';
import type { VideoViewEvents } from '../types/Events';
import type { ListenerSubscription } from '../types/EventEmitter';
import type { WebEventEmitter } from '../web/WebEventEmitter';
import { isInPictureInPicture, isViewInFullscreen } from '../web/viewCommands';

function bindViewDOMEvents(
  emitter: WebEventEmitter,
  video: HTMLVideoElement,
  container: HTMLElement | null
): () => void {
  const cleanups: Array<() => void> = [];

  const on = (target: EventTarget, event: string, handler: () => void) => {
    target.addEventListener(event, handler);
    cleanups.push(() => target.removeEventListener(event, handler));
  };

  // Safari fires its own events next to (or instead of) the standard ones: a change is reported
  // once, whichever event brings it.
  let isFullscreen = false;
  let isPictureInPicture = false;

  const setFullscreen = (next: boolean) => {
    if (next === isFullscreen) return;
    isFullscreen = next;
    emitter.__emit(next ? 'willEnterFullscreen' : 'willExitFullscreen');
    emitter.__emit('onFullscreenChange', next);
  };
  const setPictureInPicture = (next: boolean) => {
    if (next === isPictureInPicture) return;
    isPictureInPicture = next;
    emitter.__emit(
      next ? 'willEnterPictureInPicture' : 'willExitPictureInPicture'
    );
    emitter.__emit('onPictureInPictureChange', next);
  };

  if (container) {
    const onContainerChange = () =>
      setFullscreen(isViewInFullscreen(container, video));
    on(container, 'fullscreenchange', onContainerChange);
    // Desktop Safari before 16.4.
    on(container, 'webkitfullscreenchange', onContainerChange);
  }
  // iPhone Safari: only the video goes fullscreen.
  on(video, 'webkitbeginfullscreen', () => setFullscreen(true));
  on(video, 'webkitendfullscreen', () => setFullscreen(false));

  on(video, 'enterpictureinpicture', () => setPictureInPicture(true));
  on(video, 'leavepictureinpicture', () => setPictureInPicture(false));
  on(video, 'webkitpresentationmodechanged', () =>
    setPictureInPicture(isInPictureInPicture(video))
  );

  return () => cleanups.forEach((fn) => fn());
}

export function useViewEvents(
  player: VideoPlayer,
  containerRef: React.RefObject<HTMLDivElement | null>,
  props: Partial<VideoViewEvents>
) {
  const emitter = player.__getEmitter();
  const callbacksRef = useRef(props);
  useInsertionEffect(() => {
    callbacksRef.current = props;
  });

  useEffect(() => {
    const unbindDOM = bindViewDOMEvents(
      emitter,
      player.__getMedia(),
      containerRef.current
    );

    const subs: ListenerSubscription[] = [];
    for (const event of Object.keys(callbacksRef.current)) {
      subs.push(
        emitter.__addListener(event, (...args: unknown[]) => {
          // Each event has its own argument list; the emitter hands them over untyped.
          const callback = callbacksRef.current[
            event as keyof VideoViewEvents
          ] as ((...eventArgs: unknown[]) => void) | undefined;
          callback?.(...args);
        })
      );
    }

    return () => {
      unbindDOM();
      subs.forEach((sub) => sub.remove());
    };
  }, [player, emitter, containerRef]);
}

export function addViewEventListener<Event extends keyof VideoViewEvents>(
  player: VideoPlayer,
  event: Event,
  callback: VideoViewEvents[Event]
): ListenerSubscription {
  return player.__getEmitter().__addListener(event, callback);
}
