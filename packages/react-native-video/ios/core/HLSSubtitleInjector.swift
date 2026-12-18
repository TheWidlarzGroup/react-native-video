import AVFoundation
import Foundation
import NitroModules

class HLSSubtitleInjector: NSObject {
  private let originalManifestUrl: URL
  private let externalSubtitles: [NativeExternalSubtitle]
  // The source's headers, for every request made for it (e.g. auth cookies)
  private let headers: [String: String]
  private var modifiedManifestContent: String?
  // `url` is the one after redirects
  private var originalManifest: (content: String, url: URL)?
  // Where the stream's own timeline starts, read once from its first segment (see HLSStartTime).
  // `nil` inside means it could not be read; then the subtitles keep their own times.
  // Started when a subtitle track is first loaded, so a source whose subtitles are not shown
  // makes no extra request while it starts.
  private var streamStartTask: Task<Double?, Never>?
  private let stateLock = NSLock()
  private static let customScheme = "rnv-hls"
  private static let subtitleScheme = "rnv-hls-subtitles"
  private static let subtitleGroupID = "rnv-subs"
  // A week: longer than any stream whose subtitles come in one file
  private static let maxSubtitleDuration = 604_800.0
  // BANDWIDTH is required on a variant; the real bitrate of a bare media playlist is unknown.
  private static let wrappedVariantBandwidth = 1_000_000
  private static let resourceLoaderQueue = DispatchQueue(
    label: "com.nitro.HLSSubtitleInjector.resourceLoaderQueue",
    qos: .userInitiated
  )

  init(manifestUrl: URL, externalSubtitles: [NativeExternalSubtitle], headers: [String: String]) {
    self.originalManifestUrl = manifestUrl
    self.externalSubtitles = externalSubtitles
    self.headers = headers
    super.init()
  }

  deinit {
    streamStartTask?.cancel()
  }

