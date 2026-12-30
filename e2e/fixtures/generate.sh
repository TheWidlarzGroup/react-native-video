#!/usr/bin/env bash
# Generates deterministic media fixtures into e2e/fixtures/media/.
# Requires ffmpeg. Commit the outputs (small, ~hundreds of KB) so CI doesn't need ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p media/hls media/broken media/missing-segment media/hls-quality

# 8 s mp4: synthetic test pattern + 440 Hz sine, baseline-friendly settings
ffmpeg -y \
  -f lavfi -i "testsrc=duration=8:size=640x360:rate=30" \
  -f lavfi -i "sine=frequency=440:duration=8" \
  -c:v libx264 -profile:v baseline -level 3.0 -pix_fmt yuv420p \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -b:a 96k -shortest \
  media/short.mp4

# The same clip with a display matrix that turns it by 90 and by 180 degrees (rotated-*.mp4)
node rotate.mjs

# HLS VOD from the same clip, 2 s segments
ffmpeg -y -i media/short.mp4 \
  -c copy -start_number 0 \
  -hls_time 2 -hls_list_size 0 -hls_playlist_type vod \
  -hls_segment_filename "media/hls/seg_%03d.ts" \
  media/hls/index.m3u8

# The same HLS VOD with timestamps from 0 (ffmpeg's MPEG-TS muxer starts at 1.4 s by default,
# so hls/ does not). The pair checks that external subtitles follow the playback position
# whatever the stream's first timestamp is (W124).
mkdir -p media/hls-zero media/subs
ffmpeg -y -i media/short.mp4 \
  -c copy -muxdelay 0 -muxpreload 0 -start_number 0 \
  -hls_time 2 -hls_list_size 0 -hls_playlist_type vod \
  -hls_segment_filename "media/hls-zero/seg_%03d.ts" \
  media/hls-zero/index.m3u8

# External WebVTT subtitles for the 8 s clips: one cue per 2 s, each naming its own interval,
# so a flow can compare a cue with the position at which it was shown.
cat > media/subs/cues.vtt <<'EOF'
WEBVTT

00:00:00.000 --> 00:00:02.000
cue 0-2

00:00:02.000 --> 00:00:04.000
cue 2-4

00:00:04.000 --> 00:00:06.000
cue 4-6

00:00:06.000 --> 00:00:08.000
cue 6-8
EOF

# The same cues and one whose time does not fit an integer (valid WebVTT: any number of hours).
{ cat media/subs/cues.vtt; printf '\n%s\n%s\n' \
  '99999999999999999999:00:00.000 --> 99999999999999999999:00:02.000' 'never shown'; } \
  > media/subs/huge-time.vtt

# Multi-audio HLS VOD (audio-track selection): one video rendition and two alternate audio
# renditions (EXT-X-MEDIA), English = 440 Hz and Spanish = 880 Hz, so they are distinct.
mkdir -p media/hls-audio
ffmpeg -y \
  -f lavfi -i "testsrc=duration=8:size=640x360:rate=30" \
  -f lavfi -i "sine=frequency=440:duration=8" \
  -f lavfi -i "sine=frequency=880:duration=8" \
  -map 0:v -map 1:a -map 2:a \
  -c:v libx264 -profile:v baseline -level 3.0 -pix_fmt yuv420p \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -b:a 64k -ac 2 \
  -f hls -hls_time 2 -hls_list_size 0 -hls_playlist_type vod \
  -hls_segment_type mpegts \
  -var_stream_map "v:0,agroup:aud a:0,agroup:aud,language:en,name:English,default:yes a:1,agroup:aud,language:es,name:Spanish" \
  -master_pl_name index.m3u8 \
  -hls_segment_filename "media/hls-audio/%v_%03d.ts" \
  "media/hls-audio/%v.m3u8"

# Intentionally broken manifest (parse error path)
cat > media/broken/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:not-a-number
#EXTINF:2.0,
missing-segment.ts
EOF

# Valid manifest whose last two segments do not exist (failure during playback): the
# first two segments load and play, then the next request gets a 404.
cat > media/missing-segment/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:2.000000,
../hls/seg_000.ts
#EXTINF:2.000000,
../hls/seg_001.ts
#EXTINF:2.000000,
does-not-exist_002.ts
#EXTINF:2.000000,
does-not-exist_003.ts
#EXT-X-ENDLIST
EOF

# The same HLS VOD with an in-manifest English WebVTT rendition marked DEFAULT=YES
# (text tracks, #5302 and #5303). Four cues, 8 s like the clip; X-TIMESTAMP-MAP ties the
# cues to the stream's first PTS (126000, i.e. 1.4 s, ffmpeg's MPEG-TS start).
mkdir -p media/hls-subtitles
cat > media/hls-subtitles/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="sub_en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=570768,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",SUBTITLES="subs"
../hls/index.m3u8
EOF
cat > media/hls-subtitles/sub_en.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:8
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:8.000000,
sub_en.vtt
#EXT-X-ENDLIST
EOF
cat > media/hls-subtitles/sub_en.vtt <<'EOF'
WEBVTT
X-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00.000

00:00:00.200 --> 00:00:01.900
Subtitle cue one

00:00:02.200 --> 00:00:03.900
Subtitle cue two

00:00:04.200 --> 00:00:05.900
Subtitle cue three

00:00:06.200 --> 00:00:07.900
Subtitle cue four
EOF

