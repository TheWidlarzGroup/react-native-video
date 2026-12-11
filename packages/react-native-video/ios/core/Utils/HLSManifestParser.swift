import AVFoundation
import Foundation
import NitroModules

class HLSManifestParser {

  /// The extension of the file at `url`, in lower case. Unlike `pathExtension` also of a name that
  /// is nothing but an extension: a packager can serve `video.ism/.m3u8` (#5432).
  static func fileExtension(of url: URL) -> String {
    let name = url.lastPathComponent
    if name.hasPrefix("."), !name.dropFirst().contains(".") {
      return name.dropFirst().lowercased()
    }
    return url.pathExtension.lowercased()
  }

  static func isPlaylist(_ url: URL) -> Bool {
    return fileExtension(of: url) == "m3u8"
  }

  /// Downloads a manifest. `url` in the result is where it came from, after redirects: the
  /// addresses in it are relative to that one.
  static func downloadManifest(from url: URL, headers: [String: String] = [:]) async throws
    -> (content: String, url: URL)
  {
    let (data, response) = try await URLSession.shared.data(
      for: URLRequest(url: url, headers: headers))

    guard let httpResponse = response as? HTTPURLResponse,
      200...299 ~= httpResponse.statusCode
    else {
      throw SourceError.invalidUri(uri: url.absoluteString).error()
    }

    guard let manifestContent = String(data: data, encoding: .utf8) else {
      throw SourceError.invalidUri(uri: url.absoluteString).error()
    }

    return (manifestContent, httpResponse.url ?? url)
  }

