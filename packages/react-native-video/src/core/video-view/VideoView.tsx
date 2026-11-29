import * as React from 'react';
import { Platform } from 'react-native';
import { callback } from 'react-native-nitro-modules';
import type { ReactNativeVideoView } from '../../spec/nitro/ReactNativeVideoView.nitro';
import type { ListenerSubscription } from '../../spec/nitro/VideoPlayerEventEmitter.nitro';
import { resolveControlsStyles } from '../types/ControlsStyles';
import { type VideoViewEvents } from '../types/Events';
import { tryParseNativeVideoError, VideoError } from '../types/VideoError';
import type { VideoPlayer } from '../VideoPlayer';
import { NativeVideoView } from './NativeVideoView';
import { hasShownFirstFrame, trackFirstFrame } from './firstFrame';
import {
  hasVideoViewOverlay,
  VideoViewOverlay,
  VideoViewOverlayHost,
} from './VideoViewOverlay';
import type { VideoViewProps, VideoViewRef } from './VideoViewProps';

type ViewEventName = keyof VideoViewEvents;
// Listeners are kept untyped per event; addEventListener() is typed at the boundary. One entry
// per addEventListener() call, so a listener added twice is called twice, as before Nitro views.
type ViewListeners = Partial<Record<ViewEventName, Set<{ listener: unknown }>>>;

const VIEW_EVENTS: readonly ViewEventName[] = [
  'onPictureInPictureChange',
  'onFullscreenChange',
  'willEnterFullscreen',
  'willExitFullscreen',
  'willEnterPictureInPicture',
  'willExitPictureInPicture',
];

const callNativeView = <T,>(
  view: ReactNativeVideoView | null,
  func: (view: ReactNativeVideoView) => T
): T => {
  try {
    if (view === null) {
      throw new VideoError(
        'view/not-found',
        'The native video view is not mounted'
      );
    }

    return func(view);
  } catch (error) {
    throw tryParseNativeVideoError(error);
  }
};

// Android reports "ready to display" once per source, whichever view draws the first
// frame, so a view that mounts later gets no event: it is covered only while the source
// has not shown a frame yet. The player's status can't tell, since a stall or the end
// makes it "loading" or "idle" after the frame. iOS reports it for every view.
const isReadyToDisplay = (player: VideoViewProps['player']) =>
  Platform.OS === 'android' && hasShownFirstFrame(player);

/**
 * VideoView is a component that allows you to display a video from a {@link VideoPlayer}.
 *
 * @param player - The player to play the video - {@link VideoPlayer}
 * @param controls - Whether to show the controls. Defaults to false.
 * @param style - The style of the video view - {@link ViewStyle}
 * @param pictureInPicture - Whether to show the picture in picture button. Defaults to false.
 * @param autoEnterPictureInPicture - Whether to automatically enter picture in picture mode
 * when the video is playing. Defaults to false.
 * @param resizeMode - How the video should be resized to fit the view. Defaults to 'none'.
 */
