/// Decides when `onAudioTrackChange` goes out, so it fires once per real change.
///
/// The emission points (selection change, `.readyToPlay`, likely-to-keep-up) fire more often
/// than the tracks change, so an event goes out only when the signature changes: the ids,
/// which track is selected, the channel count, and the selected id.
///
/// The channel count of the selected track is read from the audio track AVFoundation has
/// loaded, and only while there is exactly one. While the player switches to another
/// rendition (for example back to automatic selection) it briefly holds zero or two, so the
/// count disappears for a few dozen milliseconds and comes back. Without a memory that gave
/// two extra events with the same selection: one without `channels`, one with it again.
/// So a missing count of the selected track is filled with the last count seen for that
/// track. Other tracks still get nil: AVFoundation describes only the one it renders.
///
/// Swift standard library only, so the tests can compile it without the app
/// (`__tests__/swift/audioTrackEventDedupe`). Main thread only.
struct AudioTrackEventDedupe {
  struct Entry: Equatable {
    let id: String
    let selected: Bool
    let channels: Double?
  }

  private var lastSignature: String?
  private var knownChannels: [String: Double] = [:]

  /// Forget everything: the next event describes a new source.
  mutating func reset() {
    lastSignature = nil
    knownChannels.removeAll()
  }

  /// The channel count to report for a track: the one AVFoundation gives, or, for the
  /// selected track while AVFoundation gives none, the last one it gave for this track.
  mutating func channels(forTrackId id: String, selected: Bool, reported: Double?) -> Double? {
    guard selected else { return reported }
    if let reported {
      knownChannels[id] = reported
      return reported
    }
    return knownChannels[id]
  }

  /// True when the event should go out (and remembers it as the last one sent).
  /// `force` is for an explicit `selectAudioTrack` call, which is always acknowledged.
  mutating func shouldEmit(_ entries: [Entry], selectedTrackId: String?, force: Bool) -> Bool {
    let signature =
      entries
      .map { entry -> String in
        let channels: String = entry.channels.map { "\($0)" } ?? "-"
        return "\(entry.id)|\(entry.selected)|\(channels)"
      }
      .joined(separator: ",") + "#" + (selectedTrackId ?? "-")

    guard force || signature != lastSignature else { return false }
    lastSignature = signature
    return true
  }
}
