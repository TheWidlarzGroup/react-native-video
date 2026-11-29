import React from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import type { VideoPlayer, VideoThumbnail } from 'react-native-video';
import { styles } from '../styles';
import { ActionButton } from './Controls';

// Spread over the first minute; a time past the end gives the last frame.
const TIMES = [0, 5, 10, 20, 30, 60];
const MAX_WIDTH = 160;

/**
 * player.generateThumbnail() (a cover) and player.generateThumbnails() (a strip, filled as
 * each thumbnail is ready) on the current source. Works for video files; HLS and DASH
 * are not supported on iOS and Android (the promise rejects with player/thumbnail-failed).
 */
export const ThumbnailStrip = ({ player }: { player: VideoPlayer }) => {
  const [thumbnails, setThumbnails] = React.useState<VideoThumbnail[]>([]);
  const [status, setStatus] = React.useState<string>();

  const generate = React.useCallback(async () => {
    setStatus('Generating...');
    setThumbnails([]);
    const start = Date.now();
    try {
      const result = await player.generateThumbnails({
        times: TIMES,
        maxWidth: MAX_WIDTH,
        onThumbnailReady: (thumbnail, index) =>
          setThumbnails((previous) => {
            const next = [...previous];
            next[index] = thumbnail;
            return next;
          }),
      });
      setThumbnails(result);
      setStatus(`${result.length} thumbnails in ${Date.now() - start} ms`);
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      setThumbnails([]);
      setStatus(`${code ?? 'error'}: ${message ?? String(error)}`);
    }
  }, [player]);

  const generateCover = React.useCallback(async () => {
    try {
      const cover = await player.generateThumbnail({ maxWidth: MAX_WIDTH });
      setThumbnails([cover]);
      setStatus(`cover: first frame, ${cover.width}x${cover.height}`);
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      setStatus(`${code ?? 'error'}: ${message ?? String(error)}`);
    }
  }, [player]);

  return (
    <View>
      <View style={styles.buttonGroup}>
        <ActionButton label="Generate Cover" onPress={generateCover} />
        <ActionButton label="Generate Thumbnails" onPress={generate} />
      </View>
      {status && <Text style={styles.eventLogText}>{status}</Text>}
      <ScrollView horizontal>
        {thumbnails.map((t) => (
          <View key={t.uri} style={{ marginRight: 8 }}>
            <Image
              source={{ uri: t.uri }}
              style={{ width: t.width, height: t.height }}
            />
            <Text style={styles.eventLogText}>
              {t.requestedTime}s → {t.actualTime.toFixed(2)}s
            </Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
};
