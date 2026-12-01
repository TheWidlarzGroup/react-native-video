//
//  AudioTrackUtils.swift
//  ReactNativeVideo
//

import Foundation

/// What identifies an audio option apart from its place in one media selection group.
struct AudioOptionIdentity: Equatable {
  let language: String?
  let name: String
}

enum AudioTrackUtils {
  /// Where a picked option is in the group of another source: the same language and name, then
  /// the same language. Nil when there is none.
  static func equivalentIndex(
    of picked: AudioOptionIdentity,
    in options: [AudioOptionIdentity]
  ) -> Int? {
    if let index = options.firstIndex(of: picked) { return index }
    guard let language = picked.language else { return nil }
    return options.firstIndex { $0.language == language }
  }
}
