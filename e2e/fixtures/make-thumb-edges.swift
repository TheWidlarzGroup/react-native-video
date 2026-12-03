import AVFoundation
// Thumbnail edge-case fixtures (macOS): swift make-thumb-edges.swift media/short.mp4 media/thumb-edges
// Makes two clips from short.mp4 (8 s video + 8 s audio):
//  longaudio.mp4: video 0-4 s, audio 0-8 s (the audio outlasts the video)
//  latevideo.mp4: video starts at 0.5 s (empty edit before it), audio 0-4.5 s
let src = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
let out = CommandLine.arguments[2]
let sem = DispatchSemaphore(value: 0)
Task {
  let v = try await src.loadTracks(withMediaType: .video)[0]
  let a = try await src.loadTracks(withMediaType: .audio)[0]
  func t(_ s: Double) -> CMTime { CMTime(seconds: s, preferredTimescale: 600) }
  func export(_ c: AVMutableComposition, _ name: String) async throws {
    let url = URL(fileURLWithPath: out).appendingPathComponent(name)
    try? FileManager.default.removeItem(at: url)
    let e = AVAssetExportSession(asset: c, presetName: AVAssetExportPresetPassthrough)!
    e.outputURL = url; e.outputFileType = .mp4
    await e.export()
    print(name, e.status.rawValue, e.error?.localizedDescription ?? "ok")
  }
  do {
    let c1 = AVMutableComposition()
    let cv1 = c1.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    let ca1 = c1.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try cv1.insertTimeRange(CMTimeRange(start: .zero, duration: t(4)), of: v, at: .zero)
    try ca1.insertTimeRange(CMTimeRange(start: .zero, duration: t(8)), of: a, at: .zero)
    try await export(c1, "longaudio.mp4")

    let c2 = AVMutableComposition()
    let cv2 = c2.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    let ca2 = c2.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try cv2.insertTimeRange(CMTimeRange(start: .zero, duration: t(4)), of: v, at: t(0.5))
    try ca2.insertTimeRange(CMTimeRange(start: .zero, duration: t(4.5)), of: a, at: .zero)
    try await export(c2, "latevideo.mp4")
  } catch { print("error", error) }
  sem.signal()
}
sem.wait()
