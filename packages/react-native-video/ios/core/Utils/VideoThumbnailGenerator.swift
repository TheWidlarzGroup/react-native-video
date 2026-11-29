//
//  VideoThumbnailGenerator.swift
//  ReactNativeVideo
//

import AVFoundation
import Foundation
import UIKit

/// Takes frames from an asset with `AVAssetImageGenerator` and saves them as JPEG files.
enum VideoThumbnailGenerator {
  private static let jpegQuality: CGFloat = 0.8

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
    into directory: URL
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
    // Exact frames. Without zero tolerance the generator snaps to keyframes (every 2 s in a
    // typical stream), so 1 s would give the frame at 0 s.
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    // A time at or past the end has no frame with zero tolerance; ask for the last frame.
    let lastFrame = try await lastFrameTime(of: asset)

    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

    var thumbnails: [VideoThumbnail] = []
    thumbnails.reserveCapacity(times.count)
    for time in times {
      try Task.checkCancellation()
      var requested = CMTime(seconds: time, preferredTimescale: 600)
      if let lastFrame, requested > lastFrame {
        requested = lastFrame
      }
      let (image, actual) = try await frame(of: generator, at: requested)
      let url = directory.appendingPathComponent("\(UUID().uuidString).jpg")
      guard let data = UIImage(cgImage: image).jpegData(compressionQuality: jpegQuality) else {
        throw PlayerError.thumbnailFailed(reason: "Could not encode the frame as JPEG").error()
      }
      do {
        try data.write(to: url, options: .atomic)
      } catch {
        throw PlayerError.thumbnailFailed(reason: error.localizedDescription).error()
      }
      thumbnails.append(
        VideoThumbnail(
          uri: url.absoluteString,
          width: Double(image.width),
          height: Double(image.height),
          requestedTime: time,
          actualTime: actual.isNumeric ? actual.seconds : time
        )
      )
    }
    return thumbnails
  }

  /// The start of the last frame (duration minus one frame), or nil when unknown.
  /// Throws when the asset has no video track to read frames from: an HLS stream exposes
  /// none, so the image generator cannot be used for it.
  private static func lastFrameTime(of asset: AVAsset) async throws -> CMTime? {
    let duration: CMTime
    let track: AVAssetTrack?
    if #available(iOS 15, tvOS 15, *) {
      duration = try await asset.load(.duration)
      track = try await asset.loadTracks(withMediaType: .video).first
    } else {
      duration = asset.duration
      track = asset.tracks(withMediaType: .video).first
    }
    guard let track else {
      throw PlayerError.thumbnailFailed(
        reason: "The source has no video track to read frames from (HLS is not supported)"
      ).error()
    }
    var frameDuration = CMTime(value: 1, timescale: 30)
    let minFrame: CMTime
    if #available(iOS 15, tvOS 15, *) {
      minFrame = try await track.load(.minFrameDuration)
    } else {
      minFrame = track.minFrameDuration
    }
    if minFrame.isNumeric, minFrame > .zero { frameDuration = minFrame }
    guard duration.isNumeric, duration > frameDuration else { return nil }
    return CMTimeSubtract(duration, frameDuration)
  }

  private static func frame(
    of generator: AVAssetImageGenerator,
    at time: CMTime
  ) async throws -> (CGImage, CMTime) {
    do {
      if #available(iOS 16, tvOS 16, *) {
        let result = try await generator.image(at: time)
        return (result.image, result.actualTime)
      }
      var actual = CMTime.invalid
      let image = try generator.copyCGImage(at: time, actualTime: &actual)
      return (image, actual)
    } catch let error as NSError {
      throw PlayerError.thumbnailFailed(
        reason: "\(error.domain) \(error.code): \(error.localizedDescription)"
      ).error()
    }
  }
}
