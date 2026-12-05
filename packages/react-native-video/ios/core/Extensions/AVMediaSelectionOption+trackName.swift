//
//  AVMediaSelectionOption+trackName.swift
//  ReactNativeVideo
//

import AVFoundation

extension AVMediaSelectionOption {
  /// The name the stream or file gives the track (HLS `NAME`), as in v6. Without one, the name
  /// AVFoundation makes up: that of the language, in the language of the phone, which two tracks
  /// in the same language share.
  ///
  /// Closed captions often have the same `NAME` as the subtitles in their language (they are
  /// another HLS group), so they get the "CC" that AVFoundation puts in its own names.
  var trackName: String {
    let title = commonMetadata.first { $0.commonKey == .commonKeyTitle }?.stringValue
    guard let title, !title.isEmpty else { return displayName }
    guard mediaType == .closedCaption, !title.hasSuffix("CC") else { return title }
    return "\(title) CC"
  }
}
