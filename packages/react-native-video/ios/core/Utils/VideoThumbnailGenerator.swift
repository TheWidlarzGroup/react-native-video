//
//  VideoThumbnailGenerator.swift
//  ReactNativeVideo
//

import AVFoundation
import Foundation
import UIKit

/// Takes frames from an asset with `AVAssetImageGenerator` and saves them as JPEG files.
///
/// All times go to the generator in one request, so it decodes them in one pass instead of
/// seeking from scratch for each; JPEG encoding and writing run in parallel (bounded) while
/// it decodes the next frames.
enum VideoThumbnailGenerator {
  private static let jpegQuality: CGFloat = 0.8
  /// JPEG encodes and file writes running at once.
  private static let maxConcurrentWrites = 4

  typealias OnThumbnail = (VideoThumbnail, Int) -> Void

  /// The folder that holds one player's thumbnails, in the app's caches directory.
  static func directory(forPlayer id: String) -> URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("rnv-thumbnails", isDirectory: true)
      .appendingPathComponent(id, isDirectory: true)
  }

  static func removeDirectory(forPlayer id: String) {
    try? FileManager.default.removeItem(at: directory(forPlayer: id))
  }

  static func generate(
    asset: AVAsset,
    times: [Double],
    options: NativeThumbnailOptions?,
    into directory: URL,
    onThumbnailReady: OnThumbnail?
  ) async throws -> [VideoThumbnail] {
    if let invalid = times.first(where: { !$0.isFinite || $0 < 0 }) {
      throw PlayerError.thumbnailFailed(reason: "Invalid time \(invalid)").error()
    }
    if let maxWidth = options?.maxWidth, maxWidth < 1 {
      throw PlayerError.thumbnailFailed(reason: "maxWidth must be at least 1").error()
    }
    if let maxHeight = options?.maxHeight, maxHeight < 1 {
      throw PlayerError.thumbnailFailed(reason: "maxHeight must be at least 1").error()
    }
    guard !times.isEmpty else { return [] }

    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    // A zero side means "no limit" on that side; the aspect ratio is kept.
    generator.maximumSize = CGSize(
      width: options?.maxWidth ?? 0,
      height: options?.maxHeight ?? 0
    )
    if options?.exact ?? true {
      // Exact frames. Without zero tolerance the generator snaps to keyframes (every 2 s in
      // a typical stream), so 1 s would give the frame at 0 s.
      generator.requestedTimeToleranceBefore = .zero
      generator.requestedTimeToleranceAfter = .zero
    } else {
      // The nearest keyframe: no decoding up to the exact frame.
      generator.requestedTimeToleranceBefore = .positiveInfinity
      generator.requestedTimeToleranceAfter = .positiveInfinity
    }
    // With zero tolerance there is no frame before the first one or after the last one:
    // clamp every time into the video's own frames.
    let frames = try await frameRange(of: asset)
    let requested: [CMTime] = times.map { time in
      var cmTime = CMTime(seconds: time, preferredTimescale: 600)
      if let last = frames.last, cmTime > last { cmTime = last }
      if cmTime < frames.first { cmTime = frames.first }
      return cmTime
    }

    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

    if #available(iOS 16, tvOS 16, *) {
      return try await generateBatch(
        generator: generator, times: times, requested: requested, into: directory,
        onThumbnailReady: onThumbnailReady)
    }
    return try generateOneByOne(
      generator: generator, times: times, requested: requested, into: directory,
      onThumbnailReady: onThumbnailReady)
  }

  /// One `images(for:)` request for all times (duplicates decoded once); each frame is
  /// encoded and written on a bounded task group, and reported as soon as it is saved.
  @available(iOS 16, tvOS 16, *)
  private static func generateBatch(
    generator: AVAssetImageGenerator,
    times: [Double],
    requested: [CMTime],
    into directory: URL,
    onThumbnailReady: OnThumbnail?
  ) async throws -> [VideoThumbnail] {
    var indicesByTime: [CMTime: [Int]] = [:]
    var unique: [CMTime] = []
    for (index, time) in requested.enumerated() {
      if indicesByTime[time] == nil { unique.append(time) }
      indicesByTime[time, default: []].append(index)
    }

    var results = [VideoThumbnail?](repeating: nil, count: times.count)
    try await withThrowingTaskGroup(of: [(Int, VideoThumbnail)].self) { group in
      var running = 0
      for await result in generator.images(for: unique) {
        let image: CGImage
        let actual: CMTime
        do {
          image = try result.image
          actual = try result.actualTime
        } catch {
          throw thumbnailError(error)
        }
        let indices = indicesByTime[result.requestedTime] ?? []
        if running >= maxConcurrentWrites, let done = try await group.next() {
          running -= 1
          for (index, thumbnail) in done { results[index] = thumbnail }
        }
        running += 1
        group.addTask {
          let data = try jpegData(image)
          return try indices.map { index in
            let thumbnail = try write(
              data, image: image, requestedTime: times[index], actualTime: actual,
              into: directory)
            onThumbnailReady?(thumbnail, index)
            return (index, thumbnail)
          }
        }
      }
      for try await done in group {
        for (index, thumbnail) in done { results[index] = thumbnail }
      }
    }
    return try results.map { thumbnail in
      guard let thumbnail else {
        throw PlayerError.thumbnailFailed(reason: "A frame is missing").error()
      }
      return thumbnail
    }
  }

  /// Before iOS 16: one frame after the other.
  private static func generateOneByOne(
    generator: AVAssetImageGenerator,
    times: [Double],
    requested: [CMTime],
    into directory: URL,
    onThumbnailReady: OnThumbnail?
  ) throws -> [VideoThumbnail] {
    var thumbnails: [VideoThumbnail] = []
    thumbnails.reserveCapacity(times.count)
    for (index, time) in times.enumerated() {
      var actual = CMTime.invalid
      let image: CGImage
      do {
        image = try generator.copyCGImage(at: requested[index], actualTime: &actual)
      } catch {
        throw thumbnailError(error)
      }
      let thumbnail = try write(
        try jpegData(image), image: image, requestedTime: time, actualTime: actual,
        into: directory)
      onThumbnailReady?(thumbnail, index)
      thumbnails.append(thumbnail)
    }
    return thumbnails
  }

  private static func jpegData(_ image: CGImage) throws -> Data {
    guard let data = UIImage(cgImage: image).jpegData(compressionQuality: jpegQuality) else {
      throw PlayerError.thumbnailFailed(reason: "Could not encode the frame as JPEG").error()
    }
    return data
  }

  private static func write(
    _ data: Data,
    image: CGImage,
    requestedTime: Double,
    actualTime: CMTime,
    into directory: URL
  ) throws -> VideoThumbnail {
    let url = directory.appendingPathComponent("\(UUID().uuidString).jpg")
    do {
      try data.write(to: url, options: .atomic)
    } catch {
      throw PlayerError.thumbnailFailed(reason: error.localizedDescription).error()
    }
    return VideoThumbnail(
      uri: url.absoluteString,
      width: Double(image.width),
      height: Double(image.height),
      requestedTime: requestedTime,
      actualTime: actualTime.isNumeric ? actualTime.seconds : requestedTime
    )
  }

  private static func thumbnailError(_ error: Error) -> Error {
    let nsError = error as NSError
    return PlayerError.thumbnailFailed(
      reason: "\(nsError.domain) \(nsError.code): \(nsError.localizedDescription)"
    ).error()
  }

  /// The times of the first and the last frame of the video; `last` is nil when unknown.
  /// Read from the video track's segments, not from the asset's duration: the audio can be
  /// longer than the video, and the video can start after 0 (an empty first edit, or a file
  /// remuxed from MPEG-TS whose first frame is at 0.067 s).
  /// Throws when the asset has no video track to read frames from: an HLS stream exposes
  /// none, so the image generator cannot be used for it.
  private static func frameRange(of asset: AVAsset) async throws -> (first: CMTime, last: CMTime?) {
    let track: AVAssetTrack?
    if #available(iOS 15, tvOS 15, *) {
      track = try await asset.loadTracks(withMediaType: .video).first
    } else {
      track = asset.tracks(withMediaType: .video).first
    }
    guard let track else {
      throw PlayerError.thumbnailFailed(
        reason: "The source has no video track to read frames from (HLS is not supported)"
      ).error()
    }
    let minFrame: CMTime
    let segments: [AVAssetTrackSegment]
    if #available(iOS 15, tvOS 15, *) {
      (minFrame, segments) = try await track.load(.minFrameDuration, .segments)
    } else {
      minFrame = track.minFrameDuration
      segments = track.segments
    }
    var frameDuration = CMTime(value: 1, timescale: 30)
    if minFrame.isNumeric, minFrame > .zero { frameDuration = minFrame }

    let shown = segments.filter { !$0.isEmpty }.map(\.timeMapping.target)
    guard let first = shown.first?.start, let end = shown.last?.end,
      first.isNumeric, end.isNumeric
    else { return (.zero, nil) }
    return (first, CMTimeMaximum(first, CMTimeSubtract(end, frameDuration)))
  }
}
