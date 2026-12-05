//
//  HybridVideoPlayerSource.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 23/09/2024.
//

import AVFoundation
import Foundation
import NitroModules

class HybridVideoPlayerSource: HybridVideoPlayerSourceSpec, NativeVideoPlayerSourceSpec {
  var uri: String
  var config: NativeVideoConfig

  let url: URL
  private let sourceLoader = SourceLoader()
  private let photoLibraryAssetLoader: any PhotoLibraryAssetLoading
  private var storedAsset: AVAsset?
  // One source object can be given to several players (`useVideoPlayer(other.source)`). While one
  // of them loads the asset, the others wait for that load instead of starting their own, which
  // would cancel it. Guarded by `sourceLoader`'s lock.
  private var isLoadingAsset = false
  private var assetLoadWaiters: [CheckedContinuation<Void, Never>] = []
  private var storedDrmManager: DRMManagerSpec?

  private struct PreparedAsset {
    let asset: AVAsset
    let drmManager: DRMManagerSpec?
  }

  var asset: AVAsset? {
    get { sourceLoader.withState { storedAsset } }
    set {
      let releasedAsset = sourceLoader.cancel {
        let releasedAsset = storedAsset
        storedAsset = newValue
        return releasedAsset
      }
      withExtendedLifetime(releasedAsset) {}
    }
  }

  var drmManager: DRMManagerSpec? {
    get { sourceLoader.withState { storedDrmManager } }
    set { sourceLoader.withState { storedDrmManager = newValue } }
  }

  init(
    config: NativeVideoConfig,
    photoLibraryAssetLoader: any PhotoLibraryAssetLoading = PhotoLibraryAssetLoader()
  ) throws {
    uri = config.uri
    self.config = config
    self.photoLibraryAssetLoader = photoLibraryAssetLoader

    guard let url = URL(string: uri) else {
      throw SourceError.invalidUri(uri: uri).error()
    }

    self.url = url

    super.init()

    if config.drm != nil {
      // Try to get the DRM manager. If none is registered, the plugin registry throws.
      _ = try PluginsRegistry.shared.getDrmManager(source: self)
    }
  }

  deinit {
    releaseAsset()
  }

  func getAssetInformationAsync() -> Promise<VideoInformation> {
    let promise = Promise<VideoInformation>()

    Task.detached(priority: .utility) { [weak self] in
      guard let self else {
        promise.reject(
          withError: LibraryError.deallocated(objectName: "HybridVideoPlayerSource").error())
        return
      }

      do {
        if self.url.isFileURL {
          try VideoFileHelper.validateReadPermission(for: self.url)
        }

        let asset = try await self.assetForReading()
        _ = try? await asset.load(.duration, .preferredTransform, .isPlayable) as Any
        let information = try await asset.getAssetInformation(
          headers: self.config.headers ?? [:])
        promise.resolve(withResult: information)
      } catch {
        if error is CancellationError {
          promise.reject(withError: SourceError.cancelled.error())
        } else {
          promise.reject(withError: error)
        }
      }
    }

    return promise
  }

  func initializeAsset() async throws {
    _ = try await getAsset()
  }

  func getAsset() async throws -> AVAsset {
    try await getAsset(isCurrent: { true })
  }

  func getAsset(isCurrent: @escaping () -> Bool) async throws -> AVAsset {
    while true {
      guard isCurrent() else { throw CancellationError() }

      var existingAsset: AVAsset?
      var loadInFlight = false
      let token = try sourceLoader.begin(
        if: {
          existingAsset = storedAsset
          loadInFlight = existingAsset == nil && isLoadingAsset
          return existingAsset == nil && !loadInFlight
        },
        onBegin: { isLoadingAsset = true }
      )

      if let existingAsset {
        guard isCurrent() else { throw CancellationError() }
        if config.drm != nil, !(existingAsset is AVURLAsset) {
          throw SourceError.unsupportedContentType(uri: uri).error()
        }
        return existingAsset
      }

      if loadInFlight {
        // Another player is loading this source: take its asset when it is done, or load again
        // if that load did not end with one (cancelled or failed).
        await waitForAssetLoad()
        continue
      }

      guard let token else { throw CancellationError() }
      return try await loadAsset(token: token, isCurrent: isCurrent)
    }
  }

