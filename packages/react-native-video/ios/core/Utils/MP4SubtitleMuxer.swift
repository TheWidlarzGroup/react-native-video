import Foundation

/// Adds subtitle tracks to a progressive MP4/MOV without touching its media data.
///
/// AVKit fills its "Subtitles" menu from the subtitle tracks (`sbtl`) of the asset. WebVTT files
/// added to a composition are not such tracks, so the file is presented with a new `moov` and the
/// subtitle samples appended after its last byte, and the old `moov` renamed to `free`. Every
/// original byte keeps its offset, so the chunk offsets in the old `moov` stay valid.
enum MP4SubtitleMuxer {
  struct Cue: Equatable {
    var start: Int  // milliseconds
    var end: Int
    var text: String
  }

  struct Track {
    let label: String
    let language: String
    let cues: [Cue]
  }

  struct Result {
    /// Bytes to serve after the original file.
    let tail: Data
    /// Where the four bytes `free` replace `moov` in the original file.
    let patchOffset: Int64
  }

  /// `nil` when the file cannot take subtitle tracks this way (fragmented, compressed `moov`, …).
  static func mux(moov: Data, moovOffset: Int64, fileLength: Int64, tracks: [Track]) -> Result? {
    let moov = Data(moov)  // zero-based indices
    guard let header = boxHeader(moov, 0), header.type == "moov" else { return nil }
    var children: [(type: String, data: Data)] = []
    var position = header.headerSize
    while position + 8 <= moov.count {
      guard let box = boxHeader(moov, position), box.size >= box.headerSize,
        position + box.size <= moov.count
      else { return nil }
      children.append((box.type, moov.subdata(in: position..<(position + box.size))))
      position += box.size
    }
    guard !children.contains(where: { $0.type == "mvex" || $0.type == "cmov" }),
      let mvhdIndex = children.firstIndex(where: { $0.type == "mvhd" })
    else { return nil }

    var mvhd = children[mvhdIndex].data
    let mvhdHeader = boxHeader(mvhd, 0)!.headerSize
    guard mvhd.count >= mvhdHeader + 100 else { return nil }
    let isVersion1 = mvhd[mvhdHeader] == 1
    let timescale = Int(readUInt32(mvhd, mvhdHeader + (isVersion1 ? 20 : 12)))
    let duration =
      isVersion1 ? readUInt64(mvhd, mvhdHeader + 24) : UInt64(readUInt32(mvhd, mvhdHeader + 16))
    let nextTrackID = readUInt32(mvhd, mvhd.count - 4)
    guard timescale > 0 else { return nil }
    // The header states the next free id, but it is not always right
    let usedIDs = children.filter { $0.type == "trak" }.compactMap { trackID($0.data) }
    let lastUsedID = max(nextTrackID, 1) - 1
    let (firstID, overflow) = max(lastUsedID, usedIDs.max() ?? 0).addingReportingOverflow(1)
    guard !overflow, firstID < UInt32.max - UInt32(tracks.count) else { return nil }
    mvhd.replaceSubrange((mvhd.count - 4)..<mvhd.count, with: uint32(firstID + UInt32(tracks.count)))
    children[mvhdIndex].data = mvhd

    let size = videoSize(children) ?? (width: 1280, height: 720)
    let milliseconds = Double(duration) / Double(timescale) * 1000
    let end = milliseconds < Double(UInt32.max) ? Int(milliseconds) : 0
    let samples = tracks.map { makeSamples($0.cues, until: end) }

    func build(mediaStart: Int64) -> Data {
      var body = children.reduce(into: Data()) { $0.append($1.data) }
      var offset = mediaStart
      // After the last original trak would be tidier; readers accept any order
      for (index, track) in tracks.enumerated() {
        body.append(
          makeTrak(
            track, samples: samples[index], id: firstID + UInt32(index), chunkOffset: offset,
            movieTimescale: timescale, width: size.width, height: size.height,
            isFirst: index == 0))
        offset += samples[index].reduce(0) { $0 + Int64($1.data.count) }
      }
      return box("moov", body)
    }

    // The offsets have a fixed width (co64), so the size does not depend on their values
    let moovSize = build(mediaStart: 0).count
    let newMoov = build(mediaStart: fileLength + Int64(moovSize) + 8)
    let media = samples.reduce(into: Data()) { data, track in track.forEach { data.append($0.data) } }
    return Result(tail: newMoov + box("mdat", media), patchOffset: moovOffset + 4)
  }

  // MARK: - WebVTT

  static func parseWebVTT(_ text: String) -> [Cue] {
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n")
    var cues: [Cue] = []
    var index = 0
    while index < lines.count {
      defer { index += 1 }
      let parts = lines[index].components(separatedBy: "-->")
      guard parts.count == 2, let start = milliseconds(parts[0]),
        let endText = parts[1].split(whereSeparator: { $0 == " " || $0 == "\t" }).first,
        let end = milliseconds(String(endText)), end > start
      else { continue }
      var payload: [String] = []
      while index + 1 < lines.count, !lines[index + 1].isEmpty {
        index += 1
        payload.append(plainText(lines[index]))
      }
      let text = payload.joined(separator: "\n")
      if !text.isEmpty { cues.append(Cue(start: start, end: end, text: text)) }
    }
    return cues.sorted { $0.start < $1.start }
  }

