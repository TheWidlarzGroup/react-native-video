//
//  AVAssetTrack+orientation.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 23/01/2025.
//

import AVFoundation

extension CGSize {
  /// The size of a video track of this size once it is turned by its `preferredTransform`.
  /// `CGSize.applying` would keep the sign of a side that points back: -360x640 for 90 degrees.
  func turned(by transform: CGAffineTransform) -> CGSize {
    return CGRect(origin: .zero, size: self).applying(transform).size
  }
}

extension AVAssetTrack {
  var orientation: VideoOrientation {
    let transform = preferredTransform
    let size = naturalSize.turned(by: transform)
    
    // Check if video is square
    if size.width == size.height {
      return .square
    }
    
    // Check if video is portrait or landscape
    let isNaturalSizePortrait = size.width < size.height
    
    // Calculate video rotation
    let angle = atan2(Double(transform.b), Double(transform.a))
    let degrees = angle * 180 / .pi
    let rotation = degrees < 0 ? degrees + 360 : degrees
    
    switch rotation {
    case 0:
      return isNaturalSizePortrait ? .portrait : .landscapeRight
    case 90, -270:
      return .portrait
    case 180, -180:
      return isNaturalSizePortrait ? .portraitUpsideDown : .landscapeLeft
    case 270, -90:
      return .portraitUpsideDown
    default:
      return isNaturalSizePortrait ? .portrait : .landscape
    }
  }
}

extension VideoOrientation {
  /// The orientation of a video of this size that is not turned.
  init(size: CGSize) {
    if size.width <= 0 || size.height <= 0 {
      self = .unknown
    } else if size.width == size.height {
      self = .square
    } else {
      self = size.width > size.height ? .landscapeRight : .portrait
    }
  }
}
