import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
} from 'react';
import { View } from 'react-native';
import type { VideoPlayer } from '../VideoPlayer.web';
import type { VideoViewEvents } from '../types/Events';
import type { ListenerSubscription } from '../types/EventEmitter';
import { hasVideoViewOverlay, VideoViewOverlay } from './VideoViewOverlay';
import type { VideoViewProps, VideoViewRef } from './VideoViewProps';
import {
  createPlayer,
  videoFeatures,
  usePlayerContext,
  useMediaAttach,
} from '@videojs/react';
import { VideoSkin } from '@videojs/react/video';
import '@videojs/react/video/skin.css';
import { mountVideo } from '../web/mountVideo';
import { parkVideo } from '../web/parkVideo';
import {
  canEnterPictureInPicture,
  enterFullscreen,
  enterPictureInPicture,
  exitFullscreen,
  exitPictureInPicture,
} from '../web/viewCommands';
import type { VideoStore } from '../web/VideoStore';
import { useViewEvents, addViewEventListener } from './useViewEvents.web';

const Player = createPlayer({ features: videoFeatures });

const OBJECT_FIT_MAP: Record<string, CSSProperties['objectFit']> = {
  contain: 'contain',
  cover: 'cover',
  stretch: 'fill',
  none: 'contain',
};

function PlayerBridge({ player }: { player: VideoPlayer }) {
  const { store: rawStore, container } = usePlayerContext();
  const store = rawStore as unknown as VideoStore;
  const setMedia = useMediaAttach();

  useEffect(() => {
    if (!container) return;

    const video = player.__getMedia();
    setMedia?.(video);
    const detach = store.attach({ media: video, container });
    player.__setStore(store);

    return () => {
      player.__removeStore(store);
      try {
        detach?.();
      } catch {
        /* store may already be destroyed by Provider */
      }
      setMedia?.(null);
    };
  }, [store, player, setMedia, container]);

  return null;
}

function VideoElement({
  player,
  objectFit,
}: {
  player: VideoPlayer;
  objectFit: string;
}) {
  const mountedIn = useRef<HTMLDivElement | null>(null);
  const mountRef = useCallback(
    (container: HTMLDivElement | null) => {
      const video = player.__getMedia();
      if (!container) {
        // The view unmounts (or its player or resizeMode changes): a playing video stays in the
        // document, so the browser does not pause it, as iOS and Android play on without a view.
        parkVideo(video, mountedIn.current);
        mountedIn.current = null;
        return;
      }
      Object.assign(video.style, { width: '100%', height: '100%', objectFit });
      mountVideo(container, video);
      mountedIn.current = container;
    },
    [player, objectFit]
  );

  return <div ref={mountRef} style={{ width: '100%', height: '100%' }} />;
}

// HTMLMediaElement.HAVE_CURRENT_DATA: the current frame is available.
const isReadyToDisplay = (player: VideoViewProps['player']) =>
  (player as unknown as VideoPlayer).__getMedia().readyState >= 2;

const VideoView = forwardRef<VideoViewRef, VideoViewProps>(
  (
    {
      player: nPlayer,
      controls = false,
      resizeMode = 'none',
      onFullscreenChange,
      onPictureInPictureChange,
      willEnterFullscreen,
      willExitFullscreen,
      willEnterPictureInPicture,
      willExitPictureInPicture,
      pictureInPicture: _pip = false,
      autoEnterPictureInPicture: _autoPip = false,
      keepScreenAwake: _keepAwake = true,
      poster,
      posterResizeMode,
      renderLoader,
      shutterColor,
      hideShutterView,
      controlsStyles: _controlsStyles,
      fullscreenOrientation: _fullscreenOrientation,
      fullscreenAutorotate: _fullscreenAutorotate,
      ...props
    },
    ref
  ) => {
    const player = nPlayer as unknown as VideoPlayer;
    const containerRef = useRef<HTMLDivElement>(null);
    const objectFit = OBJECT_FIT_MAP[resizeMode] ?? 'contain';

    useViewEvents(player, containerRef, {
      onFullscreenChange,
      onPictureInPictureChange,
      willEnterFullscreen,
      willExitFullscreen,
      willEnterPictureInPicture,
      willExitPictureInPicture,
    });

    useImperativeHandle(
      ref,
      () => ({
        enterFullscreen: () => {
          enterFullscreen(containerRef.current, player.__getMedia());
        },
        exitFullscreen: () => {
          exitFullscreen(containerRef.current, undefined, player.__getMedia());
        },
        enterPictureInPicture: () => {
          enterPictureInPicture(player.__getMedia());
        },
        exitPictureInPicture: () => {
          exitPictureInPicture(player.__getMedia());
        },
        canEnterPictureInPicture: () =>
          canEnterPictureInPicture(player.__getMedia()),
        addEventListener: <Event extends keyof VideoViewEvents>(
          event: Event,
          callback: VideoViewEvents[Event]
        ): ListenerSubscription =>
          addViewEventListener(player, event, callback),
      }),
      [player]
    );

    const videoContent = <VideoElement player={player} objectFit={objectFit} />;
    const overlayProps = {
      poster,
      posterResizeMode,
      renderLoader,
      shutterColor,
      hideShutterView,
    };

    return (
      <View {...props}>
        <Player.Provider>
          <PlayerBridge player={player} />
          <Player.Container
            ref={containerRef}
            style={
              {
                'position': 'absolute',
                'inset': '0',
                'width': '100%',
                'height': '100%',
                '--media-border-radius': '0',
              } as CSSProperties
            }
          >
            {controls ? <VideoSkin>{videoContent}</VideoSkin> : videoContent}
          </Player.Container>
        </Player.Provider>
        {hasVideoViewOverlay(overlayProps) && (
          <VideoViewOverlay
            player={nPlayer}
            isReadyToDisplay={isReadyToDisplay}
            {...overlayProps}
          />
        )}
      </View>
    );
  }
);

VideoView.displayName = 'VideoView';

export default memo(VideoView);
