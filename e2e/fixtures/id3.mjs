// Writes media/hls-id3/: the segments of media/hls/ with a timed ID3 track (onTimedMetadata).
// `node e2e/fixtures/id3.mjs`, also the last step of generate.sh. ffmpeg cannot mux ID3 text, and
// the track is only a few packets: its entry in the PMT and one PES packet per tag (HLS timed
// metadata: stream type 0x15, the ID3 metadata descriptors, PES stream id 0xBD).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKET = 188;
const ID3_PID = 0x102;
const CLOCK = 90_000;
// The first timestamp of media/hls/ (ffmpeg's MPEG-TS start, 1.4 s): position 0 of the player.
const FIRST_PTS = 126_000;
const SEGMENT_SECONDS = 2;

// `at` in seconds. Two frames in one tag: both have to come in one event.
export const TAGS = [
  { at: 1, frames: [['TXXX', 'tag-1']] },
  {
    at: 3,
    frames: [
      ['TIT2', 'title-3'],
      ['TXXX', 'tag-3'],
    ],
  },
  { at: 5, frames: [['TXXX', 'tag-5']] },
  // Not checked, only there so tag-5 is not the last one: on iOS the last sample of the metadata
  // track sometimes never reaches AVPlayerItemMetadataOutput (no next sample ends it), and tag-5
  // went missing in about half the CI runs.
  { at: 7, frames: [['TXXX', 'end']] },
];

const syncsafe = (n) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];

// An ID3v2.4 tag of text frames in UTF-8. TXXX has a description before its value.
export function id3Tag(frames) {
  const body = Buffer.concat(
    frames.map(([id, text]) => {
      const content = Buffer.from(`\x03${id === 'TXXX' ? 'e2e\0' : ''}${text}`, 'utf8');
      return Buffer.concat([Buffer.from(id), Buffer.from([...syncsafe(content.length), 0, 0]), content]);
    })
  );
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, ...syncsafe(body.length)]), body]);
}

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  return crc >>> 0;
}

const pidOf = (packet) => ((packet[1] & 0x1f) << 8) | packet[2];

// The PMT packet with the ID3 stream and its two descriptors added.
function withId3Stream(packet) {
  const start = 5 + packet[4]; // after the pointer field
  const length = ((packet[start + 1] & 0x0f) << 8) | packet[start + 2];
  const section = packet.subarray(start, start + 3 + length - 4);
  const id3 = [...Buffer.from('ID3 ')];
  const format = [0xff, 0xff, ...id3, 0xff, ...id3, 0x00];
  const program = section.readUInt16BE(3);
  const pointer = [0x25, 15, ...format, 0x1f, program >> 8, program & 0xff];
  const metadata = [0x26, 13, ...format, 0x0f];
  const stream = [0x15, 0xe0 | (ID3_PID >> 8), ID3_PID & 0xff, 0xf0, metadata.length, ...metadata];
  const infoLength = ((section[10] & 0x0f) << 8) | section[11];
  const info = [...section.subarray(12, 12 + infoLength), ...pointer];
  const body = Buffer.from([
    ...section.subarray(0, 10),
    0xf0 | (info.length >> 8),
    info.length & 0xff,
    ...info,
    ...section.subarray(12 + infoLength),
    ...stream,
  ]);
  const newLength = body.length - 3 + 4;
  body[1] = (body[1] & 0xf0) | (newLength >> 8);
  body[2] = newLength & 0xff;
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  const result = Buffer.alloc(PACKET, 0xff);
  packet.copy(result, 0, 0, start);
  Buffer.concat([body, crc]).copy(result, start);
  return result;
}

// One transport packet with a whole PES packet; the rest is adaptation-field stuffing.
function tagPacket(tag, pts, counter) {
  const header = Buffer.from([
    0x00, 0x00, 0x01, 0xbd, 0x00, tag.length + 8, 0x84, 0x80, 0x05,
    0x21 | ((Math.floor(pts / 2 ** 30) & 0x07) << 1),
    (pts >> 22) & 0xff,
    0x01 | ((pts >> 14) & 0xfe),
    (pts >> 7) & 0xff,
    0x01 | ((pts << 1) & 0xfe),
  ]);
  const payload = Buffer.concat([header, tag]);
  const stuffing = PACKET - 4 - payload.length;
  if (stuffing < 2) throw new Error('the tag does not fit in one packet');
  const packet = Buffer.alloc(PACKET, 0xff);
  packet.set([0x47, 0x40 | (ID3_PID >> 8), ID3_PID & 0xff, 0x30 | (counter & 0x0f), stuffing - 1, 0x00]);
  payload.copy(packet, 4 + stuffing);
  return packet;
}

// The presentation time of the PES packet that starts in this transport packet, if one does.
function ptsOf(packet) {
  if ((packet[1] & 0x40) === 0) return null;
  const pes = 4 + (packet[3] & 0x20 ? 1 + packet[4] : 0);
  if (packet.readUIntBE(pes, 3) !== 1 || (packet[pes + 7] & 0x80) === 0) return null;
  const b = packet.subarray(pes + 9, pes + 14);
  return ((b[0] >> 1) & 0x07) * 2 ** 30 + (b[1] << 22) + ((b[2] >> 1) << 15) + (b[3] << 7) + (b[4] >> 1);
}

// `tags` are those of this segment; `counter` is how many the segments before it had.
// A tag goes where its time is in the stream, never before the first audio or video: Media3 takes
// the first timestamp of a segment for the segment's start.
export function addId3(segment, tags, counter) {
  const packets = [];
  const waiting = tags.map(({ at, frames }, index) => {
    const pts = FIRST_PTS + at * CLOCK;
    return { pts, packet: tagPacket(id3Tag(frames), pts, counter + index) };
  });
  let pmtPid;
  for (let at = 0; at < segment.length; at += PACKET) {
    const packet = segment.subarray(at, at + PACKET);
    if (pidOf(packet) === 0) {
      const section = 5 + packet[4];
      pmtPid = ((packet[section + 10] & 0x1f) << 8) | packet[section + 11];
    }
    const pts = ptsOf(packet);
    while (pts !== null && waiting.length > 0 && pts > waiting[0].pts) {
      packets.push(waiting.shift().packet);
    }
    packets.push(pidOf(packet) === pmtPid ? withId3Stream(packet) : packet);
  }
  if (waiting.length > 0) throw new Error('a tag is not inside its segment');
  return Buffer.concat(packets);
}

// The files of media/hls-id3/, as [name, content].
export function id3Files(media) {
  const files = [['index.m3u8', readFileSync(join(media, 'hls/index.m3u8'))]];
  let counter = 0;
  for (let n = 0; n < 4; n++) {
    const name = `seg_00${n}.ts`;
    const tags = TAGS.filter(({ at }) => Math.floor(at / SEGMENT_SECONDS) === n);
    files.push([name, addId3(readFileSync(join(media, 'hls', name)), tags, counter)]);
    counter += tags.length;
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const media = join(dirname(fileURLToPath(import.meta.url)), 'media');
  mkdirSync(join(media, 'hls-id3'), { recursive: true });
  for (const [name, content] of id3Files(media)) writeFileSync(join(media, 'hls-id3', name), content);
}
