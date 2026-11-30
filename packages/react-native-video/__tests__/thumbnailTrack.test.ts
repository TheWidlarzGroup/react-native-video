import { afterEach, describe, expect, test } from 'bun:test';
import {
  findImageStream,
  parseImagePlaylist,
} from '../src/core/thumbnails/imagePlaylist';
import { loadThumbnailTrackAsync } from '../src/core/thumbnails/loadThumbnailTrack';

const BASE = 'https://cdn.x/v/img.m3u8?t=1';
const END = '#EXT-X-ENDLIST\n';
const parse = (body: string, resolution?: string) =>
  parseImagePlaylist(
    `#EXTM3U\n#EXT-X-IMAGES-ONLY\n${body}${END}`,
    BASE,
    resolution
  );

describe('findImageStream', () => {
  test('takes the first usable one, commas in quotes included', () => {
    const text =
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n' +
      '#EXT-X-IMAGE-STREAM-INF:URI="{$a}/i.m3u8"\n' +
      '#EXT-X-IMAGE-STREAM-INF:CODECS="jpeg,x",RESOLUTION=312x176,BANDWIDTH=1,URI="a/i.m3u8?x=1,2"\n' +
      '#EXT-X-IMAGE-STREAM-INF:URI="b.m3u8"\n';
    expect(findImageStream(text, 'https://cdn.x/v/m.m3u8')).toEqual({
      uri: 'https://cdn.x/v/a/i.m3u8?x=1,2',
      resolution: '312x176',
    });
  });

  test('nothing when there is none', () => {
    expect(findImageStream('#EXTM3U\n', BASE)).toBeUndefined();
  });
});

