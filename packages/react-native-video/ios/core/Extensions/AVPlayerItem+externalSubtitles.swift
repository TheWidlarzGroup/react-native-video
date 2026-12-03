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

    if let urlAsset = asset as? AVURLAsset,
      let playerItem = await ExternalSubtitlesUtils.createItemWithSubtitleTracks(
        for: urlAsset, config: config)
    {
      return playerItem
    }

    return try await ExternalSubtitlesUtils.createCompositionWithExternalSubtitles(
      for: asset, config: config)
  }

  /// `declaredType` is the stream type the app gave for a uri that does not show it; it wins
  /// over the uri's extension, as for the cache (VideoCache.canCache).
  private static func isHLS(_ url: URL, declaredType: String?) -> Bool {
    let declared = declaredType?.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) ?? ""
    return (declared.isEmpty ? url.pathExtension : declared).lowercased() == "m3u8"
  }
}
