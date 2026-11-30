/** One preview image and the part of the video it stands for. */
export interface ThumbnailTile {
  /** Start of the range this image covers, in seconds. */
  start: number;
  /** End of the range this image covers, in seconds. */
  end: number;
  /** Absolute URL of the image, without the `#xywh` fragment. */
  uri: string;
  /** The part of the image to show, in pixels. Missing: the whole image. */
  region?: { x: number; y: number; width: number; height: number };
}

// The WHATWG URL in React Native does not resolve relative references on every
// supported version, so this follows RFC 3986 (section 5.2) by hand.
export const resolveUrl = (reference: string, base: string): string => {
  if (/^[a-z][a-z\d+.-]*:/i.test(reference)) return reference;

  const match = /^([a-z][a-z\d+.-]*:)(\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?/i.exec(
    base
  );
  if (!match) return reference;
  const scheme = match[1] ?? '';
  const authority = match[2] ?? '';
  const basePath = match[3] ?? '';

  if (reference.startsWith('//')) return scheme + reference;
  if (reference === '' || reference.startsWith('#')) {
    return scheme + authority + basePath + (match[4] ?? '') + reference;
  }
  if (reference.startsWith('?')) {
    return scheme + authority + basePath + reference;
  }

  const split = reference.search(/[?#]/);
  const path = split < 0 ? reference : reference.slice(0, split);
  const suffix = split < 0 ? '' : reference.slice(split);
  const merged = path.startsWith('/')
    ? path
    : basePath === '' && authority !== ''
      ? `/${path}`
      : basePath.slice(0, basePath.lastIndexOf('/') + 1) + path;

  const segments: string[] = [];
  const parts = merged.split('/');
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === '.' || part === '..') {
      // Never climb over the leading slash.
      if (part === '..' && segments.length > 1) segments.pop();
      if (last) segments.push('');
    } else {
      segments.push(part);
    }
  });
  return scheme + authority + segments.join('/') + suffix;
};

const TIMING =
  /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})[ \t]+-->[ \t]+(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})(?:[ \t]|$)/;

const seconds = (parts: (string | undefined)[]): number =>
  Number(parts[0] ?? 0) * 3600 +
  Number(parts[1]) * 60 +
  Number(parts[2]) +
  Number(parts[3]) / 1000;

const XYWH = /(?:^|&)xywh=(?:pixel:)?(\d+),(\d+),(\d+),(\d+)(?:&|$)/;

/**
 * Reads a WebVTT storyboard: cues whose text is an image URL, usually with the
 * part of a sprite to show (`sprite.jpg#xywh=0,0,160,90`).
 *
 * Cues that are not one image URL, have no length, or select their region in a
 * way this does not read (percentages) are left out.
 *
 * @param baseUri URL the file was loaded from, after redirects.
 * @throws when the text is not a WebVTT file.
 */
export const parseStoryboard = (
  text: string,
  baseUri: string
): ThumbnailTile[] => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  if (!/^WEBVTT(?:[ \t]|$)/.test(lines[0] ?? '')) {
    throw new Error('The thumbnail track is not a WebVTT file.');
  }

  const tiles: ThumbnailTile[] = [];
  for (let i = 1; i < lines.length; i++) {
    // NOTE, STYLE and REGION blocks run to the next blank line.
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[i] ?? '')) {
      while (i + 1 < lines.length && lines[i + 1] !== '') i++;
      continue;
    }
    const timing = TIMING.exec((lines[i] ?? '').trim());
    if (!timing) continue;

    const payload: string[] = [];
    while (i + 1 < lines.length && lines[i + 1] !== '') {
      // A new cue may follow without the blank line.
      if (TIMING.test((lines[i + 1] ?? '').trim())) break;
      payload.push((lines[++i] ?? '').trim());
    }
    const start = seconds(timing.slice(1, 5));
    const end = seconds(timing.slice(5, 9));
    const target = payload[0];
    if (payload.length !== 1 || !target || /\s/.test(target) || end <= start) {
      continue;
    }

    const url = resolveUrl(target, baseUri);
    const hash = url.indexOf('#');
    const fragment = hash < 0 ? '' : url.slice(hash + 1);
    const tile: ThumbnailTile = {
      start,
      end,
      uri: hash < 0 ? url : url.slice(0, hash),
    };
    if (/(?:^|&)xywh=/.test(fragment)) {
      const region = XYWH.exec(fragment);
      if (!region) continue;
      const width = Number(region[3]);
      const height = Number(region[4]);
      if (width === 0 || height === 0) continue;
      tile.region = {
        x: Number(region[1]),
        y: Number(region[2]),
        width,
        height,
      };
    }
    tiles.push(tile);
  }
  return tiles.sort((a, b) => a.start - b.start);
};

/**
 * The image for a moment of the video: the last tile that starts at or before
 * `time`, or `undefined` when none covers it.
 */
export const findThumbnailTile = (
  tiles: readonly ThumbnailTile[],
  time: number
): ThumbnailTile | undefined => {
  let low = 0;
  let high = tiles.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((tiles[middle] as ThumbnailTile).start <= time) low = middle + 1;
    else high = middle;
  }
  const tile = tiles[low - 1];
  return tile && time < tile.end ? tile : undefined;
};