describe('parseImagePlaylist', () => {
  test('one image per segment', () => {
    expect(
      parse('#EXTINF:6.0,\na.jpg\n#EXTINF:4,\n/b.jpg\n', '312x176')
    ).toEqual([
      { start: 0, end: 6, uri: 'https://cdn.x/v/a.jpg' },
      { start: 6, end: 10, uri: 'https://cdn.x/b.jpg' },
    ]);
  });

  test('a sprite is read row by row, columns first in LAYOUT', () => {
    const tiles = parse(
      '#EXT-X-TILES:RESOLUTION=160x90,LAYOUT=3x2,DURATION=2\n#EXTINF:12,\ns.jpg\n'
    );
    expect(tiles.map((t) => [t.start, t.end])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
      [6, 8],
      [8, 10],
      [10, 12],
    ]);
    expect(tiles.map((t) => [t.region?.x, t.region?.y])).toEqual([
      [0, 0],
      [160, 0],
      [320, 0],
      [0, 90],
      [160, 90],
      [320, 90],
    ]);
    expect(tiles[5]?.region).toEqual({ x: 320, y: 90, width: 160, height: 90 });
  });

  test('the tile size may come from the multivariant playlist, its own one wins', () => {
    const sprite = (size: string) =>
      parse(`#EXT-X-TILES:${size}LAYOUT=2x1\n#EXTINF:4,\ns.jpg\n`, '10x20')[1];
    expect(sprite('')?.region).toEqual({ x: 10, y: 0, width: 10, height: 20 });
    expect(sprite('RESOLUTION=30x40,')?.region).toEqual({
      x: 30,
      y: 0,
      width: 30,
      height: 40,
    });
  });

  test('DURATION is optional', () => {
    expect(
      parse('#EXT-X-TILES:LAYOUT=2x2\n#EXTINF:8,\ns.jpg\n', '1x1').map(
        (t) => t.start
      )
    ).toEqual([0, 2, 4, 6]);
  });

  test('a last sheet that is not full has only the tiles that fit', () => {
    expect(
      parse(
        '#EXT-X-TILES:LAYOUT=5x2,DURATION=2\n#EXTINF:5,\ns.jpg\n',
        '1x1'
      ).map((t) => [t.start, t.end])
    ).toEqual([
      [0, 2],
      [2, 4],
      [4, 5],
    ]);
  });

  test('a rounded DURATION leaves no hole and no sliver', () => {
    const tiles = (duration: string) =>
      parse(
        `#EXT-X-TILES:LAYOUT=3x1,DURATION=${duration}\n#EXTINF:10,\ns.jpg\n#EXTINF:1,\nb.jpg\n`,
        '1x1'
      );
    expect(tiles('3.333')[2]?.end).toBe(10);
    expect(tiles('5')).toHaveLength(3);
    expect(tiles('5')[2]?.uri).toBe('https://cdn.x/v/b.jpg');
  });

  test('TILES holds for the next segment only', () => {
    const tiles = parse(
      '#EXTINF:4,\n#EXT-X-TILES:LAYOUT=2x1\ns.jpg\n#EXTINF:5,\nb.jpg\n',
      '1x1'
    );
    expect(tiles).toHaveLength(3);
    expect(tiles[2]).toEqual({
      start: 4,
      end: 9,
      uri: 'https://cdn.x/v/b.jpg',
    });
  });

  test('segments it cannot show are left out, the time goes on', () => {
    const tiles = parse(
      '#EXTINF:1,\n#EXT-X-GAP\na.jpg\n' +
        '#EXTINF:1,\n#EXT-X-BYTERANGE:10@0\nb.jpg\n' +
        '#EXT-X-TILES:LAYOUT=2x1\n#EXTINF:1,\nno-size.jpg\n' +
        '#EXT-X-TILES:RESOLUTION=0x9,LAYOUT=2x1\n#EXTINF:1,\nbad.jpg\n' +
        '#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:1,\nc.jpg\n#EXTINF:1,\nd.jpg\n' +
        '#EXT-X-KEY:METHOD=NONE\n#EXTINF:1,\n{$x}.jpg\n#EXTINF:x,\nz.jpg\n' +
        '#EXTINF:1,\ne.jpg\n'
    );
    expect(tiles).toEqual([{ start: 7, end: 8, uri: 'https://cdn.x/v/e.jpg' }]);
  });

  test('a live playlist has no tiles, VOD without ENDLIST has', () => {
    const body = '#EXTM3U\n#EXTINF:6,\na.jpg\n';
    expect(parseImagePlaylist(body, BASE)).toEqual([]);
    expect(
      parseImagePlaylist(`#EXT-X-PLAYLIST-TYPE:VOD\r\n${body}`, BASE)
    ).toHaveLength(1);
  });
});

describe('a broken playlist', () => {
  test('a sprite of more tiles than any image holds is left out', () => {
    const sprite = (layout: string) =>
      parse(
        `#EXT-X-TILES:LAYOUT=${layout}\n#EXTINF:1000,\ns.jpg\n#EXTINF:1,\nb.jpg\n`,
        '1x1'
      );
    expect(sprite('100x100')).toHaveLength(10001);
    for (const layout of ['101x100', '2000x2000', '100000x100000']) {
      expect(sprite(layout)).toEqual([
        { start: 1000, end: 1001, uri: 'https://cdn.x/v/b.jpg' },
      ]);
    }
  });

  test('a long attribute list without values is read in linear time', () => {
    const before = performance.now();
    findImageStream(
      `#EXTM3U\n#EXT-X-IMAGE-STREAM-INF:${'A'.repeat(200000)}\n`,
      BASE
    );
    expect(performance.now() - before).toBeLessThan(1000);
  });
});