  func createModifiedAsset() -> AVURLAsset {
    let customURL = createCustomURL(from: originalManifestUrl)
    let asset = AVURLAsset(url: customURL, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
    asset.resourceLoader.setDelegate(
      self,
      queue: Self.resourceLoaderQueue
    )
    return asset
  }

  private func createCustomURL(from originalURL: URL) -> URL {
    var components = URLComponents(
      url: originalURL,
      resolvingAgainstBaseURL: false
    )!
    components.scheme = Self.customScheme
    // AVFoundation plays a playlist from the resource loader only under a playlist's name. The
    // name is free to change: every address in the modified playlist is absolute.
    if originalURL.pathExtension.lowercased() != "m3u8" {
      components.percentEncodedPath += "/index.m3u8"
    }
    return components.url!
  }

  private func getModifiedManifestContent() async throws -> String {
    if let cached = modifiedManifestContent {
      return cached
    }

    let manifest = try await HLSManifestParser.downloadManifest(
      from: originalManifestUrl, headers: headers)
    stateLock.withLock { originalManifest = manifest }
    let modifiedContent = try modifyM3U8Content(
      manifest.content,
      baseURL: manifest.url,
      with: externalSubtitles
    )
    modifiedManifestContent = modifiedContent
    return modifiedContent
  }

  private func streamStart() -> Task<Double?, Never>? {
    stateLock.withLock {
      if streamStartTask == nil, let manifest = originalManifest {
        let streamHeaders = headers(forStreamAt: manifest.url)
        streamStartTask = Task {
          await HLSStartTime.firstPresentationTime(
            manifestURL: manifest.url, manifestContent: manifest.content, headers: streamHeaders)
        }
      }
      return streamStartTask
    }
  }

  /// The source's headers for a stream that may have been redirected. `Authorization` is for the
  /// source's server: URLSession drops it from a redirected request, so a request made for an
  /// address from the redirected manifest does not carry it to another server either.
  private func headers(forStreamAt url: URL) -> [String: String] {
    // URLSession gives the final URL with its scheme and host in lower case
    let source = originalManifestUrl
    if url.scheme?.lowercased() == source.scheme?.lowercased(),
      url.host?.lowercased() == source.host?.lowercased(), url.port == source.port
    {
      return headers
    }
    return headers.filter { $0.key.lowercased() != "authorization" }
  }

  private func modifyM3U8Content(
    _ originalContent: String,
    baseURL: URL,
    with externalSubtitles: [NativeExternalSubtitle]
  ) throws -> String {
    // A media playlist (segments, no variants) cannot carry subtitle renditions, so serve a
    // one-variant master playlist that points at it.
    if !originalContent.contains("#EXT-X-STREAM-INF") && originalContent.contains("#EXTINF") {
      var masterLines = ["#EXTM3U"]
      for (index, subtitle) in externalSubtitles.enumerated() {
        masterLines.append(createSubtitleTrackEntry(for: subtitle, index: index))
      }
      masterLines.append(
        "#EXT-X-STREAM-INF:BANDWIDTH=\(Self.wrappedVariantBandwidth),SUBTITLES=\"\(Self.subtitleGroupID)\""
      )
      masterLines.append(originalManifestUrl.absoluteString)
      return masterLines.joined(separator: "\n")
    }

    let lines = originalContent.components(separatedBy: .newlines)
    var modifiedLines: [String] = []
    var foundExtM3U = false
    var isAfterVersionOrM3U = false
    var hasSubtitleGroup = false

    for line in lines {
      let trimmedLine = line.trimmingCharacters(in: .whitespaces)

      if trimmedLine.hasPrefix("#EXTM3U") {
        foundExtM3U = true
        modifiedLines.append(line)
        isAfterVersionOrM3U = true
        continue
      }

      if isAfterVersionOrM3U && !hasSubtitleGroup
        && shouldInsertSubtitlesHere(line: trimmedLine)
      {
        for (index, subtitle) in externalSubtitles.enumerated() {
          let subtitleTrack = createSubtitleTrackEntry(for: subtitle, index: index)
          modifiedLines.append(subtitleTrack)
        }
        hasSubtitleGroup = true
        isAfterVersionOrM3U = false
      }

      let processedLine = HLSManifestParser.convertRelativeURLsToAbsolute(
        line: line,
        baseURL: baseURL
      )

      // Handle existing subtitle groups and stream info lines
      if trimmedLine.hasPrefix("#EXT-X-MEDIA:") && trimmedLine.contains("TYPE=SUBTITLES") {
        let modifiedMediaLine = replaceSubtitleGroupInMediaLine(processedLine)
        modifiedLines.append(modifiedMediaLine)
      } else if trimmedLine.hasPrefix("#EXT-X-STREAM-INF:") {
        let modifiedStreamLine = replaceSubtitleGroupInStreamInf(
          processedLine, hasSubtitleGroup: hasSubtitleGroup)
        modifiedLines.append(modifiedStreamLine)
      } else {
        modifiedLines.append(processedLine)
      }
    }

    if foundExtM3U && !hasSubtitleGroup {
      var finalLines: [String] = []
      var insertedSubtitles = false

      for line in modifiedLines {
        finalLines.append(line)

        if !insertedSubtitles
          && (line.hasPrefix("#EXTM3U") || line.hasPrefix("#EXT-X-VERSION"))
        {
          for (index, subtitle) in externalSubtitles.enumerated() {
            let subtitleTrack = createSubtitleTrackEntry(for: subtitle, index: index)
            finalLines.append(subtitleTrack)
          }
          insertedSubtitles = true
        }
      }

      modifiedLines = finalLines
    }

    if !foundExtM3U {
      throw SourceError.invalidUri(uri: originalManifestUrl.absoluteString)
        .error()
    }

    // Post-process: ensure every variant stream references our subtitle group if we injected it
    if hasSubtitleGroup {
      modifiedLines = modifiedLines.map { line in
        if line.hasPrefix("#EXT-X-STREAM-INF:") && !line.contains("SUBTITLES=") {
          if line.hasSuffix(",") {
            return line + "SUBTITLES=\"\(Self.subtitleGroupID)\""
          } else {
            return line + ",SUBTITLES=\"\(Self.subtitleGroupID)\""
          }
        }
        return line
      }
    }

    return modifiedLines.joined(separator: "\n")
  }

  private func shouldInsertSubtitlesHere(line: String) -> Bool {
    return line.hasPrefix("#EXT-X-STREAM-INF:")
      || line.hasPrefix("#EXT-X-I-FRAME-STREAM-INF:")
      || line.hasPrefix("#EXT-X-MEDIA:")
      || line.hasPrefix("#EXTINF:")
      || line.hasPrefix("#EXT-X-BYTERANGE:")
      || (!line.hasPrefix("#") && !line.isEmpty
        && !line.hasPrefix("#EXT-X-VERSION"))
  }

  private func replaceSubtitleGroupInMediaLine(_ line: String) -> String {
    // Find and replace GROUP-ID in subtitle media lines
    let groupIdPattern = #"GROUP-ID="[^"]*""#

    if let regex = try? NSRegularExpression(pattern: groupIdPattern, options: []) {
      let range = NSRange(location: 0, length: line.utf16.count)
      let replacement = "GROUP-ID=\"\(Self.subtitleGroupID)\""
      return regex.stringByReplacingMatches(
        in: line, options: [], range: range, withTemplate: replacement)
    }

    return line
  }

  private func replaceSubtitleGroupInStreamInf(_ line: String, hasSubtitleGroup: Bool) -> String {
    // First, handle existing SUBTITLES= references
    let subtitlesPattern = #"SUBTITLES="[^"]*""#

    var modifiedLine = line
    if let regex = try? NSRegularExpression(pattern: subtitlesPattern, options: []) {
      let range = NSRange(location: 0, length: line.utf16.count)
      let replacement = "SUBTITLES=\"\(Self.subtitleGroupID)\""
      modifiedLine = regex.stringByReplacingMatches(
        in: line, options: [], range: range, withTemplate: replacement)
    } else if hasSubtitleGroup && !line.contains("SUBTITLES=") {
      // Add subtitle group reference if we have subtitles but no existing reference
      if line.hasSuffix(",") {
        modifiedLine = line + "SUBTITLES=\"\(Self.subtitleGroupID)\""
      } else {
        modifiedLine = line + ",SUBTITLES=\"\(Self.subtitleGroupID)\""
      }
    }

    return modifiedLine
  }

  private func createSubtitleTrackEntry(for subtitle: NativeExternalSubtitle, index: Int)
    -> String
  {
    let subtitleM3U8URI = "\(Self.subtitleScheme)://\(index)/subtitle.m3u8"

    return
      "#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"\(Self.subtitleGroupID)\",NAME=\"\(subtitle.label)\",DEFAULT=NO,AUTOSELECT=NO,FORCED=NO,LANGUAGE=\"\(subtitle.language)\",URI=\"\(subtitleM3U8URI)\""
  }
}

// MARK: - AVAssetResourceLoaderDelegate

extension HLSSubtitleInjector: AVAssetResourceLoaderDelegate {
  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource loadingRequest:
      AVAssetResourceLoadingRequest
  ) -> Bool {

    guard let url = loadingRequest.request.url else {
      return false
    }

    switch url.scheme {
    case Self.customScheme:
      return handleMainManifest(url: url, loadingRequest: loadingRequest)
    case Self.subtitleScheme:
      return handleSubtitleM3U8(url: url, loadingRequest: loadingRequest)
    default:
      return false
    }
  }

