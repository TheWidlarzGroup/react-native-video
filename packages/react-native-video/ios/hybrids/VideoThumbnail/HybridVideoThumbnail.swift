//
//  HybridVideoThumbnail.swift
//  ReactNativeVideo
//

import Foundation
import NitroModules

/// A frame of the video, held in memory as encoded JPEG bytes. Nothing is written to disk
/// unless JS asks for it; `dispose()` drops the bytes at once.
final class HybridVideoThumbnail: HybridVideoThumbnailSpec, @unchecked Sendable {
  let width: Double
  let height: Double
  let requestedTime: Double
  let actualTime: Double

  private let lock = NSLock()
  private var jpeg: Data?

  init(jpeg: Data, width: Double, height: Double, requestedTime: Double, actualTime: Double) {
    self.jpeg = jpeg
    self.width = width
    self.height = height
    self.requestedTime = requestedTime
    self.actualTime = actualTime
    super.init()
  }

  var memorySize: Int {
    lock.lock()
    defer { lock.unlock() }
    return jpeg?.count ?? 0
  }

  func dispose() {
    lock.lock()
    jpeg = nil
    lock.unlock()
  }

  /// The bytes, or a clear error once the thumbnail is disposed.
  private func data() throws -> Data {
    lock.lock()
    defer { lock.unlock() }
    guard let jpeg else {
      throw RuntimeError.error(
        withMessage: "This VideoThumbnail was disposed; its image is no longer available.")
    }
    return jpeg
  }

  func getFileData() throws -> ArrayBuffer {
    return try ArrayBuffer.copy(data: try data())
  }

  func getFileDataAsync() throws -> Promise<ArrayBuffer> {
    let jpeg = try data()
    return Promise.async(.utility) {
      try ArrayBuffer.copy(data: jpeg)
    }
  }

  func saveToFileAsync(path: String) throws -> Promise<Void> {
    let jpeg = try data()
    return Promise.async(.utility) {
      try Self.write(jpeg, toPath: path)
    }
  }

  func saveToTemporaryFileAsync() throws -> Promise<String> {
    let jpeg = try data()
    return Promise.async(.utility) {
      let url = FileManager.default.temporaryDirectory
        .appendingPathComponent("rnv-thumbnail-\(UUID().uuidString).jpg")
      try Self.write(jpeg, toPath: url.path)
      return url.path
    }
  }

  func toDataUri() throws -> String {
    return "data:image/jpeg;base64," + (try data()).base64EncodedString()
  }

  /// Writes to a new file: an existing file is not replaced.
  private static func write(_ jpeg: Data, toPath path: String) throws {
    if path.hasPrefix("file://") {
      throw RuntimeError.error(
        withMessage: "saveToFileAsync takes a filesystem path, not a file:// URL: \(path)")
    }
    if FileManager.default.fileExists(atPath: path) {
      throw RuntimeError.error(withMessage: "A file already exists at \(path)")
    }
    do {
      try jpeg.write(to: URL(fileURLWithPath: path), options: .withoutOverwriting)
    } catch {
      throw RuntimeError.error(
        withMessage: "Could not save the thumbnail to \(path): \(error.localizedDescription)")
    }
  }
}
