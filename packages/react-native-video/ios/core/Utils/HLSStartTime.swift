import Foundation

/// Reads the presentation time at which an HLS stream starts.
///
/// AVPlayer shows a VOD stream from position 0 whatever timestamps its segments carry, while a
/// WebVTT segment without `X-TIMESTAMP-MAP` is placed at MPEG-TS time 0. Segments written by
/// ffmpeg start at 1.4 s, and streams cut from a live encoder can start anywhere, so an external
/// subtitle file would be shown that much too early. The start read here is what
/// `X-TIMESTAMP-MAP` needs to put cue time 0 at playback position 0.
///
/// Only the first segment of the first variant is read (its first 256 KB). Supports MPEG-TS
/// segments and fragmented MP4 (`#EXT-X-MAP`). Anything it cannot read gives `nil`, and the
/// caller keeps the previous behaviour; so does a segment encrypted as a whole (AES-128).
enum HLSStartTime {
  private static let tsPacketSize = 188
  private static let readLimit = 256 * 1024
  /// The subtitle file waits for the start, so a slow server must not hold it back for long.
  private static let timeout: UInt64 = 5_000_000_000

  /// `nil` when the start cannot be read, or not in time.
  static func firstPresentationTime(
    manifestURL: URL,
    manifestContent: String,
    headers: [String: String]
  ) async -> Double? {
    await withTaskGroup(of: Double?.self) { group in
      group.addTask {
        await read(manifestURL: manifestURL, manifestContent: manifestContent, headers: headers)
      }
      group.addTask {
        try? await Task.sleep(nanoseconds: timeout)
        return nil
      }
      let first = await group.next() ?? nil
      group.cancelAll()
      return first
    }
  }

  private static func read(
    manifestURL: URL,
    manifestContent: String,
    headers: [String: String]
  ) async -> Double? {
    do {
      let (playlistURL, playlist) = try await mediaPlaylist(
        manifestURL: manifestURL, manifestContent: manifestContent, headers: headers)
      guard let first = firstSegment(in: playlist, relativeTo: playlistURL) else { return nil }
      let segment = try await download(first.segment, headers: headers)

      if segment.first == 0x47 {
        return firstPTSInTransportStream(segment)
      }
      guard let map = first.map else { return nil }
      let initSegment = try await download(map, headers: headers)
      return firstTimeInFragmentedMP4(initSegment: initSegment, segment: segment)
    } catch {
      return nil
    }
  }

  // MARK: - Playlists

  /// A resource, or with `range` the part of it that a byte range tag names.
  struct Resource {
    var url: URL
    var range: (offset: Int, length: Int)?
  }

  private static func mediaPlaylist(
    manifestURL: URL, manifestContent: String, headers: [String: String]
  ) async throws -> (URL, String) {
    guard manifestContent.contains("#EXT-X-STREAM-INF") else {
      return (manifestURL, manifestContent)
    }
    let info = try HLSManifestParser.parseM3U8Manifest(manifestContent, baseURL: manifestURL)
    guard let variantURL = info.streams.compactMap({ $0.uri }).first else {
      throw CancellationError()
    }
    let (data, response) = try await URLSession.shared.data(
      for: URLRequest(url: variantURL, headers: headers))
    guard let http = response as? HTTPURLResponse, 200...299 ~= http.statusCode else {
      throw CancellationError()
    }
    // The URL after redirects: the segment URIs are relative to that one
    return (http.url ?? variantURL, String(decoding: data, as: UTF8.self))
  }

  /// The first segment and the init segment (`#EXT-X-MAP`) it uses. `nil` when the segment is
  /// encrypted as a whole (AES-128), because its timestamps cannot be read then; SAMPLE-AES leaves
  /// them readable. `nil` also for a live window that has moved (`#EXT-X-MEDIA-SEQUENCE`): its first
  /// segment is not the one the player started from.
  static func firstSegment(in playlist: String, relativeTo base: URL) -> (
    segment: Resource, map: Resource?
  )? {
    let isComplete = playlist.contains("#EXT-X-ENDLIST")
    var isEncrypted = false
    var map: Resource?
    var range: (offset: Int, length: Int)?
    for line in playlist.components(separatedBy: .newlines) {
      let tag = line.trimmingCharacters(in: .whitespaces)
      if tag.isEmpty { continue }
      if tag.hasPrefix("#EXT-X-MEDIA-SEQUENCE:") {
        let sequence = tag.dropFirst("#EXT-X-MEDIA-SEQUENCE:".count)
        if !isComplete, Int(sequence.trimmingCharacters(in: .whitespaces)) != 0 { return nil }
      } else if tag.hasPrefix("#EXT-X-KEY:") {
        isEncrypted = attribute("METHOD", in: tag) == "AES-128"
      } else if tag.hasPrefix("#EXT-X-MAP:") {
        guard let uri = attribute("URI", in: tag),
          let url = URL(string: uri, relativeTo: base)?.absoluteURL
        else { return nil }
        map = Resource(url: url, range: attribute("BYTERANGE", in: tag).flatMap(byteRange))
      } else if tag.hasPrefix("#EXT-X-BYTERANGE:") {
        range = byteRange(String(tag.dropFirst("#EXT-X-BYTERANGE:".count)))
      } else if !tag.hasPrefix("#") {
        guard !isEncrypted, let url = URL(string: tag, relativeTo: base)?.absoluteURL else {
          return nil
        }
        return (Resource(url: url, range: range), map)
      }
    }
    return nil
  }

