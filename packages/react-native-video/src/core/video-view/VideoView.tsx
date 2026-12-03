import * as React from 'react';
import { Platform } from 'react-native';
import { NitroModules } from 'react-native-nitro-modules';
import type { VideoListenerSubscription } from '../../spec/nitro/VideoPlayerEventEmitter.nitro';
import type {
  VideoViewViewManager,
  VideoViewViewManagerFactory,
} from '../../spec/nitro/VideoViewViewManager.nitro';
import { resolveControlsStyles } from '../types/ControlsStyles';
import { resolveSubtitleStyle } from './subtitleStyle';
import { type VideoViewEvents } from '../types/Events';
import {
  tryParseNativeVideoError,
  VideoComponentError,
  VideoError,
} from '../types/VideoError';
import type { VideoPlayer } from '../VideoPlayer';
import { NativeVideoView } from './NativeVideoView';
import { hasShownFirstFrame, trackFirstFrame } from './firstFrame';
import {
  hasVideoViewOverlay,
  VideoViewOverlay,
  VideoViewOverlayHost,
} from './VideoViewOverlay';
import type { VideoViewProps, VideoViewRef } from './VideoViewProps';

let nitroIdCounter = 1;
const VideoViewViewManagerFactory =
  NitroModules.createHybridObject<VideoViewViewManagerFactory>(
    'VideoViewViewManagerFactory'
  );

const wrapNativeViewManagerFunction = <T,>(
  manager: VideoViewViewManager | null,
  func: (manager: VideoViewViewManager) => T
) => {
  try {
    if (manager === null) {
      // A VideoComponentError, like every other view/* error the ref methods throw.
      throw new VideoComponentError('view/not-found', 'View manager not found');
    }

    return func(manager);
  } catch (error) {
    throw tryParseNativeVideoError(error);
  }
};