  private static func milliseconds(_ text: String) -> Int? {
    let parts = text.trimmingCharacters(in: .whitespaces).components(separatedBy: ":")
    guard (2...3).contains(parts.count), let seconds = parts.last,
      let dot = seconds.firstIndex(of: "."), let whole = Int(seconds[..<dot]),
      let fraction = Int(seconds[seconds.index(after: dot)...]), let minutes = Int(parts[parts.count - 2])
    else { return nil }
    let hours = parts.count == 3 ? Int(parts[0]) : 0
    let limit = 1000 * 60 * 60  // hours, far above any file
    guard let hours, [hours, minutes, whole, fraction].allSatisfy({ (0...limit).contains($0) })
    else { return nil }
    return ((hours * 60 + minutes) * 60 + whole) * 1000 + fraction
  }

  private static func plainText(_ line: String) -> String {
    line.replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
      .replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
      .replacingOccurrences(of: "&nbsp;", with: "\u{00a0}")
      .replacingOccurrences(of: "&lrm;", with: "\u{200e}")
      .replacingOccurrences(of: "&rlm;", with: "\u{200f}")
      .replacingOccurrences(of: "&amp;", with: "&")
  }

  // MARK: - Samples

  struct Sample {
    let duration: Int
    let data: Data
  }

  /// Samples follow each other without gaps: an empty one covers the time between cues and
  /// after the last one, which would otherwise stay on screen. Cues that overlap are shown
  /// together.
  static func makeSamples(_ cues: [Cue], until end: Int) -> [Sample] {
    // As in a composition, nothing is shown after the end of the movie
    let cues =
      end == 0
      ? cues
      : cues.filter { $0.start < end }
        .map { Cue(start: $0.start, end: min($0.end, end), text: $0.text) }
    let edges = Set([0, end] + cues.flatMap { [$0.start, $0.end] }).sorted()
    var next = 0
    var shown: [Cue] = []
    return zip(edges, edges.dropFirst()).map { start, end in
      shown.removeAll { $0.end <= start }
      while next < cues.count, cues[next].start <= start {
        shown.append(cues[next])
        next += 1
      }
      let text = shown.map(\.text).joined(separator: "\n")
      var bytes = Data(text.utf8)
      if bytes.count > Int(UInt16.max) { bytes = Data() }
      return Sample(duration: end - start, data: uint16(UInt16(bytes.count)) + bytes)
    }
  }

  // MARK: - Boxes

  private static func makeTrak(
    _ track: Track, samples: [Sample], id: UInt32, chunkOffset: Int64, movieTimescale: Int,
    width: Int, height: Int, isFirst: Bool
  ) -> Data {
    let duration = samples.reduce(0) { $0 + $1.duration }
    let movieDuration = UInt32(min(Double(duration) / 1000 * Double(movieTimescale), Double(UInt32.max)))
    let subtitleHeight = max(height / 6, 1)

    // enabled (first only), in movie, in preview
    var tkhd = fullBoxHeader(flags: isFirst ? 7 : 6) + zeros(8) + uint32(id) + zeros(4)
    tkhd += uint32(movieDuration) + zeros(8) + uint16(0) + uint16(subtitleAlternateGroup) + zeros(4)
    tkhd += matrix(translateY: height - subtitleHeight)
    tkhd += uint32(UInt32(width) << 16) + uint32(UInt32(subtitleHeight) << 16)

    let mdhd =
      fullBoxHeader() + zeros(8) + uint32(1000) + uint32(UInt32(clamping: duration))
      + uint16(packedLanguage(track.language)) + zeros(2)
    let hdlr = fullBoxHeader() + zeros(4) + fourCC("sbtl") + zeros(12) + Data("SubtitleHandler\0".utf8)
    let dref = fullBoxHeader() + uint32(1) + box("url ", fullBoxHeader(flags: 1))

    var entry = zeros(6) + uint16(1)
    entry += uint32(0) + Data([1, 0xff]) + zeros(4)  // display flags, centered, bottom, background
    entry += uint16(0) + uint16(0) + uint16(UInt16(clamping: subtitleHeight)) + uint16(UInt16(clamping: width))
    entry += uint16(0) + uint16(0) + uint16(1) + Data([0, UInt8(clamping: max(subtitleHeight / 3, 12))])
    entry += Data([255, 255, 255, 255])
    entry += box("ftab", uint16(1) + uint16(1) + Data([10]) + Data("Sans-Serif".utf8))
    let stsd = fullBoxHeader() + uint32(1) + box("tx3g", entry)

    var stts = fullBoxHeader() + uint32(UInt32(samples.count))
    var stsz = fullBoxHeader() + uint32(0) + uint32(UInt32(samples.count))
    for sample in samples {
      stts += uint32(1) + uint32(UInt32(clamping: sample.duration))
      stsz += uint32(UInt32(sample.data.count))
    }
    let stsc = fullBoxHeader() + uint32(1) + uint32(1) + uint32(UInt32(samples.count)) + uint32(1)
    let co64 = fullBoxHeader() + uint32(1) + uint64(UInt64(chunkOffset))

    let stbl =
      box("stsd", stsd) + box("stts", stts) + box("stsc", stsc) + box("stsz", stsz)
      + box("co64", co64)
    let minf = box("nmhd", fullBoxHeader()) + box("dinf", box("dref", dref)) + box("stbl", stbl)
    let mdia =
      box("mdhd", mdhd) + box("hdlr", hdlr)
      + box("elng", fullBoxHeader() + Data(track.language.utf8) + Data([0])) + box("minf", minf)
    // In the language "und": AVFoundation shows a title only if its language suits the user
    let udta = box(
      "titl", fullBoxHeader() + uint16(packedLanguage("und")) + Data(track.label.utf8) + Data([0]))
    return box("trak", box("tkhd", tkhd) + box("mdia", mdia) + box("udta", udta))
  }

