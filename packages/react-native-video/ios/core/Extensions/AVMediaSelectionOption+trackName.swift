//
//  AVMediaSelectionOption+trackName.swift
//  ReactNativeVideo
//

import AVFoundation

extension AVMediaSelectionOption {
  /// The name the stream or file gives the track (HLS `NAME`), as in v6. Without one, the name
  /// AVFoundation makes up: that of the language, in the language of the phone, which two tracks
  /// in the same language share.
  var trackName: String {
    let title = commonMetadata.first { $0.commonKey == .commonKeyTitle }?.stringValue
    guard let title, !title.isEmpty else { return displayName }
    return title
  }
}
