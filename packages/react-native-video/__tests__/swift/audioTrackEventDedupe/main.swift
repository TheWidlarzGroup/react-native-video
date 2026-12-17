// Compiled together with ios/core/Utils/AudioTrackEventDedupe.swift by
// __tests__/audioTrackEventDedupe.test.ts, which reads the printed lines: "ok <name>" for
// each check that passed, "FAIL <name>" for one that did not, then "all passed" or "<n> failed".
// Swift standard library only, so it builds without Foundation on any platform.

var failures = 0
func check(_ condition: Bool, _ name: String) {
  if condition {
    print("ok \(name)")
  } else {
    print("FAIL \(name)")
    failures += 1
  }
}

typealias Entry = AudioTrackEventDedupe.Entry

/// One emission point firing: the snapshot as AVFoundation reports it (channels only for the
/// selected track, nil while the player holds zero or two audio tracks), through the dedupe.
func fire(
  _ dedupe: inout AudioTrackEventDedupe,
  selected: String,
  reportedChannels: Double?,
  force: Bool = false
) -> (sent: Bool, channels: Double?) {
  let entries = ["en", "es"].map { id -> Entry in
    let isSelected = id == selected
    return Entry(
      id: id,
      selected: isSelected,
      channels: dedupe.channels(
        forTrackId: id,
        selected: isSelected,
        reported: isSelected ? reportedChannels : nil
      )
    )
  }
  let sent = dedupe.shouldEmit(entries, selectedTrackId: selected, force: force)
  return (sent, entries.first { $0.selected }?.channels)
}

// smoke-audio-tracks, es -> auto (W345): the selection change, then the switch (no count),
// then the rebuffer ends (count again). One event, and it keeps the count.
do {
  var dedupe = AudioTrackEventDedupe()
  check(fire(&dedupe, selected: "en", reportedChannels: nil).sent, "first snapshot is sent")
  check(fire(&dedupe, selected: "en", reportedChannels: 2).sent, "count arriving later is sent")
  check(fire(&dedupe, selected: "es", reportedChannels: 2, force: true).sent, "selectAudioTrack es is sent")
  check(fire(&dedupe, selected: "en", reportedChannels: 2).sent, "back to en is sent")
  let mid = fire(&dedupe, selected: "en", reportedChannels: nil)
  check(!mid.sent, "count missing mid switch sends nothing")
  check(mid.channels == 2, "count missing mid switch keeps the last count")
  check(!fire(&dedupe, selected: "en", reportedChannels: 2).sent, "count back sends nothing")
}

// A real change of the count is still an event.
do {
  var dedupe = AudioTrackEventDedupe()
  _ = fire(&dedupe, selected: "en", reportedChannels: 2)
  check(fire(&dedupe, selected: "en", reportedChannels: 6).sent, "2 -> 6 channels is sent")
}

// The memory is per track and only for the selected one.
do {
  var dedupe = AudioTrackEventDedupe()
  _ = fire(&dedupe, selected: "en", reportedChannels: 2)
  let es = fire(&dedupe, selected: "es", reportedChannels: nil)
  check(es.sent, "another track is sent")
  check(es.channels == nil, "a track never measured has no count")
  check(dedupe.channels(forTrackId: "en", selected: false, reported: nil) == nil, "unselected track gets nil")
}

// A new source starts clean: same tracks, same counts, still an event; no count carried over.
do {
  var dedupe = AudioTrackEventDedupe()
  _ = fire(&dedupe, selected: "en", reportedChannels: 2)
  dedupe.reset()
  let next = fire(&dedupe, selected: "en", reportedChannels: nil)
  check(next.sent, "after reset the same tracks are sent")
  check(next.channels == nil, "after reset no count is carried over")
}

// force always sends, even when nothing changed.
do {
  var dedupe = AudioTrackEventDedupe()
  _ = fire(&dedupe, selected: "en", reportedChannels: 2)
  check(fire(&dedupe, selected: "en", reportedChannels: 2, force: true).sent, "force sends an unchanged state")
}

print(failures == 0 ? "all passed" : "\(failures) failed")