const VideoView = React.forwardRef<VideoViewRef, VideoViewProps>(
  (
    {
      player,
      controls,
      pictureInPicture,
      autoEnterPictureInPicture,
      resizeMode,
      keepScreenAwake,
      surfaceType,
      controlsStyles,
      fullscreenOrientation,
      fullscreenAutorotate,
      subtitleStyle,
      onPictureInPictureChange,
      onFullscreenChange,
      willEnterFullscreen,
      willExitFullscreen,
      willEnterPictureInPicture,
      willExitPictureInPicture,
      poster,
      posterResizeMode,
      renderLoader,
      shutterColor,
      hideShutterView,
      ...viewProps
    },
    ref
  ) => {
    // Before the native view exists, so the player's first frame is never missed.
    trackFirstFrame(player);

    // The native view (a Nitro Hybrid View), set through `hybridRef` when it mounts.
    const nativeView = React.useRef<ReactNativeVideoView | null>(null);

    // Event props and listeners added with `ref.addEventListener()`. The native view gets one
    // stable callback per event, set once, which calls whatever is current, so a new inline
    // callback does not reach native on every render.
    const eventProps: Partial<VideoViewEvents> = {
      onPictureInPictureChange,
      onFullscreenChange,
      willEnterFullscreen,
      willExitFullscreen,
      willEnterPictureInPicture,
      willExitPictureInPicture,
    };
    const latestEventProps = React.useRef(eventProps);
    latestEventProps.current = eventProps;
    const listeners = React.useRef<ViewListeners>({});

    // Cleared before React removes the native view, so an event the native side still sends
    // while it goes away (fullscreen closing because of the unmount) reaches no callback,
    // as before Nitro views. Listeners added through the ref end with the view, too.
    //
    // An insertion effect, because its cleanup runs only when React deletes the view. Layout and
    // passive effects are also undone when React hides it (a frozen screen, `Activity`), and a
    // hidden view keeps its native view: it still gets events (picture in picture closed from
    // another screen), and native does not call `hybridRef` again when it is shown. React skips
    // the cleanup for a view it deletes while hidden; native drops the callbacks then, too.
    const mounted = React.useRef(true);
    React.useInsertionEffect(() => {
      mounted.current = true;
      const viewListeners = listeners;
      const viewRef = nativeView;
      return () => {
        mounted.current = false;
        viewListeners.current = {};
        viewRef.current = null;
      };
    }, []);

    const nativeCallbacks = React.useMemo(() => {
      const emit = <Event extends ViewEventName>(
        event: Event,
        ...args: Parameters<VideoViewEvents[Event]>
      ) => {
        type Handler = (
          ...handlerArgs: Parameters<VideoViewEvents[Event]>
        ) => void;
        if (!mounted.current) return;
        // A copy: a listener may add or remove listeners.
        const handlers = [
          latestEventProps.current[event] as Handler | undefined,
          ...Array.from(
            listeners.current[event] ?? [],
            ({ listener }) => listener as Handler
          ),
        ];
        // One that throws does not stop the others; the first error goes to native, as before.
        const errors: unknown[] = [];
        handlers.forEach((handler) => {
          try {
            handler?.(...args);
          } catch (error) {
            errors.push(error);
          }
        });
        if (errors.length > 0) throw errors[0];
      };

      return {
        onPictureInPictureChange: callback((isInPictureInPicture: boolean) =>
          emit('onPictureInPictureChange', isInPictureInPicture)
        ),
        onFullscreenChange: callback((fullscreen: boolean) =>
          emit('onFullscreenChange', fullscreen)
        ),
        willEnterFullscreen: callback(() => emit('willEnterFullscreen')),
        willExitFullscreen: callback(() => emit('willExitFullscreen')),
        willEnterPictureInPicture: callback(() =>
          emit('willEnterPictureInPicture')
        ),
        willExitPictureInPicture: callback(() =>
          emit('willExitPictureInPicture')
        ),
        hybridRef: callback((view: ReactNativeVideoView) => {
          nativeView.current = view;
        }),
      };
    }, []);

    React.useImperativeHandle(
      ref,
      () => ({
        enterFullscreen: () => {
          callNativeView(nativeView.current, (view) => view.enterFullscreen());
        },
        exitFullscreen: () => {
          callNativeView(nativeView.current, (view) => view.exitFullscreen());
        },
        enterPictureInPicture: () => {
          callNativeView(nativeView.current, (view) =>
            view.enterPictureInPicture()
          );
        },
        exitPictureInPicture: () => {
          callNativeView(nativeView.current, (view) =>
            view.exitPictureInPicture()
          );
        },
        canEnterPictureInPicture: () => {
          return callNativeView(nativeView.current, (view) =>
            view.canEnterPictureInPicture()
          );
        },
        addEventListener: <Event extends ViewEventName>(
          event: Event,
          listener: VideoViewEvents[Event]
        ): ListenerSubscription => {
          if (!VIEW_EVENTS.includes(event)) {
            throw new Error(`[React Native Video] Unsupported event: ${event}`);
          }

          const eventListeners = (listeners.current[event] ??= new Set());
          const entry = { listener };
          eventListeners.add(entry);

          return {
            remove: () => {
              eventListeners.delete(entry);
            },
          };
        },
      }),
      []
    );

    // A new `controlsStyles` object with the same content is not a change for native.
    const controlsStylesKey = JSON.stringify(controlsStyles ?? null);
    const nativeControlsStyles = React.useMemo(
      () => resolveControlsStyles(controlsStyles),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the content
      [controlsStylesKey]
    );

    // Same for `subtitleStyle`: native re-applies the text style rules on every change.
    const subtitleStyleKey = JSON.stringify(subtitleStyle ?? null);
    const nativeSubtitleStyle = React.useMemo(
      () => subtitleStyle ?? {},
      // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the content
      [subtitleStyleKey]
    );

    const nativePlayer = (player as VideoPlayer).__getNativePlayer();

    const overlayProps = {
      poster,
      posterResizeMode,
      renderLoader,
      shutterColor,
      hideShutterView,
    };

    return (
      <VideoViewOverlayHost
        style={viewProps.style}
        onLayout={viewProps.onLayout}
        hasOverlay={hasVideoViewOverlay(overlayProps)}
        renderVideo={(layoutProps) => (
          <NativeVideoView
            {...viewProps}
            {...layoutProps}
            player={nativePlayer}
            // `??` and not default parameters: those don't cover null, which an untyped app may
            // pass and Nitro refuses with an error during the render.
            controls={controls ?? false}
            pictureInPicture={pictureInPicture ?? false}
            autoEnterPictureInPicture={autoEnterPictureInPicture ?? false}
            resizeMode={resizeMode ?? 'none'}
            keepScreenAwake={keepScreenAwake ?? true}
            surfaceType={surfaceType ?? 'surface'}
            controlsStyles={nativeControlsStyles}
            fullscreenOrientation={fullscreenOrientation ?? 'all'}
            fullscreenAutorotate={fullscreenAutorotate ?? true}
            subtitleStyle={nativeSubtitleStyle}
            {...nativeCallbacks}
          />
        )}
        renderOverlay={(addedToMountedView) => (
          <VideoViewOverlay
            player={player}
            // A view that was already on screen reports nothing more for a source that
            // has shown its first frame, on any platform.
            isReadyToDisplay={
              addedToMountedView ? hasShownFirstFrame : isReadyToDisplay
            }
            {...overlayProps}
          />
        )}
      />
    );
  }
);

VideoView.displayName = 'VideoView';

export default React.memo(VideoView);