  private func loadAsset(
    token: SourceLoader.Token,
    isCurrent: @escaping () -> Bool
  ) async throws -> AVAsset {
    defer { finishAssetLoad() }

    do {
      let prepared = try await sourceLoader.load(
        token: token,
        isCurrent: isCurrent
      ) {
        try await self.prepareAsset(
          token: token,
          isCurrent: isCurrent
        )
      }

      return try sourceLoader.commit(token) {
        storedAsset = prepared.asset
        storedDrmManager = prepared.drmManager
        return prepared.asset
      }
    } catch {
      let releasedAsset = sourceLoader.cancel(token) {
        let releasedAsset = storedAsset
        storedAsset = nil
        return releasedAsset
      }
      withExtendedLifetime(releasedAsset) {}
      if error is CancellationError {
        throw SourceError.cancelled.error()
      }
      throw error
    }
  }

  private func waitForAssetLoad() async {
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      let loadIsOver = sourceLoader.withState { () -> Bool in
        guard isLoadingAsset else { return true }
        assetLoadWaiters.append(continuation)
        return false
      }
      if loadIsOver { continuation.resume() }
    }
  }

  private func finishAssetLoad() {
    let waiters = sourceLoader.withState { () -> [CheckedContinuation<Void, Never>] in
      isLoadingAsset = false
      let waiters = assetLoadWaiters
      assetLoadWaiters = []
      return waiters
    }
    waiters.forEach { $0.resume() }
  }

  /// An asset to read information from: the loaded one, or a separate one while there is none.
  /// Not `getAsset()`: that starts a load of its own, which cancels a load in flight, so a player
  /// still loading this source would lose its load.
  private func assetForReading() async throws -> AVAsset {
    if let asset { return asset }
    return try await makeAsset()
  }

  private func makeAsset() async throws -> AVAsset {
    if url.scheme?.lowercased() == "ph" {
      return try await photoLibraryAssetLoader.loadAsset(for: uri)
    }
    if VideoCache.canCache(url: url, config: config, declaredType: config.type) {
      return VideoCache.shared.asset(for: url, headers: config.headers)
    }
    if let headers = config.headers {
      return AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
    }
    return AVURLAsset(url: url)
  }

  private func prepareAsset(
    token: SourceLoader.Token,
    isCurrent: () -> Bool
  ) async throws -> PreparedAsset {
    guard sourceLoader.isCurrent(token), isCurrent() else {
      throw CancellationError()
    }

    let asset = try await makeAsset()

    let drmManager: DRMManagerSpec?
    if let drmParams = config.drm {
      guard let urlAsset = asset as? AVURLAsset else {
        throw SourceError.unsupportedContentType(uri: uri).error()
      }

      let manager = try PluginsRegistry.shared.getDrmManager(source: self)
      guard let manager else {
        throw LibraryError.DRMPluginNotFound.error()
      }

      do {
        try manager.createContentKeyRequest(for: urlAsset, drmParams: drmParams)
      } catch {
        print("[ReactNativeVideo] Failed to create content key request for DRM: \(drmParams)")
      }
      drmManager = manager
    } else {
      drmManager = nil
    }

    _ = try? await asset.load(.duration, .preferredTransform, .isPlayable) as Any
    try Task.checkCancellation()
    guard sourceLoader.isCurrent(token), isCurrent() else {
      throw CancellationError()
    }

    return PreparedAsset(asset: asset, drmManager: drmManager)
  }

  func releaseAsset() {
    let releasedAsset = sourceLoader.cancel {
      let releasedAsset = storedAsset
      storedAsset = nil
      return releasedAsset
    }
    withExtendedLifetime(releasedAsset) {}
  }

  /// A source holds no media buffers; the player that plays it reports them. The same as
  /// on Android. Reading the asset here would also run AVFoundation on the JS thread.
  var memorySize: Int {
    0
  }
}
