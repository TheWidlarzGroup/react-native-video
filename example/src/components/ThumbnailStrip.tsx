import React from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import type { VideoPlayer, VideoThumbnail } from 'react-native-video';
import { styles } from '../styles';
import { ActionButton } from './Controls';

// Spread over the first minute; a time past the end gives the last frame.
const TIMES = [0, 5, 10, 20, 30, 60];
// Without a limit thumbnails have the video's full size: slower, and more memory.
const MAX_WIDTH = 160;

type Shown = { thumbnail: VideoThumbnail; uri: string };

// The data: URI is made once per thumbnail, not on every render.
const show = (thumbnail: VideoThumbnail): Shown => ({
  thumbnail,
  uri: thumbnail.toDataUri(),
});

/**
 * player.generateThumbnail() (a cover) and player.generateThumbnails() (a strip, filled as
 * each thumbnail is ready) on the current source. The thumbnails are JPEGs in memory, shown
 * with toDataUri(); the previous ones are disposed when new ones replace them. Works for
 * video files; HLS and DASH are not supported on iOS and Android (the promise rejects with
 * player/thumbnail-failed).
 */
export const ThumbnailStrip = ({ player }: { player: VideoPlayer }) => {
  const [shown, setShown] = React.useState<Shown[]>([]);
  const [status, setStatus] = React.useState<string>();

  // Frees the memory of the thumbnails on screen before others replace them.
  const replace = React.useCallback((next: Shown[]) => {
    setShown((previous) => {
      previous.forEach(({ thumbnail }) => {
        if (!next.some((s) => s.thumbnail === thumbnail)) thumbnail.dispose();
      });
      return next;
    });
  }, []);

  React.useEffect(() => () => replace([]), [replace]);

  const generate = React.useCallback(async () => {
    setStatus('Generating...');
    replace([]);
    const start = Date.now();
    try {
      const result = await player.generateThumbnails({
        times: TIMES,
        maxWidth: MAX_WIDTH,
        onThumbnailReady: (thumbnail, index) =>
          setShown((previous) => {
            const next = [...previous];
            next[index] = show(thumbnail);
            return next;
          }),
      });
      setShown(result.map(show));
      setStatus(`${result.length} thumbnails in ${Date.now() - start} ms`);
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      replace([]);
      setStatus(`${code ?? 'error'}: ${message ?? String(error)}`);
    }
  }, [player, replace]);

  const generateCover = React.useCallback(async () => {
    try {
      const cover = await player.generateThumbnail({ maxWidth: MAX_WIDTH });
      replace([show(cover)]);
      setStatus(
        `cover: first frame, ${cover.width}x${cover.height}, ${cover.getFileData().byteLength} bytes`
      );
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      setStatus(`${code ?? 'error'}: ${message ?? String(error)}`);
    }
  }, [player, replace]);

  return (
    <View>
      <View style={styles.buttonGroup}>
        <ActionButton label="Generate Cover" onPress={generateCover} />
        <ActionButton label="Generate Thumbnails" onPress={generate} />
      </View>
      {status && <Text style={styles.eventLogText}>{status}</Text>}
      <ScrollView horizontal>
        {/* Entries are missing while their thumbnails are still on their way. */}
        {shown.map((entry, index) =>
          entry ? (
            <View key={index} style={{ marginRight: 8 }}>
              <Image
                source={{ uri: entry.uri }}
                style={{
                  width: entry.thumbnail.width,
                  height: entry.thumbnail.height,
                }}
              />
              <Text style={styles.eventLogText}>
                {entry.thumbnail.requestedTime}s →{' '}
                {entry.thumbnail.actualTime.toFixed(2)}s
              </Text>
            </View>
          ) : null
        )}
      </ScrollView>
    </View>
  );
};