# Two audio and two subtitle renditions in the same language, told apart only by NAME, and
# closed captions with the NAME of the first subtitles (another group, so it may) (smoke-same-language-tracks.yaml). The segments are the ones of hls-audio and hls-subtitles.
mkdir -p media/hls-same-language
cat > media/hls-same-language/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Original",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="../hls-audio/English.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Director Commentary",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="../hls-audio/Spanish.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Plain",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="../hls-subtitles/sub_en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="With Sounds",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="sub_sounds.m3u8"
#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="Plain",LANGUAGE="en",INSTREAM-ID="CC1",DEFAULT=NO,AUTOSELECT=YES
#EXT-X-STREAM-INF:BANDWIDTH=145888,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="aud",SUBTITLES="subs",CLOSED-CAPTIONS="cc"
../hls-audio/0.m3u8
EOF
sed 's/sub_en/sub_sounds/' media/hls-subtitles/sub_en.m3u8 > media/hls-same-language/sub_sounds.m3u8
sed 's/Subtitle cue/[music] cue/' media/hls-subtitles/sub_en.vtt > media/hls-same-language/sub_sounds.vtt

# #5302 review: the same subtitle as a German rendition (not the device language), and an
# English DEFAULT=YES rendition next to an English FORCED=YES one. Both reuse the files above.
mkdir -p media/hls-subtitles-de media/hls-subtitles-forced
cat > media/hls-subtitles-de/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Deutsch",LANGUAGE="de",DEFAULT=YES,AUTOSELECT=YES,URI="../hls-subtitles/sub_en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=570768,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",SUBTITLES="subs"
../hls/index.m3u8
EOF
cat > media/hls-subtitles-forced/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="../hls-subtitles/sub_en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English (forced)",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,FORCED=YES,URI="../hls-subtitles/sub_en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=570768,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",SUBTITLES="subs"
../hls/index.m3u8
EOF

# The same HLS VOD behind a master playlist whose variant has no RESOLUTION, which is optional.
mkdir -p media/hls-no-resolution
cat > media/hls-no-resolution/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=570768,CODECS="avc1.42c01e,mp4a.40.2"
../hls/index.m3u8
EOF

# The same HLS VOD behind a uri without an extension (source `type`, #5275). The server sends
# it as a playlist because of its first bytes, as a CDN would; the player cannot tell from
# the uri.
mkdir -p media/hls-noext
sed 's#^seg_#../hls/seg_#' media/hls/index.m3u8 > media/hls-noext/stream
cat > media/hls-noext/master <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=570768,CODECS="avc1.42c01e,mp4a.40.2"
stream
EOF

# The same HLS VOD behind a master playlist whose variant is an absolute path with a query, as
# signed streams have.
mkdir -p media/hls-query
cat > media/hls-query/index.m3u8 <<'EOF'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=570768,CODECS="avc1.42c01e,mp4a.40.2"
/hls/index.m3u8?variant=1
EOF

# The same HLS VOD with a WebVTT subtitle rendition (onTextTrackDataChanged): three 1 s cues
# with gaps between them, so each one appears and goes away. The ffmpeg segments start at
# 1.4 s (MPEG-TS 126000), hence the timestamp map.
mkdir -p media/hls-subs
cat > media/hls-subs/index.m3u8 <<'EOF2'
#EXTM3U
#EXT-X-VERSION:4
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,URI="sub_en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",SUBTITLES="subs"
../hls/index.m3u8
EOF2
cat > media/hls-subs/sub_en.m3u8 <<'EOF2'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:8
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:8.000000,
sub_en.vtt
#EXT-X-ENDLIST
EOF2
cat > media/hls-subs/sub_en.vtt <<'EOF2'
WEBVTT
X-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00.000

00:00.500 --> 00:01.500
Cue A, half to one and a half

00:03.000 --> 00:04.000
Cue B, three to four

00:05.500 --> 00:06.500
Cue C, five and a half to six and a half
EOF2

# Multi-rendition HLS VOD (video quality selection): three video renditions of the same clip
# (640x360, 320x180, 160x90), 2 s segments, each with its own copy of the audio.
ffmpeg -y \
  -f lavfi -i "testsrc=duration=8:size=640x360:rate=30" \
  -f lavfi -i "sine=frequency=440:duration=8" \
  -filter_complex "[0:v]split=3[a][b][c];[a]scale=640:360[v0];[b]scale=320:180[v1];[c]scale=160:90[v2]" \
  -map "[v0]" -map "[v1]" -map "[v2]" -map 1:a -map 1:a -map 1:a \
  -c:v libx264 -profile:v baseline -level 3.0 -pix_fmt yuv420p \
  -b:v:0 900k -b:v:1 400k -b:v:2 150k \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -b:a 48k -ac 2 \
  -f hls -hls_time 2 -hls_list_size 0 -hls_playlist_type vod \
  -hls_segment_type mpegts \
  -var_stream_map "v:0,a:0 v:1,a:1 v:2,a:2" \
  -master_pl_name index.m3u8 \
  -hls_segment_filename "media/hls-quality/v%v_%03d.ts" \
  "media/hls-quality/v%v.m3u8"

# media/hls/ with a timed ID3 track (onTimedMetadata).
node id3.mjs

echo "Fixtures written to $(pwd)/media"
ls -laR media

# External subtitles for the 8 s clips (smoke-external-subtitles*.yaml): hand-written
# WebVTT, three cues each, all inside the clip's duration.
for lang in en:English es:Spanish; do
  code="${lang%%:*}"
  word="${lang##*:}"
  printf 'WEBVTT\n\n00:00:00.500 --> 00:00:02.500\n%s one\n\n00:00:03.000 --> 00:00:05.000\n%s two\n\n00:00:05.500 --> 00:00:07.500\n%s three\n' \
    "$word" "$word" "$word" > "media/subs-${code}.vtt"
done