describe('loadThumbnailTrack', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const serve = (files: Record<string, { text: string; url?: string }>) => {
    const calls: [string, unknown][] = [];
    globalThis.fetch = (async (uri: string, init?: RequestInit) => {
      calls.push([uri, init?.headers]);
      const file = files[uri];
      return {
        ok: file !== undefined,
        status: file ? 200 : 404,
        url: file?.url ?? '',
        text: async () => file?.text ?? '',
      };
    }) as unknown as typeof fetch;
    return calls;
  };
  const headers = { Authorization: 'a' };
  const master = (uri: string) =>
    `#EXTM3U\n#EXT-X-IMAGE-STREAM-INF:RESOLUTION=2x2,URI="${uri}"\n`;
  const images = `#EXTM3U\n#EXT-X-IMAGES-ONLY\n#EXTINF:1,\na.jpg\n${END}`;

  test('WebVTT, with URLs from where the file came from', async () => {
    const calls = serve({
      'https://a/s.vtt': {
        text: 'WEBVTT\n\n00:00.000 --> 00:01.000\ni.jpg\n',
        url: 'https://b/x/s.vtt',
      },
    });
    expect(
      await loadThumbnailTrackAsync({ uri: 'https://a/s.vtt', headers })
    ).toEqual([{ start: 0, end: 1, uri: 'https://b/x/i.jpg' }]);
    expect(calls).toEqual([['https://a/s.vtt', headers]]);
  });

  test('HLS sends headers to the same host only', async () => {
    for (const [uri, sent] of [
      ['https://a/i/l.m3u8', headers],
      ['https://a.evil/i/l.m3u8', undefined],
      ['http://a/i/l.m3u8', undefined],
    ] as const) {
      const calls = serve({
        'https://a/m.m3u8': { text: master(uri) },
        [uri]: { text: images },
      });
      const tiles = await loadThumbnailTrackAsync({
        uri: 'https://a/m.m3u8',
        headers,
      });
      expect(tiles).toEqual([
        { start: 0, end: 1, uri: uri.replace('l.m3u8', 'a.jpg') },
      ]);
      expect(calls[1]).toEqual([uri, sent]);
    }
  });

  test('an image playlist by itself', async () => {
    serve({ 'https://a/i.m3u8': { text: images } });
    expect(
      await loadThumbnailTrackAsync({ uri: 'https://a/i.m3u8' })
    ).toHaveLength(1);
  });

  test('null when the stream has no images, video segments are not images', async () => {
    serve({
      'https://a/m.m3u8': { text: '#EXTM3U\n#EXT-X-STREAM-INF:B=1\nv\n' },
      'https://a/v.m3u8': { text: `#EXTM3U\n#EXTINF:1,\na.ts\n${END}` },
    });
    expect(
      await loadThumbnailTrackAsync({ uri: 'https://a/m.m3u8' })
    ).toBeNull();
    expect(
      await loadThumbnailTrackAsync({ uri: 'https://a/v.m3u8' })
    ).toBeNull();
  });

  test('rejects on an HTTP error and on another file', async () => {
    serve({
      'https://a/x': { text: '<html>' },
      'https://a/m': { text: master('gone.m3u8') },
    });
    const failure = (uri: string) =>
      loadThumbnailTrackAsync({ uri }).then(
        () => 'loaded',
        (error: Error) => error.message
      );
    expect(await failure('https://a/no')).toContain('404');
    expect(await failure('https://a/m')).toContain('404');
    expect(await failure('https://a/x')).toContain('WebVTT');
  });

  test('the signal goes to both requests', async () => {
    const { signal } = new AbortController();
    const signals: unknown[] = [];
    globalThis.fetch = (async (uri: string, init?: RequestInit) => {
      signals.push(init?.signal);
      const text = uri === 'https://a/m' ? master('https://b/i') : images;
      return { ok: true, url: '', text: async () => text };
    }) as unknown as typeof fetch;
    await loadThumbnailTrackAsync({ uri: 'https://a/m', signal });
    expect(signals).toEqual([signal, signal]);
  });

  test('the tile size of the multivariant playlist reaches the sprite', async () => {
    serve({
      'https://a/m': { text: master('i') },
      'https://a/i': {
        text: `#EXTM3U\n#EXT-X-TILES:LAYOUT=2x1\n#EXTINF:2,\ns.jpg\n${END}`,
      },
    });
    const tiles = await loadThumbnailTrackAsync({ uri: 'https://a/m' });
    expect(tiles?.[1]?.region).toEqual({ x: 2, y: 0, width: 2, height: 2 });
  });
});
