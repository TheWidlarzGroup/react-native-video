import { describe, expect, test } from 'bun:test';
import {
  findThumbnailTile,
  parseStoryboard,
  resolveUrl,
} from '../src/core/thumbnails/storyboard';

const BASE = 'https://cdn.x/v/a/story.vtt?token=1';
const parse = (body: string) => parseStoryboard(`WEBVTT\n\n${body}`, BASE);

describe('parseStoryboard', () => {
  test('reads a sprite storyboard', () => {
    expect(
      parse(
        '00:00.000 --> 00:05.500\ns.jpg#xywh=0,0,160,90\n\n' +
          '01:00:05.500 --> 01:00:10.000\ns.jpg#xywh=160,0,160,90\n'
      )
    ).toEqual([
      {
        start: 0,
        end: 5.5,
        uri: 'https://cdn.x/v/a/s.jpg',
        region: { x: 0, y: 0, width: 160, height: 90 },
      },
      {
        start: 3605.5,
        end: 3610,
        uri: 'https://cdn.x/v/a/s.jpg',
        region: { x: 160, y: 0, width: 160, height: 90 },
      },
    ]);
  });

  test('an image without a region is shown whole', () => {
    expect(parse('00:00.000 --> 00:05.000\n/1.jpg?q=2\n')).toEqual([
      { start: 0, end: 5, uri: 'https://cdn.x/1.jpg?q=2' },
    ]);
  });

  test('reads a BOM, CRLF, a header, cue ids, settings and pixel: regions', () => {
    const text =
      '\uFEFFWEBVTT storyboard\r\nKind: metadata\r\n\r\nNOTE\r\n00:00.000 --> 00:01.000\r\nno.jpg\r\n\r\n' +
      'STYLE\r\n::cue {}\r\n\r\n1\r\n00:01.000 --> 00:02.000 align:start\r\ns.jpg#xywh=pixel:1,2,3,4\r\n';
    expect(parseStoryboard(text, BASE)).toEqual([
      {
        start: 1,
        end: 2,
        uri: 'https://cdn.x/v/a/s.jpg',
        region: { x: 1, y: 2, width: 3, height: 4 },
      },
    ]);
  });

  test('reads one-digit hours and an arrow without spaces', () => {
    expect(
      parse(
        '0:00:01.000 --> 0:00:02.000\na.jpg\n\n00:02.000-->00:03.000\nb.jpg\n'
      ).map((tile) => [tile.start, tile.end])
    ).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });

  test('leaves out cues it cannot show', () => {
    expect(
      parse(
        '00:00.000 --> 00:01.000\nJust a subtitle\n\n' +
          '00:01.000 --> 00:02.000\na.jpg\nb.jpg\n\n' +
          '00:02.000 --> 00:03.000\ns.jpg#xywh=percent:0,0,50,50\n\n' +
          '00:03.000 --> 00:04.000\ns.jpg#xywh=0,0,0,90\n\n' +
          '00:05.000 --> 00:05.000\ns.jpg\n\n' +
          '00:06.000 --> 00:07.000\n\n' +
          '00:07.000 --> 00:08.000\nok.jpg\n'
      ).map((tile) => tile.uri)
    ).toEqual(['https://cdn.x/v/a/ok.jpg']);
  });

  test('sorts by start and accepts cues without a blank line between them', () => {
    expect(
      parse(
        '00:05.000 --> 00:06.000\nb.jpg\n00:00.000 --> 00:05.000\na.jpg'
      ).map((tile) => tile.start)
    ).toEqual([0, 5]);
  });

  test('rejects a file that is not WebVTT', () => {
    for (const text of ['', '<html></html>', 'WEBVTTX', '#EXTM3U']) {
      expect(() => parseStoryboard(text, BASE)).toThrow('WebVTT');
    }
  });
});

describe('resolveUrl', () => {
  test('resolves like the WHATWG URL', () => {
    const references = [
      's.jpg',
      './s.jpg',
      '../s.jpg',
      '../../../s.jpg',
      '/s.jpg',
      '//h/s.jpg',
      'https://h/s.jpg',
      'b/../s.jpg',
      'b/.',
      'b/..',
      's.jpg?u=../x#xywh=0,0,1,1',
      '?q=1',
      '#f',
      '',
      'a//b.jpg',
    ];
    const bases = [
      BASE,
      'https://h',
      'https://h/',
      'http://h:8080/a/b/c',
      'file:///d/e/f.vtt',
    ];
    for (const base of bases) {
      for (const reference of references) {
        // The WHATWG URL writes an empty path as "/".
        const normal = (url: string) =>
          url.replace(/^(https:\/\/h)(?=$|[?#])/, '$1/');
        expect([base, reference, normal(resolveUrl(reference, base))]).toEqual([
          base,
          reference,
          new URL(reference, base).href,
        ]);
      }
    }
  });
});

describe('findThumbnailTile', () => {
  const tiles = parse(
    '00:00.000 --> 00:05.000\na.jpg\n\n00:05.000 --> 00:10.000\nb.jpg\n\n00:20.000 --> 00:30.000\nc.jpg'
  );
  test('finds the tile for a time', () => {
    const cases: [number, string][] = [
      [0, 'a'],
      [4.999, 'a'],
      [5, 'b'],
      [9.9, 'b'],
      [10, ''],
      [19, ''],
      [20, 'c'],
      [30, ''],
      [-1, ''],
      [NaN, ''],
    ];
    for (const [time, name] of cases) {
      const uri = name && `https://cdn.x/v/a/${name}.jpg`;
      expect([time, findThumbnailTile(tiles, time)?.uri ?? '']).toEqual([
        time,
        uri,
      ]);
    }
  });
  test('an empty list has no tile', () => {
    expect(findThumbnailTile([], 0)).toBeUndefined();
  });
});
