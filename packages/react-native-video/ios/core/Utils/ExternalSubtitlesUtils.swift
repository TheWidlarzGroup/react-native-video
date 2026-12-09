import AVFoundation
import ObjectiveC

private var HLSSubtitleInjectorAssociatedKey: UInt8 = 0
private var SideloadedTextTracksAssociatedKey: UInt8 = 0

/// External subtitles added to a composition (non-HLS sources). A composition has no legible
/// media selection group, so these are listed and switched through the item's tracks.
final class SideloadedTextTracks {
  struct Track {
    let trackID: CMPersistentTrackID
    let label: String
    let language: String
  }

  let tracks: [Track]
  var selectedIndex: Int?
  // The composition reads the tracks from these files while the item plays
  private let files: DownloadedSubtitleFiles

  init(tracks: [Track], files: DownloadedSubtitleFiles) {
    self.tracks = tracks
    self.selectedIndex = tracks.isEmpty ? nil : 0
    self.files = files
  }

  func apply(to item: AVPlayerItem) {
    for (index, track) in tracks.enumerated() {
      item.tracks.first { $0.assetTrack?.trackID == track.trackID }?.isEnabled =
        index == selectedIndex
    }
  }
}

/// Local copies of remote subtitle files, deleted when nothing holds them any more: with the
/// item, or at the end of a composition that failed or was cancelled.
final class DownloadedSubtitleFiles {
  private var urls: [URL] = []

  /// AVURLAsset reads a remote file in byte ranges and fails ("Operation Stopped") on a host
  /// that ignores Range requests, so the file is downloaded first, as HLSSubtitleInjector does,
  /// and AVFoundation reads the local copy.
  func download(_ url: URL, headers: [String: String]) async throws -> URL {
    let (data, response) = try await URLSession.shared.data(
      for: URLRequest(url: url, headers: headers))
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard 200...299 ~= status else {
      throw SourceError.invalidUri(uri: "Subtitle request failed with status \(status)").error()
    }
    // The extension tells AVFoundation that the file is WebVTT
    let file = FileManager.default.temporaryDirectory
      .appendingPathComponent("rnv-subtitle-\(UUID().uuidString).vtt")
    try data.write(to: file)
    urls.append(file)
    return file
  }

  deinit {
    for url in urls {
      try? FileManager.default.removeItem(at: url)
    }
  }
}

extension AVPlayerItem {
  // An associated object, not AVPlayerItem state: set where the item is built, off the main actor
  nonisolated var sideloadedTextTracks: SideloadedTextTracks? {
    get {
      objc_getAssociatedObject(self, &SideloadedTextTracksAssociatedKey) as? SideloadedTextTracks
    }
    set {
      objc_setAssociatedObject(
        self,
        &SideloadedTextTracksAssociatedKey,
        newValue,
        .OBJC_ASSOCIATION_RETAIN_NONATOMIC
      )
    }
  }
}

enum ExternalSubtitlesUtils {
  static func isSubtitleTypeSupported(subtitle: NativeExternalSubtitle) -> Bool {
    if subtitle.type == .vtt {
      return true
    }

    if let url = URL(string: subtitle.uri), url.pathExtension == "vtt" {
      return true
    }

    print("[ReactNativeVideo] Unsupported external subtitle. Expected VTT. uri: \(subtitle.uri)")
    return false
  }

  /// The file with the subtitles as tracks of its own, which the native controls list; `nil` when
  /// that is not possible (see `MP4SubtitleLoader`). Then the composition below is used.
  static func createItemWithSubtitleTracks(
    for asset: AVURLAsset,
    config: NativeVideoConfig
  ) async -> AVPlayerItem? {
    guard config.drm == nil else { return nil }
    let headers = config.headers ?? [:]
    let url = asset.url
    var subtitles: [MP4SubtitleLoader.Subtitle] = []
    for subtitle in config.externalSubtitles ?? [] where isSubtitleTypeSupported(subtitle: subtitle) {
      guard let subtitleURL = URL(string: subtitle.uri) else { return nil }
      subtitles.append(
        .init(url: subtitleURL, label: subtitle.label, language: subtitle.language))
    }

    guard
      let muxedAsset = await MP4SubtitleLoader.makeAsset(
        url: url, headers: headers, subtitles: subtitles),
      let group = try? await muxedAsset.loadMediaSelectionGroup(for: .legible)
    else { return nil }
    // The file may have subtitles of the same name; the ones added to it come last
    let label = subtitles.first?.label
    let sameLabel = group.options.filter {
      $0.mediaType == .text && MP4SubtitleLoader.title(of: $0) == label
    }
    guard let first = sameLabel.suffix(subtitles.filter { $0.label == label }.count).first
    else { return nil }

    let playerItem = AVPlayerItem(asset: muxedAsset)
    // The composition shows the first external subtitle as well
    await playerItem.select(first, in: group)
    MP4SubtitleLoader.waitOutFailures(of: muxedAsset)
    return playerItem
  }