const updateProps = (manager: VideoViewViewManager, props: VideoViewProps) => {
  manager.player = (props.player as VideoPlayer).__getNativePlayer();
  manager.controls = props.controls ?? false;
  manager.pictureInPicture = props.pictureInPicture ?? false;
  manager.autoEnterPictureInPicture = props.autoEnterPictureInPicture ?? false;
  manager.resizeMode = props.resizeMode ?? 'none';
  manager.keepScreenAwake = props.keepScreenAwake ?? true;
  manager.surfaceType = props.surfaceType ?? 'surface';
  manager.controlsStyles = resolveControlsStyles(props.controlsStyles);
  manager.fullscreenOrientation = props.fullscreenOrientation ?? 'all';
  manager.fullscreenAutorotate = props.fullscreenAutorotate ?? true;
  manager.requiresLinearPlayback = props.requiresLinearPlayback ?? false;
  manager.subtitleStyle = resolveSubtitleStyle(props.subtitleStyle);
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
      controls = false,
      pictureInPicture = false,
      autoEnterPictureInPicture = false,
      resizeMode = 'none',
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
      ...props
    },
    ref
  ) => {
    // Before the native view exists, so the player's first frame is never missed.
    trackFirstFrame(player);

    const nitroId = React.useMemo(() => nitroIdCounter++, []);
    const nitroViewManager = React.useRef<VideoViewViewManager | null>(null);
    const [managerGeneration, setManagerGeneration] = React.useState(0);

    const setupViewManager = React.useCallback(
      (id: number) => {
        try {
          nitroViewManager.current =
            VideoViewViewManagerFactory.createViewManager(id);

          // Should never happen
          if (!nitroViewManager.current) {
            throw new VideoError(
              'view/not-found',
              'Failed to create View Manager'
            );
          }

          setManagerGeneration((generation) => generation + 1);
        } catch (error) {
          const parsedError = tryParseNativeVideoError(error);

          if (
            parsedError instanceof VideoComponentError &&
            parsedError.code === 'view/not-found'
          ) {
            // The view was not found, did view get unmounted?
            if (id === nitroId) {
              // The id from native is same as the one we have,
              // so the view was unmounted before native manager was able to find it

              // On slow devices, when we quickly mount and unmount the view,
              // the native manager may not have been able to find the view before the view was unmounted
              // This should really never happen, but it's better to be safe than sorry

              // We don't throw an error here, because it's not an actual error.
              console.warn(
                '[ReactNativeVideo] VideoView was unmounted before native manager was able to find it. It can happen when the view is quickly mounted and unmounted.'
              );

              return;
            }
          }

          throw parsedError;
        }
      },
      [nitroId]
    );

    const onNitroIdChange = React.useCallback(
      (event: { nativeEvent: { nitroId: number } }) => {
        setupViewManager(event.nativeEvent.nitroId);
      },
      [setupViewManager]
    );

    React.useImperativeHandle(
      ref,
      () => ({
        enterFullscreen: () => {
          wrapNativeViewManagerFunction(nitroViewManager.current, (manager) => {
            manager.enterFullscreen();
          });
        },
        exitFullscreen: () => {
          wrapNativeViewManagerFunction(nitroViewManager.current, (manager) => {
            manager.exitFullscreen();
          });
        },
        enterPictureInPicture: () => {
          wrapNativeViewManagerFunction(nitroViewManager.current, (manager) => {
            manager.enterPictureInPicture();
          });
        },
        exitPictureInPicture: () => {
          wrapNativeViewManagerFunction(nitroViewManager.current, (manager) => {
            manager.exitPictureInPicture();
          });
        },
        canEnterPictureInPicture: () => {
          return wrapNativeViewManagerFunction(
            nitroViewManager.current,
            (manager) => {
              return manager.canEnterPictureInPicture();
            }
          );
        },
        addEventListener: <Event extends keyof VideoViewEvents>(
          event: Event,
          callback: VideoViewEvents[Event]
        ): VideoListenerSubscription => {
          return wrapNativeViewManagerFunction(
            nitroViewManager.current,
            (manager) => {
              switch (event) {
                case 'onPictureInPictureChange':
                  return manager.addOnPictureInPictureChangeListener(
                    callback as VideoViewEvents['onPictureInPictureChange']
                  );
                case 'onFullscreenChange':
                  return manager.addOnFullscreenChangeListener(
                    callback as VideoViewEvents['onFullscreenChange']
                  );
                case 'willEnterFullscreen':
                  return manager.addWillEnterFullscreenListener(
                    callback as VideoViewEvents['willEnterFullscreen']
                  );
                case 'willExitFullscreen':
                  return manager.addWillExitFullscreenListener(
                    callback as VideoViewEvents['willExitFullscreen']
                  );
                case 'willEnterPictureInPicture':
                  return manager.addWillEnterPictureInPictureListener(
                    callback as VideoViewEvents['willEnterPictureInPicture']
                  );
                case 'willExitPictureInPicture':
                  return manager.addWillExitPictureInPictureListener(
                    callback as VideoViewEvents['willExitPictureInPicture']
                  );
                default:
                  throw new Error(
                    `[React Native Video] Unsupported event: ${event}`
                  );
              }
            }
          );
        },
      }),
      []
    );

    // Cleanup all listeners on unmount
    React.useEffect(() => {
      return () => {
        if (nitroViewManager.current) {
          nitroViewManager.current.clearAllListeners();
          setManagerGeneration(0);
        }
      };
    }, []);

    // Register prop-based event callbacks as listeners. The native listeners stay while a callback
    // only changes: an event that native sends between taking one off and putting the next one
    // on would be lost.
    const viewEvents: Partial<VideoViewEvents> = {
      onPictureInPictureChange,
      onFullscreenChange,
      willEnterFullscreen,
      willExitFullscreen,
      willEnterPictureInPicture,
      willExitPictureInPicture,
    };
    const latestViewEvents = React.useRef(viewEvents);
    React.useLayoutEffect(() => {
      latestViewEvents.current = viewEvents;
    });

    const hasPictureInPictureChange = onPictureInPictureChange != null;
    const hasFullscreenChange = onFullscreenChange != null;
    const hasWillEnterFullscreen = willEnterFullscreen != null;
    const hasWillExitFullscreen = willExitFullscreen != null;
    const hasWillEnterPictureInPicture = willEnterPictureInPicture != null;
    const hasWillExitPictureInPicture = willExitPictureInPicture != null;

    React.useEffect(() => {
      if (!nitroViewManager.current) {
        return;
      }

      const manager = nitroViewManager.current;
      const latest = latestViewEvents;
      const subscriptions: VideoListenerSubscription[] = [];

      if (hasPictureInPictureChange) {
        subscriptions.push(
          manager.addOnPictureInPictureChangeListener((value) =>
            latest.current.onPictureInPictureChange?.(value)
          )
        );
      }
      if (hasFullscreenChange) {
        subscriptions.push(
          manager.addOnFullscreenChangeListener((value) =>
            latest.current.onFullscreenChange?.(value)
          )
        );
      }
      if (hasWillEnterFullscreen) {
        subscriptions.push(
          manager.addWillEnterFullscreenListener(() =>
            latest.current.willEnterFullscreen?.()
          )
        );
      }
      if (hasWillExitFullscreen) {
        subscriptions.push(
          manager.addWillExitFullscreenListener(() =>
            latest.current.willExitFullscreen?.()
          )
        );
      }
      if (hasWillEnterPictureInPicture) {
        subscriptions.push(
          manager.addWillEnterPictureInPictureListener(() =>
            latest.current.willEnterPictureInPicture?.()
          )
        );
      }
      if (hasWillExitPictureInPicture) {
        subscriptions.push(
          manager.addWillExitPictureInPictureListener(() =>
            latest.current.willExitPictureInPicture?.()
          )
        );
      }

      return () => {
        subscriptions.forEach((sub) => sub.remove());
      };
    }, [
      hasPictureInPictureChange,
      hasFullscreenChange,
      hasWillEnterFullscreen,
      hasWillExitFullscreen,
      hasWillEnterPictureInPicture,
      hasWillExitPictureInPicture,
      managerGeneration,
    ]);

    // Update non-event props
    React.useEffect(() => {
      if (!nitroViewManager.current) {
        return;
      }

      // Updates props to native view
      updateProps(nitroViewManager.current, {
        ...props,
        player: player,
        controls: controls,
        pictureInPicture: pictureInPicture,
        autoEnterPictureInPicture: autoEnterPictureInPicture,
        resizeMode: resizeMode,
      });
    }, [
      player,
      controls,
      pictureInPicture,
      autoEnterPictureInPicture,
      resizeMode,
      props,
      managerGeneration,
    ]);

    const overlayProps = {
      poster,
      posterResizeMode,
      renderLoader,
      shutterColor,
      hideShutterView,
    };

    return (
      <VideoViewOverlayHost
        style={props.style}
        onLayout={props.onLayout}
        hasOverlay={hasVideoViewOverlay(overlayProps)}
        renderVideo={(layoutProps) => (
          <NativeVideoView
            nitroId={nitroId}
            onNitroIdChange={onNitroIdChange}
            {...props}
            {...layoutProps}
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
