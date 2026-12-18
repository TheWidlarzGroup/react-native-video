import AVFoundation

extension AVAsset {
  func getAssetInformation(headers: [String: String] = [:]) async throws -> VideoInformation {
    // Default values
    var bitrate = Double.nan
    var width = Double.nan
    var height = Double.nan
    var videoDuration: Double = -1
    var isHDR = false
    var isLive = false
    var orientation: VideoOrientation = .unknown

    // An asset that goes through the file cache has a private scheme.
    let url = (self as? AVURLAsset).map { VideoCache.originalURL(for: $0.url) }
    let fileSize: Int64
    if let url {
      fileSize = try await VideoFileHelper.getFileSize(for: url, headers: headers)
    } else {
      fileSize = -1
    }

    // Check if asset is live stream
    if duration.flags.contains(.indefinite) {
      videoDuration = -1.0
      isLive = true
    } else {
      videoDuration = CMTimeGetSeconds(duration)
      isLive = false
    }

    if let videoTrack = tracks(withMediaType: .video).first {
      let size = videoTrack.naturalSize.turned(by: videoTrack.preferredTransform)
      width = size.width
      height = size.height

      bitrate = Double(videoTrack.estimatedDataRate)

      orientation = videoTrack.orientation

      if #available(iOS 14.0, tvOS 14.0, visionOS 1.0, *) {
        isHDR = videoTrack.hasMediaCharacteristic(.containsHDRVideo)
      }
    } else if let url, url.pathExtension.lowercased() == "m3u8" {
      // For HLS streams, we cannot get video track information directly
      // So we download manifest and try to extract video information from it

      let manifestContent = try await HLSManifestParser.downloadManifest(
        from: url, headers: headers
      ).content
      let manifestInfo = try HLSManifestParser.parseM3U8Manifest(manifestContent)

      if let videoStream = manifestInfo.streams.first {
        // A variant without RESOLUTION has no size (the attribute is optional)
        width = videoStream.width.map { Double($0) } ?? .nan
        height = videoStream.height.map { Double($0) } ?? .nan
        bitrate = videoStream.bandwidth.map { Double($0) } ?? .nan
      }

      if width > 0 && height > 0 {
        if width == height {
          orientation = .square
        } else if width > height {
          orientation = .landscapeRight
        } else if width < height {
          orientation = .portrait
        } else {
          orientation = .unknown
        }
      }
    }

    return VideoInformation(
      bitrate: bitrate,
      width: width,
      height: height,
      duration: videoDuration,
      fileSize: fileSize,
      isHDR: isHDR,
      isLive: isLive,
      orientation: orientation
    )
  }
}
