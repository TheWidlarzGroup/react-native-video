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

    if let urlAsset = asset as? AVURLAsset, isHLS(urlAsset.url, declaredType: config.type) {
      return try await ExternalSubtitlesUtils.modifyStreamManifestWithExternalSubtitles(
        for: urlAsset, config: config)
    }

    return try await ExternalSubtitlesUtils.createCompositionWithExternalSubtitles(
      for: asset, config: config)
  }

  /// `declaredType` is the stream type the app gave for a uri that does not show it; it wins
  /// over the uri's extension, as for the cache (VideoCache.canCache).
  private static func isHLS(_ url: URL, declaredType: String?) -> Bool {
    // A declared type wins; without one the address decides, also a name that is only an extension
    // (`video.ism/.m3u8`, #5432).
    let declared = declaredType?.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) ?? ""
    return declared.isEmpty ? HLSManifestParser.isPlaylist(url) : declared.lowercased() == "m3u8"
  }
}