  private static func attribute(_ name: String, in tag: String) -> String? {
    guard let colon = tag.firstIndex(of: ":") else { return nil }
    for part in HLSManifestParser.splitAttributeList(tag[tag.index(after: colon)...]) {
      guard let equals = part.firstIndex(of: "="),
        part[..<equals].trimmingCharacters(in: .whitespaces) == name
      else { continue }
      return part[part.index(after: equals)...]
        .trimmingCharacters(in: CharacterSet(charactersIn: " \""))
    }
    return nil
  }

  /// `<length>[@<offset>]`; without an offset the first part of a resource starts at 0.
  private static func byteRange(_ value: String) -> (offset: Int, length: Int)? {
    let parts = value.trimmingCharacters(in: .whitespaces).components(separatedBy: "@")
    guard let length = Int(parts[0]), length > 0 else { return nil }
    let offset = parts.count > 1 ? Int(parts[1]) : 0
    guard let offset, offset >= 0, offset <= Int.max - readLimit else { return nil }
    return (offset, length)
  }

  /// At most the first `readLimit` bytes of the resource.
  private static func download(_ resource: Resource, headers: [String: String]) async throws
    -> Data
  {
    let offset = resource.range?.offset ?? 0
    let limit = min(readLimit, resource.range?.length ?? readLimit)
    var request = URLRequest(url: resource.url, headers: headers)
    request.setValue("bytes=\(offset)-\(offset + limit - 1)", forHTTPHeaderField: "Range")
    // A server may ignore Range and send the whole resource, so stop reading at the limit
    let (stream, response) = try await URLSession.shared.bytes(for: request)
    defer { stream.task.cancel() }
    guard let http = response as? HTTPURLResponse, 200...299 ~= http.statusCode,
      offset == 0 || http.statusCode == 206
    else {
      throw CancellationError()
    }
    var data = Data()
    data.reserveCapacity(limit)
    for try await byte in stream {
      data.append(byte)
      if data.count == limit { break }
    }
    return data
  }

  // MARK: - MPEG-TS

  /// The smallest PTS of the first PES packet of every elementary stream in the data, in seconds.
  static func firstPTSInTransportStream(_ data: Data) -> Double? {
    let bytes = [UInt8](data)
    var firstByPID: [Int: UInt64] = [:]
    var offset = 0
    while offset + tsPacketSize <= bytes.count {
      defer { offset += tsPacketSize }
      guard bytes[offset] == 0x47 else { continue }
      let payloadStart = bytes[offset + 1] & 0x40 != 0
      let pid = Int(bytes[offset + 1] & 0x1F) << 8 | Int(bytes[offset + 2])
      let adaptation = (bytes[offset + 3] >> 4) & 0x3
      guard payloadStart, adaptation & 0x1 != 0, firstByPID[pid] == nil else { continue }

      var payload = offset + 4
      if adaptation & 0x2 != 0 {
        payload += 1 + Int(bytes[offset + 4])
      }
      // PES header: start code, stream id, length, flags, header length, then the PTS
      guard payload + 14 <= offset + tsPacketSize,
        bytes[payload] == 0, bytes[payload + 1] == 0, bytes[payload + 2] == 1,
        bytes[payload + 7] & 0x80 != 0
      else { continue }
      let p = payload + 9
      let pts =
        UInt64(bytes[p] & 0x0E) << 29 | UInt64(bytes[p + 1]) << 22
        | UInt64(bytes[p + 2] & 0xFE) << 14 | UInt64(bytes[p + 3]) << 7
        | UInt64(bytes[p + 4]) >> 1
      firstByPID[pid] = pts
    }
    guard let first = firstByPID.values.min() else { return nil }
    return Double(first) / 90_000
  }

  // MARK: - Fragmented MP4