  private func handleMainManifest(url: URL, loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
    // The only URL with this scheme
    guard url.path == createCustomURL(from: originalManifestUrl).path else {
      return false
    }

    Task {
      do {
        let modifiedContent = try await getModifiedManifestContent()

        guard let data = modifiedContent.data(using: .utf8) else {
          throw SourceError.invalidUri(uri: "Failed to encode manifest content")
            .error()
        }

        if let contentRequest = loadingRequest.contentInformationRequest {
          contentRequest.contentType = "application/x-mpegURL"
          contentRequest.contentLength = Int64(data.count)
          contentRequest.isByteRangeAccessSupported = true
        }

        if let dataRequest = loadingRequest.dataRequest {
          let requestedData: Data

          if dataRequest.requestedOffset > 0 || dataRequest.requestedLength > 0 {
            let offset = Int(dataRequest.requestedOffset)
            let length =
              dataRequest.requestedLength > 0
              ? min(Int(dataRequest.requestedLength), data.count - offset)
              : data.count - offset

            if offset < data.count && length > 0 {
              requestedData = data.subdata(in: offset..<(offset + length))
            } else {
              requestedData = Data()
            }
          } else {
            requestedData = data
          }

          dataRequest.respond(with: requestedData)
        }

        loadingRequest.finishLoading()
      } catch {
        loadingRequest.finishLoading(with: error)
      }
    }

    return true
  }

