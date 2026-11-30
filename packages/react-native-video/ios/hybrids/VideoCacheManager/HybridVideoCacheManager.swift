//
//  HybridVideoCacheManager.swift
//  ReactNativeVideo
//

import Foundation
import NitroModules

/// `setVideoCacheSizeAsync`, `getVideoCacheSizeAsync`, `clearVideoCacheAsync` and
/// `removeFromVideoCacheAsync` from JS. The work runs on a serial background queue: it waits for
/// the cache lock and reads the disk, so it never runs on the JS or the main thread.
class HybridVideoCacheManager: HybridVideoCacheManagerSpec {
  private static let queue = DispatchQueue(label: "com.twg.video.cache.manager", qos: .utility)

  private func run<T>(_ work: @escaping () -> T) -> Promise<T> {
    let promise = Promise<T>()
    Self.queue.async { promise.resolve(withResult: work()) }
    return promise
  }

  func setMaxSize(bytes: Double) throws -> Promise<Void> {
    // JS checks the value; anything that still is not a finite number keeps the limit as it is.
    guard bytes.isFinite else { return run {} }
    let limit = bytes >= Double(Int64.max) ? Int64.max : Int64(max(0, bytes))
    // Set here and not on the queue: a player created right after the call must not trim the
    // cache to the old limit first.
    VideoCache.shared.maxSize = limit
    return run { VideoCache.shared.trim() }
  }

  func getSize() throws -> Promise<Double> {
    return run { Double(VideoCache.shared.size()) }
  }

  func clear() throws -> Promise<Void> {
    return run { VideoCache.shared.clear() }
  }

  func remove(uri: String, headers: [String: String]?) throws -> Promise<Bool> {
    // The same URL the player's source makes from the uri, so the key is the same.
    guard let url = URL(string: uri) else { return run { false } }
    return run { VideoCache.shared.remove(url: url, headers: headers) }
  }
}