  /// `uri` from a manifest as an absolute URL. `baseURL` is the URL of the manifest itself, after
  /// redirects, with its file name and query: the query of `uri` is kept, the one of the manifest
  /// is not, and `/path` starts at the host. A `uri` with its own scheme (`skd:` of a key) stays
  /// as it is.
  private static func absoluteURL(_ uri: String, baseURL: URL) -> String {
    if uri.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression) != nil {
      return uri
    }
    // Before iOS 17 `URL(string:)` gives nil for a character that should have been encoded.
    let url =
      URL(string: uri, relativeTo: baseURL)
      ?? uri.addingPercentEncoding(
        withAllowedCharacters: .urlFragmentAllowed.union(CharacterSet(charactersIn: "%#"))
      ).flatMap { URL(string: $0, relativeTo: baseURL) }
    return url?.absoluteString ?? uri
  }

  /// Converts relative URLs in a manifest line to absolute URLs. `baseURL` is the manifest's URL.
  static func convertRelativeURLsToAbsolute(line: String, baseURL: URL) -> String {
    let trimmedLine = line.trimmingCharacters(in: .whitespaces)

    if trimmedLine.isEmpty {
      return line
    }

    if trimmedLine.hasPrefix("#") {
      if trimmedLine.contains("URI=") {
        return convertURIParametersToAbsolute(line: line, baseURL: baseURL)
      }
      return line
    }

    if !trimmedLine.hasPrefix("http://") && !trimmedLine.hasPrefix("https://") {
      return absoluteURL(trimmedLine, baseURL: baseURL)
    }

    return line
  }

  /// Converts URI parameters in manifest lines to absolute URLs
  static func convertURIParametersToAbsolute(line: String, baseURL: URL) -> String {
    var modifiedLine = line
    let uriPattern = #"URI="([^"]+)""#

    guard let regex = try? NSRegularExpression(pattern: uriPattern, options: [])
    else {
      return line
    }

    let nsLine = line as NSString
    let matches = regex.matches(
      in: line,
      options: [],
      range: NSRange(location: 0, length: nsLine.length)
    )

    for match in matches.reversed() {
      if match.numberOfRanges >= 2 {
        let uriRange = match.range(at: 1)
        let uri = nsLine.substring(with: uriRange)

        if !uri.hasPrefix("http://") && !uri.hasPrefix("https://") {
          let fullRange = match.range(at: 0)
          let replacement = "URI=\"\(absoluteURL(uri, baseURL: baseURL))\""
          modifiedLine = (modifiedLine as NSString).replacingCharacters(
            in: fullRange,
            with: replacement
          )
        }
      }
    }

    return modifiedLine
  }

  /// Parses M3U8 manifest content and returns parsed information
  ///
  /// `baseURL` is the URL the manifest itself was fetched from; when given, each
  /// variant's URI (the line that follows its `#EXT-X-STREAM-INF`) is resolved
  /// against it so callers get absolute rendition URLs. Passing `nil` keeps the
  /// URI exactly as the manifest spelled it.
  static func parseM3U8Manifest(_ content: String, baseURL: URL? = nil) throws -> HLSManifestInfo {
    let lines = content.components(separatedBy: .newlines)
    var info = HLSManifestInfo()

    // Set while walking the lines: an `#EXT-X-STREAM-INF` tag declares a variant
    // whose URI is the *next* non-blank, non-comment line, so the parsed
    // attributes have to be held until that line is reached.
    var pendingStreamIndex: Int?

    for line in lines {
      let trimmedLine = line.trimmingCharacters(in: .whitespaces)

      if trimmedLine.hasPrefix("#EXTM3U") {
        info.isValid = true
      }

      // Parse version
      if trimmedLine.hasPrefix("#EXT-X-VERSION:") {
        let versionString = String(trimmedLine.dropFirst("#EXT-X-VERSION:".count))
        info.version = Int(versionString)
      }

      // Parse stream info for resolution
      if trimmedLine.hasPrefix("#EXT-X-STREAM-INF:") {
        let streamInfo = parseStreamInf(trimmedLine)
        info.streams.append(streamInfo)
        pendingStreamIndex = info.streams.count - 1
        continue
      }

      guard let index = pendingStreamIndex else { continue }

      // Blank lines and any other tag between the STREAM-INF and its URI are
      // skipped rather than mistaken for the URI.
      if trimmedLine.isEmpty || trimmedLine.hasPrefix("#") { continue }

      if let baseURL {
        info.streams[index].uri = URL(string: trimmedLine, relativeTo: baseURL)?.absoluteURL
          ?? URL(string: trimmedLine)
      } else {
        info.streams[index].uri = URL(string: trimmedLine)
      }
      pendingStreamIndex = nil
    }

    if !info.isValid {
      throw SourceError.invalidUri(uri: "Invalid M3U8 format").error()
    }

    return info
  }

  /// Splits an HLS attribute list on commas that are not inside a quoted string.
  ///
  /// Needed because attribute *values* legally contain commas
  /// (`CODECS="avc1.4d4020,mp4a.40.2"`), and because a naive substring search for
  /// `BANDWIDTH=` also matches inside `AVERAGE-BANDWIDTH=`.
  static func splitAttributeList(_ attributes: Substring) -> [Substring] {
    var parts: [Substring] = []
    var insideQuotes = false
    var startIndex = attributes.startIndex

    var index = attributes.startIndex
    while index < attributes.endIndex {
      let character = attributes[index]
      if character == "\"" {
        insideQuotes.toggle()
      } else if character == "," && !insideQuotes {
        parts.append(attributes[startIndex..<index])
        startIndex = attributes.index(after: index)
      }
      index = attributes.index(after: index)
    }
    parts.append(attributes[startIndex...])

    return parts
  }

  /// Parses EXT-X-STREAM-INF line to extract stream information
  private static func parseStreamInf(_ line: String) -> HLSStreamInfo {
    var streamInfo = HLSStreamInfo()

    guard let colonIndex = line.firstIndex(of: ":") else { return streamInfo }
    let attributes = line[line.index(after: colonIndex)...]

    for attribute in splitAttributeList(attributes) {
      guard let equalsIndex = attribute.firstIndex(of: "=") else { continue }
      let key = attribute[..<equalsIndex].trimmingCharacters(in: .whitespaces)
      var value = attribute[attribute.index(after: equalsIndex)...]
        .trimmingCharacters(in: .whitespaces)
      if value.hasPrefix("\"") && value.hasSuffix("\"") && value.count >= 2 {
        value = String(value.dropFirst().dropLast())
      }

      // Exact key matches only - `BANDWIDTH` and `AVERAGE-BANDWIDTH` are
      // different attributes and either may come first in the list.
      switch key {
      case "RESOLUTION":
        let components = value.components(separatedBy: "x")
        if components.count == 2 {
          streamInfo.width = Int(components[0])
          streamInfo.height = Int(components[1])
        }
      case "BANDWIDTH":
        streamInfo.bandwidth = Int(value)
      case "AVERAGE-BANDWIDTH":
        streamInfo.averageBandwidth = Int(value)
      default:
        break
      }
    }

    return streamInfo
  }
}

// MARK: - Data Structures

struct HLSManifestInfo {
  var isValid: Bool = false
  var version: Int?
  var streams: [HLSStreamInfo] = []
}

struct HLSStreamInfo {
  var width: Int?
  var height: Int?
  var bandwidth: Int?
  var averageBandwidth: Int?
  /// The variant playlist this `#EXT-X-STREAM-INF` points at, resolved against
  /// the master playlist's URL when `parseM3U8Manifest` was given one.
  var uri: URL?
}

extension URLRequest {
  init(url: URL, headers: [String: String]) {
    self.init(url: url)
    headers.forEach { setValue($0.value, forHTTPHeaderField: $0.key) }
  }
}