  private func handleSubtitleM3U8(url: URL, loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
    guard let indexString = url.host, let index = Int(indexString) else {
      return false
    }

    guard index < externalSubtitles.count else {
      return false
    }

    let subtitle = externalSubtitles[index]

    Task {
      do {
        guard let subtitleURL = URL(string: subtitle.uri) else {
          throw SourceError.invalidUri(uri: "Invalid subtitle URI: \(subtitle.uri)").error()
        }

        // Read while the subtitle file downloads
        let streamStartTask = streamStart()

        let (vttData, response) = try await URLSession.shared.data(
          for: URLRequest(url: subtitleURL, headers: headers))

        guard let httpResponse = response as? HTTPURLResponse,
          200...299 ~= httpResponse.statusCode
        else {
          throw SourceError.invalidUri(uri: "Subtitle request failed with status: \(response)")
            .error()
        }

        guard let vttString = String(data: vttData, encoding: .utf8) else {
          throw SourceError.invalidUri(uri: "Failed to decode VTT content").error()
        }

        let duration = extractDurationFromVTT(vttString)

        // HLS places a WebVTT segment without X-TIMESTAMP-MAP at MPEG-TS time 0, but AVPlayer
        // shows the stream from its first timestamp, so the cues would come that much too early.
        // The file goes in with a map to the stream's start, as a data URL: AVFoundation does not
        // take a subtitle segment from the resource loader. A file with its own map, a stream that
        // starts at 0 and one whose start could not be read keep the app's URL.
        var segmentURI = subtitle.uri
        if !vttString.contains("X-TIMESTAMP-MAP"), let start = await streamStartTask?.value,
          let mapped = HLSStartTime.webVTT(vttString, startingAt: start)
        {
          segmentURI = "data:text/vtt;base64," + Data(mapped.utf8).base64EncodedString()
        }

        let m3u8Wrapper = """
          #EXTM3U
          #EXT-X-VERSION:3
          #EXT-X-MEDIA-SEQUENCE:1
          #EXT-X-PLAYLIST-TYPE:VOD
          #EXT-X-ALLOW-CACHE:NO
          #EXT-X-TARGETDURATION:\(Int(duration))
          #EXTINF:\(String(format: "%.3f", duration)), no desc
          \(segmentURI)
          #EXT-X-ENDLIST
          """

        guard let m3u8Data = m3u8Wrapper.data(using: .utf8) else {
          throw SourceError.invalidUri(uri: "Failed to create M3U8 wrapper").error()
        }

        if let contentRequest = loadingRequest.contentInformationRequest {
          contentRequest.contentType = "application/x-mpegURL"
          contentRequest.contentLength = Int64(m3u8Data.count)
          contentRequest.isByteRangeAccessSupported = true
        }

        if let dataRequest = loadingRequest.dataRequest {
          dataRequest.respond(with: m3u8Data)
        }

        loadingRequest.finishLoading()
      } catch {
        loadingRequest.finishLoading(with: error)
      }
    }

    return true
  }

  /// The end of the last cue, for the duration of the one segment that holds the file.
  private func extractDurationFromVTT(_ vttString: String) -> Double {
    // Only the time after "-->" ends a cue; the text of a cue can hold times as well
    let cueEndPattern = #"-->[ \t]*(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)"#

    guard let regex = try? NSRegularExpression(pattern: cueEndPattern, options: []) else {
      return 60.0  // Default fallback
    }

    let matches = regex.matches(
      in: vttString,
      options: [],
      range: NSRange(location: 0, length: vttString.utf16.count)
    )
    let ends = matches.map { match in
      (1...3).reduce(0.0) { seconds, group in
        let range = Range(match.range(at: group), in: vttString)
        return seconds * 60 + (range.flatMap { Double(vttString[$0]) } ?? 0)
      }
    }

    guard let lastEnd = ends.max() else {
      return 60.0  // Default fallback
    }

    // Any number of hours is valid WebVTT, but the duration has to fit an Int
    return min(max(lastEnd, 1.0), Self.maxSubtitleDuration)
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    didCancel loadingRequest: AVAssetResourceLoadingRequest
  ) {
  }
}
