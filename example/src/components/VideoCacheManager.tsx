import React from 'react';
import { Text, View } from 'react-native';
import {
  clearVideoCacheAsync,
  getVideoCacheSizeAsync,
  type VideoPlayer,
} from 'react-native-video';
import { styles } from '../styles';
import { ActionButton } from './Controls';

// A progressive file without external subtitles: only such sources use the cache.
const CACHED_MP4 =
  'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_30MB.mp4';

const formatBytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const VideoCacheManager = ({ player }: { player: VideoPlayer }) => {
  const [size, setSize] = React.useState<string>('-');

  const showSize = React.useCallback(() => {
    getVideoCacheSizeAsync()
      .then((bytes) => setSize(formatBytes(bytes)))
      .catch(console.error);
  }, []);

  return (
    <View>
      <View style={styles.buttonGroup}>
        <ActionButton
          label="Play Cached MP4"
          onPress={() => {
            player
              .replaceSourceAsync({ uri: CACHED_MP4, shouldCache: true })
              .then(() => player.play())
              .catch(console.error);
          }}
        />
        <ActionButton label="Show Cache Size" onPress={showSize} />
        <ActionButton
          label="Clear Cache"
          onPress={() => {
            // The file the player is playing stays until it is released.
            clearVideoCacheAsync().then(showSize).catch(console.error);
          }}
        />
      </View>
      <View style={styles.selectedTrackInfo}>
        <Text style={styles.selectedTrackLabel}>Cache size:</Text>
        <Text style={styles.selectedTrackText}>{size}</Text>
      </View>
    </View>
  );
};

export default VideoCacheManager;
