import { resolveUrl, type ThumbnailTile } from './storyboard';

// The meaning of EXT-X-TILES (one tile's RESOLUTION, LAYOUT as columns x rows, row by row,
// for the next segment only, 1x1 without it) follows Shaka Player.

// More than any real sprite holds; a broken LAYOUT must not fill the memory.
const MAX_TILES_PER_IMAGE = 10000;

const attributes = (line: string): Record<string, string> => {
  const result: Record<string, string> = {};
  const pattern = /(?:^|,)\s*([A-Z\d-]+)=(?:"([^"]*)"|([^",]*))/g;
  const list = line.slice(line.indexOf(':') + 1);
  for (let m = pattern.exec(list); m; m = pattern.exec(list)) {
    result[m[1] as string] = m[2] ?? m[3] ?? '';
  }
  return result;
};

const pair = (text: string | undefined): [number, number] | undefined => {
  const match = /^(\d+)x(\d+)$/.exec(text ?? '');
  const a = Number(match?.[1]);
  const b = Number(match?.[2]);
  return a > 0 && b > 0 ? [a, b] : undefined;
};

const linesOf = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** An image playlist named by a multivariant playlist. */
export interface ImageStream {
  uri: string;
  /** Size of one tile, as `WIDTHxHEIGHT`. */
  resolution?: string;
}

/** The first image playlist of a multivariant playlist. */
export const findImageStream = (
  text: string,
  baseUri: string
): ImageStream | undefined => {
  for (const line of linesOf(text)) {
    if (!line.startsWith('#EXT-X-IMAGE-STREAM-INF:')) continue;
    const { URI: uri, RESOLUTION: resolution } = attributes(line);
    // Variables (EXT-X-DEFINE) are not substituted.
    if (!uri || uri.includes('{$')) continue;
    return { uri: resolveUrl(uri, baseUri), resolution };
  }
  return undefined;
};

/**
 * Reads an HLS image playlist of a finished video. Segments that are not one plain image
 * file (encrypted, byte ranges, gaps) are left out, and so is a sprite whose tile size is
 * unknown.
 *
 * @returns an empty list for a live playlist: its times do not start at the video's start.
 */
export const parseImagePlaylist = (
  text: string,
  baseUri: string,
  resolution?: string
): ThumbnailTile[] => {
  const lines = linesOf(text);
  const finished =
    lines.includes('#EXT-X-ENDLIST') ||
    lines.includes('#EXT-X-PLAYLIST-TYPE:VOD');
  if (!finished) return [];

  const tiles: ThumbnailTile[] = [];
  let time = 0;
  let encrypted = false;
  let duration = 0;
  let skip = false;
  let layout: Record<string, string> = {};

  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice(8));
    } else if (line.startsWith('#EXT-X-TILES:')) {
      layout = attributes(line);
    } else if (line.startsWith('#EXT-X-KEY:')) {
      encrypted = attributes(line).METHOD !== 'NONE';
    } else if (line === '#EXT-X-GAP' || line.startsWith('#EXT-X-BYTERANGE:')) {
      skip = true;
    } else if (!line.startsWith('#')) {
      const length = duration > 0 ? duration : 0;
      const end = time + length;
      const grid = layout.LAYOUT === undefined ? [1, 1] : pair(layout.LAYOUT);
      const size = pair(layout.RESOLUTION ?? resolution);
      const [columns, rows] = grid ?? [0, 0];
      const count = (columns ?? 0) * (rows ?? 0);

      if (
        !skip &&
        !encrypted &&
        length > 0 &&
        count <= MAX_TILES_PER_IMAGE &&
        !line.includes('{$') &&
        (count === 1 || (count > 1 && size))
      ) {
        const uri = resolveUrl(line, baseUri);
        const given = Number(layout.DURATION);
        const step = given > 0 ? given : length / count;
        for (let i = 0; i < count; i++) {
          const start = time + i * step;
          // A last sheet that is not full ends with its segment.
          if (start >= end - 1e-4) break;
          const tile: ThumbnailTile = {
            start,
            // Nothing follows the last tile, so it stays until the segment ends.
            end: i === count - 1 ? end : Math.min(start + step, end),
            uri,
          };
          if (count > 1 && size) {
            const [width, height] = size;
            tile.region = {
              x: (i % (columns as number)) * width,
              y: Math.floor(i / (columns as number)) * height,
              width,
              height,
            };
          }
          tiles.push(tile);
        }
      }
      time = end;
      duration = 0;
      skip = false;
      layout = {};
    }
  }
  return tiles;
};