  private static let subtitleAlternateGroup: UInt16 = 0x7273

  private static func packedLanguage(_ language: String) -> UInt16 {
    let primary = language.split(separator: "-").first.map { $0.lowercased() } ?? ""
    // A two-letter code has no place here; `elng` carries the full tag
    let code = primary.count == 3 ? primary : "und"
    let letters = code.unicodeScalars.map { Int($0.value) - 0x60 }
    guard letters.count == 3, letters.allSatisfy({ (1...26).contains($0) }) else {
      return packedLanguage("und")
    }
    return UInt16(letters[0] << 10 | letters[1] << 5 | letters[2])
  }

  private static func trackID(_ trak: Data) -> UInt32? {
    guard let tkhd = child("tkhd", of: trak) else { return nil }
    let start = boxHeader(tkhd, 0)!.headerSize
    guard start < tkhd.count else { return nil }
    let offset = start + (tkhd[start] == 1 ? 20 : 12)
    return offset + 4 <= tkhd.count ? readUInt32(tkhd, offset) : nil
  }

  private static func videoSize(_ children: [(type: String, data: Data)]) -> (width: Int, height: Int)? {
    for trak in children where trak.type == "trak" {
      guard let tkhd = child("tkhd", of: trak.data), tkhd.count >= 8 else { continue }
      let width = Int(readUInt32(tkhd, tkhd.count - 8) >> 16)
      let height = Int(readUInt32(tkhd, tkhd.count - 4) >> 16)
      if width > 0, height > 0 { return (width, height) }
    }
    return nil
  }

  private static func child(_ type: String, of parent: Data) -> Data? {
    guard let header = boxHeader(parent, 0) else { return nil }
    var position = header.headerSize
    while position + 8 <= parent.count {
      guard let box = boxHeader(parent, position), box.size >= box.headerSize,
        position + box.size <= parent.count
      else { return nil }
      if box.type == type { return parent.subdata(in: position..<(position + box.size)) }
      position += box.size
    }
    return nil
  }

  // Far above any file, and small enough for the sums
  private static let maxBoxSize: UInt64 = 1 << 48

  /// `size` is 0 for a box that reaches to the end of the file.
  static func boxHeader(_ data: Data, _ offset: Int) -> (type: String, size: Int, headerSize: Int)? {
    guard offset + 8 <= data.count else { return nil }
    let size = Int(readUInt32(data, offset))
    let type = String(decoding: data.subdata(in: (offset + 4)..<(offset + 8)), as: UTF8.self)
    if size == 1 {
      guard offset + 16 <= data.count else { return nil }
      let large = readUInt64(data, offset + 8)
      guard large <= maxBoxSize else { return nil }
      return (type, Int(large), 16)
    }
    return (type, size, 8)
  }

  private static func box(_ type: String, _ body: Data) -> Data {
    uint32(UInt32(body.count + 8)) + fourCC(type) + body
  }

  private static func fullBoxHeader(flags: UInt32 = 0) -> Data { uint32(flags) }
  private static func fourCC(_ type: String) -> Data { Data(type.utf8) }
  private static func zeros(_ count: Int) -> Data { Data(count: count) }
  private static func uint16(_ value: UInt16) -> Data { withUnsafeBytes(of: value.bigEndian) { Data($0) } }
  private static func uint32(_ value: UInt32) -> Data { withUnsafeBytes(of: value.bigEndian) { Data($0) } }
  private static func uint64(_ value: UInt64) -> Data { withUnsafeBytes(of: value.bigEndian) { Data($0) } }

  private static func matrix(translateY: Int) -> Data {
    uint32(0x10000) + zeros(12) + uint32(0x10000) + zeros(4) + zeros(4)
      + uint32(UInt32(max(translateY, 0)) << 16) + uint32(0x4000_0000)
  }

  private static func readUInt64(_ data: Data, _ offset: Int) -> UInt64 {
    UInt64(readUInt32(data, offset)) << 32 | UInt64(readUInt32(data, offset + 4))
  }

  private static func readUInt32(_ data: Data, _ offset: Int) -> UInt32 {
    data.subdata(in: offset..<(offset + 4)).reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
  }
}
