//
//  AVPlayerItem+externalSubtitles.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 08/05/2025.
//

import AVFoundation
import Foundation

extension AVPlayerItem {
  static func withExternalSubtitles(for asset: AVAsset, config: NativeVideoConfig) async throws
    -> AVPlayerItem
  {
    if config.externalSubtitles?.isEmpty != false {
      return AVPlayerItem(asset: asset)
    }

    let supportedExternalSubtitles = config.externalSubtitles?.filter { subtitle in
      ExternalSubtitlesUtils.isSubtitleTypeSupported(subtitle: subtitle)
    }

    if supportedExternalSubtitles?.isEmpty == true {
      return AVPlayerItem(asset: asset)
    }

    if let urlAsset = asset as? AVURLAsset, await isHLS(urlAsset, declaredType: config.type) {
      return try await ExternalSubtitlesUtils.modifyStreamManifestWithExternalSubtitles(
        for: urlAsset, config: config)
    }

    return try await ExternalSubtitlesUtils.createCompositionWithExternalSubtitles(
      for: asset, config: config)
  }

  /// Whether the stream is HLS. A type the app declared wins, as for the cache
  /// (VideoCache.canCache). Without one the address decides, also a name that is only an extension
  /// (`video.ism/.m3u8`, #5432). An address that says nothing (`/manifest(format=m3u8-aapl)`,
  /// `/stream?id=1`) shows by having no tracks of its own: an HLS asset has none, a single file has
  /// at least one.
  private static func isHLS(_ asset: AVURLAsset, declaredType: String?) async -> Bool {
    let declared = declaredType?.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) ?? ""
    if !declared.isEmpty {
      return declared.lowercased() == "m3u8"
    }
    if HLSManifestParser.isPlaylist(asset.url) {
      return true
    }
    guard let scheme = asset.url.scheme?.lowercased(), scheme == "http" || scheme == "https",
      let tracks = try? await asset.load(.tracks)
    else {
      return false
    }
    return tracks.isEmpty
  }
}
