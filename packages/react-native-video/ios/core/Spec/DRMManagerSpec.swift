//
//  DRMManagerSpec.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 05/08/2025.
//

import Foundation
import AVFoundation

public protocol DRMManagerSpec: AVContentKeySessionDelegate {
  /// Creates a content key request for the given asset and DRM parameters. Called again for the
  /// asset that is played when that is another one (HLS with external subtitles).
  func createContentKeyRequest(for asset: AVURLAsset, drmParams: NativeDrmParams) throws

  /// Why the last content key request failed (the license server answered 403, `getLicense`
  /// rejected, ...), or nil when the last one succeeded. When the player item then fails,
  /// the player reports this instead of AVFoundation's generic error.
  var lastKeyRequestError: Error? { get }
}

extension DRMManagerSpec {
  public var lastKeyRequestError: Error? { nil }
}