  /// The smallest `tfdt` base media decode time of the first fragment, over its tracks, in
  /// seconds (timescales from the init segment's `mdhd`).
  static func firstTimeInFragmentedMP4(initSegment: Data, segment: Data) -> Double? {
    let initBytes = [UInt8](initSegment)
    var timescaleByTrack: [UInt32: UInt32] = [:]
    for trak in boxes(named: "trak", in: initBytes, path: ["moov"]) {
      guard let tkhd = boxes(named: "tkhd", in: initBytes, range: trak).first,
        let mdhd = boxes(named: "mdhd", in: initBytes, path: ["mdia"], range: trak).first
      else { continue }
      let trackID = readUInt32(
        initBytes, at: tkhd.lowerBound + (isVersion1(initBytes, tkhd) ? 20 : 12))
      let timescale = readUInt32(
        initBytes, at: mdhd.lowerBound + (isVersion1(initBytes, mdhd) ? 20 : 12))
      if let trackID, let timescale, timescale > 0 { timescaleByTrack[trackID] = timescale }
    }

    let bytes = [UInt8](segment)
    var times: [Double] = []
    for traf in boxes(named: "traf", in: bytes, path: ["moof"]) {
      guard let tfhd = boxes(named: "tfhd", in: bytes, range: traf).first,
        let tfdt = boxes(named: "tfdt", in: bytes, range: traf).first,
        let trackID = readUInt32(bytes, at: tfhd.lowerBound + 4),
        let timescale = timescaleByTrack[trackID]
      else { continue }
      let time =
        isVersion1(bytes, tfdt)
        ? readUInt64(bytes, at: tfdt.lowerBound + 4)
        : readUInt32(bytes, at: tfdt.lowerBound + 4).map(UInt64.init)
      // A value from 2^63 up is a negative time written as unsigned, not a start to map to
      if let time, time <= UInt64(Int64.max) { times.append(Double(time) / Double(timescale)) }
    }
    return times.min()
  }

  /// Payload ranges (after the 8-byte header) of the boxes called `name`, found by descending
  /// through `path` from `range` (the whole data by default).
  private static func boxes(
    named name: String, in bytes: [UInt8], path: [String] = [], range: Range<Int>? = nil
  ) -> [Range<Int>] {
    var ranges = [range ?? 0..<bytes.count]
    for step in path + [name] {
      ranges = ranges.flatMap { children(named: step, in: bytes, range: $0) }
    }
    return ranges
  }

  private static func children(named name: String, in bytes: [UInt8], range: Range<Int>)
    -> [Range<Int>]
  {
    var found: [Range<Int>] = []
    var offset = range.lowerBound
    while offset + 8 <= range.upperBound {
      guard let size32 = readUInt32(bytes, at: offset) else { break }
      let type = String(bytes: bytes[offset + 4..<offset + 8], encoding: .ascii)
      var header = 8
      var size = Int(size32)
      if size32 == 1 {
        guard let large = readUInt64(bytes, at: offset + 8).flatMap(Int.init(exactly:)) else {
          break
        }
        size = large
        header = 16
      } else if size32 == 0 {
        size = range.upperBound - offset
      }
      guard size >= header, size <= range.upperBound - offset else { break }
      if type == name { found.append(offset + header..<offset + size) }
      offset += size
    }
    return found
  }

  private static func isVersion1(_ bytes: [UInt8], _ box: Range<Int>) -> Bool {
    return !box.isEmpty && bytes[box.lowerBound] == 1
  }

  private static func readUInt32(_ bytes: [UInt8], at index: Int) -> UInt32? {
    guard index >= 0, index + 4 <= bytes.count else { return nil }
    return bytes[index..<index + 4].reduce(0) { $0 << 8 | UInt32($1) }
  }

  private static func readUInt64(_ bytes: [UInt8], at index: Int) -> UInt64? {
    guard index >= 0, index + 8 <= bytes.count else { return nil }
    return bytes[index..<index + 8].reduce(0) { $0 << 8 | UInt64($1) }
  }

  // MARK: - WebVTT

  /// The WebVTT text with an `X-TIMESTAMP-MAP` header that puts cue time 0 at `start` seconds of
  /// the stream. `nil` when the file can stay as it is: it has a map, it is not WebVTT, or cue time
  /// 0 is already the start of the stream.
  static func webVTT(_ vtt: String, startingAt start: Double) -> String? {
    guard !vtt.contains("X-TIMESTAMP-MAP"),
      vtt.hasPrefix("WEBVTT") || vtt.hasPrefix("\u{FEFF}WEBVTT")
    else { return nil }
    // MPEG-TS timestamps are 33-bit values at 90 kHz. The start comes from the stream, so it can
    // be too large for an integer.
    guard let ticks = UInt64(exactly: (start * 90_000).rounded()) else { return nil }
    let mpegts = ticks % (UInt64(1) << 33)
    guard mpegts != 0 else { return nil }

    // The map is the line after the first one; a line ends with LF, CRLF or CR
    let scalars = vtt.unicodeScalars
    guard let lineEnd = scalars.firstIndex(where: { $0 == "\n" || $0 == "\r" }) else { return nil }
    var next = scalars.index(after: lineEnd)
    if scalars[lineEnd] == "\r", next < scalars.endIndex, scalars[next] == "\n" {
      next = scalars.index(after: next)
    }
    return String(scalars[..<next])
      + "X-TIMESTAMP-MAP=MPEGTS:\(mpegts),LOCAL:00:00:00.000\n" + String(scalars[next...])
  }
}