  static func createCompositionWithExternalSubtitles(
    for asset: AVAsset,
    config: NativeVideoConfig
  ) async throws -> AVPlayerItem {
    let supportedSubtitles = (config.externalSubtitles ?? []).filter { subtitle in
      isSubtitleTypeSupported(subtitle: subtitle)
    }

    // The source's headers (e.g. auth cookies) also for its subtitles
    let headers = config.headers ?? [:]
    let subtitles: [(NativeExternalSubtitle, URL)] = try supportedSubtitles.map { subtitle in
      guard let url = URL(string: subtitle.uri) else {
        throw PlayerError.invalidTrackUrl(url: subtitle.uri).error()
      }
      return (subtitle, url)
    }
    let downloadedFiles = DownloadedSubtitleFiles()

    let mainDuration = try await asset.load(.duration)

    let composition = AVMutableComposition()

    let tracks = try await asset.load(.tracks)
    for track in tracks {
      guard let compTrack = composition.addMutableTrack(
        withMediaType: track.mediaType,
        preferredTrackID: kCMPersistentTrackID_Invalid
      ) else { continue }

      do {
        try compTrack.insertTimeRange(
          CMTimeRange(start: .zero, duration: mainDuration),
          of: track,
          at: .zero
        )
      } catch {
        print("[ReactNativeVideo] Error inserting main track \(track.mediaType.rawValue): \(error.localizedDescription)")
      }
    }

    var sideloaded: [SideloadedTextTracks.Track] = []

    for (subtitle, url) in subtitles {
      // A subtitle file that can't be loaded (404, server down, not WebVTT) doesn't block
      // the video: it plays without that track, which is then missing from
      // getAvailableTextTracks().
      let track: AVAssetTrack?
      // Held until the track is inserted: an AVAssetTrack does not keep its asset alive
      var subtitleAsset: AVURLAsset?
      do {
        try Task.checkCancellation()
        var assetURL = url
        if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
          assetURL = try await downloadedFiles.download(url, headers: headers)
        }
        let asset = AVURLAsset(url: assetURL)
        subtitleAsset = asset
        track = try await asset.loadTracks(withMediaType: .text).first
      } catch is CancellationError {
        throw CancellationError()
      } catch {
        // A cancelled download fails with URLError.cancelled
        try Task.checkCancellation()
        print("[ReactNativeVideo] Skipping external subtitle \(subtitle.uri): \(error.localizedDescription)")
        continue
      }

      guard let track else {
        print("[ReactNativeVideo] Skipping external subtitle \(subtitle.uri): no text track in the file")
        continue
      }

      guard let compSubtitleTrack = composition.addMutableTrack(
        withMediaType: track.mediaType,
        preferredTrackID: kCMPersistentTrackID_Invalid
      ) else { continue }

      do {
        let trackRange = try await track.load(.timeRange)
        let effectiveDuration = CMTimeMinimum(trackRange.duration, mainDuration)
        try compSubtitleTrack.insertTimeRange(
          CMTimeRange(start: .zero, duration: effectiveDuration),
          of: track,
          at: .zero
        )

        compSubtitleTrack.languageCode = subtitle.language
        compSubtitleTrack.isEnabled = true
        sideloaded.append(
          .init(
            trackID: compSubtitleTrack.trackID,
            label: subtitle.label,
            language: subtitle.language
          )
        )
        withExtendedLifetime(subtitleAsset) {}
      } catch {
        print("[ReactNativeVideo] Error inserting subtitle track: \(error.localizedDescription)")
        continue
      }
    }

    let playerItem = await AVPlayerItem(asset: composition)
    if !sideloaded.isEmpty {
      playerItem.sideloadedTextTracks = SideloadedTextTracks(tracks: sideloaded, files: downloadedFiles)
    }
    return playerItem
  }

  static func modifyStreamManifestWithExternalSubtitles(
    for asset: AVURLAsset,
    config: NativeVideoConfig
  ) async throws -> AVPlayerItem {
    guard let externalSubtitles = config.externalSubtitles,
      !externalSubtitles.isEmpty
    else {
      return AVPlayerItem(asset: asset)
    }

    let supportedSubtitles = externalSubtitles.filter { subtitle in
      isSubtitleTypeSupported(subtitle: subtitle)
    }

    guard !supportedSubtitles.isEmpty else {
      return AVPlayerItem(asset: asset)
    }

    let subtitleInjector = HLSSubtitleInjector(
      manifestUrl: asset.url,
      externalSubtitles: supportedSubtitles,
      headers: config.headers ?? [:]
    )
    let modifiedAsset = subtitleInjector.createModifiedAsset()
    let playerItem = AVPlayerItem(asset: modifiedAsset)

    objc_setAssociatedObject(
      playerItem,
      &HLSSubtitleInjectorAssociatedKey,
      subtitleInjector,
      .OBJC_ASSOCIATION_RETAIN_NONATOMIC
    )

    return playerItem
  }
}
