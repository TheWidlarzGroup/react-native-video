import { findImageStream, parseImagePlaylist } from './imagePlaylist';
import { parseStoryboard, type ThumbnailTile } from './storyboard';

export interface ThumbnailTrackSource {
  /** A WebVTT storyboard, an HLS multivariant playlist or an HLS image playlist. */
  uri: string;
  /**
   * Headers of the request. A playlist on another host than `uri` is requested without
   * them.
   */
  headers?: Record<string, string>;
  /** Stops the requests. The promise then rejects with the error of `fetch`. */
  signal?: AbortSignal;
}

const hostOf = (uri: string) =>
  /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i.exec(uri)?.[0].toLowerCase();

const load = async (
  uri: string,
  headers?: Record<string, string>,
  signal?: AbortSignal
) => {
  const response = await fetch(uri, { headers, signal });
  if (!response.ok) {
    throw new Error(`The thumbnail track failed to load: ${response.status}.`);
  }
  // Relative URLs count from where the file came from, after redirects.
  return { text: await response.text(), uri: response.url || uri };
};

/**
 * Loads the preview images that come with a video, without decoding the video.
 *
 * @returns the tiles in order of time, or `null` when the playlist has no images (or is a
 * live one).
 * @throws when a file does not load or is neither WebVTT nor HLS.
 */
export const loadThumbnailTrackAsync = async ({
  uri,
  headers,
  signal,
}: ThumbnailTrackSource): Promise<ThumbnailTile[] | null> => {
  const file = await load(uri, headers, signal);
  if (!/^\uFEFF?#EXTM3U/.test(file.text)) {
    return parseStoryboard(file.text, file.uri);
  }

  let tiles: ThumbnailTile[] = [];
  const stream = findImageStream(file.text, file.uri);
  if (stream) {
    const sameHost = hostOf(stream.uri) === hostOf(uri);
    const playlist = await load(
      stream.uri,
      sameHost ? headers : undefined,
      signal
    );
    tiles = parseImagePlaylist(playlist.text, playlist.uri, stream.resolution);
  } else if (/^#EXT-X-IMAGES-ONLY\s*$/m.test(file.text)) {
    tiles = parseImagePlaylist(file.text, file.uri);
  }
  return tiles.length > 0 ? tiles : null;
};
