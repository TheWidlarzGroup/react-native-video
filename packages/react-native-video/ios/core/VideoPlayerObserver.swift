//
//  VideoPlayerObserver.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 15/04/2025.
//

import Foundation
import AVFoundation

protocol VideoPlayerObserverDelegate: AnyObject {
  func onPlayedToEnd(player: AVPlayer)
  func onFailedToPlayToEnd(playerItem: AVPlayerItem, error: Error?)
  func onPlayerItemChange(player: AVPlayer, playerItem: AVPlayerItem?)
  func onPlayerItemWillChange(hasNewPlayerItem: Bool)
  func onTextTrackDataChanged(texts: [NSAttributedString])
  func onMediaSelectionChanged()
  func onTimedMetadataChanged(timedMetadata: [AVMetadataItem])
  func onRateChanged(rate: Float, reason: AVPlayer.RateDidChangeReason?)
  func onPlaybackBufferEmpty()
  func onPlaybackLikelyToKeepUp()
  func onVolumeChanged(volume: Float)
  func onExternalPlaybackActiveChanged(isActive: Bool)
  func onTimeControlStatusChanged(status: AVPlayer.TimeControlStatus)
  func onPlayerStatusChanged(status: AVPlayer.Status)
  func onPlayerItemStatusChanged(status: AVPlayerItem.Status)
  func onBandwidthUpdate(bitrate: Double)
  func onProgressUpdate(currentTime: Double, bufferDuration: Double)
}

extension VideoPlayerObserverDelegate {
  func onPlayedToEnd(player: AVPlayer) {}
  func onFailedToPlayToEnd(playerItem: AVPlayerItem, error: Error?) {}
  func onPlayerItemChange(player: AVPlayer, playerItem: AVPlayerItem?) {}
  func onPlayerItemWillChange(hasNewPlayerItem: Bool) {}
  func onTextTrackDataChanged(texts: [NSAttributedString]) {}
  func onMediaSelectionChanged() {}
  func onTimedMetadataChanged(timedMetadata: [AVMetadataItem]) {}
  func onRateChanged(rate: Float, reason: AVPlayer.RateDidChangeReason?) {}
  func onPlaybackBufferEmpty() {}
  func onPlaybackLikelyToKeepUp() {}
  func onVolumeChanged(volume: Float) {}
  func onExternalPlaybackActiveChanged(isActive: Bool) {}
  func onTimeControlStatusChanged(status: AVPlayer.TimeControlStatus) {}
  func onPlayerStatusChanged(status: AVPlayer.Status) {}
  func onPlayerItemStatusChanged(status: AVPlayerItem.Status) {}
  func onBandwidthUpdate(bitrate: Double) {}
  func onProgressUpdate(currentTime: Double, bufferDuration: Double) {}
}

class VideoPlayerObserver: NSObject, AVPlayerItemMetadataOutputPushDelegate, AVPlayerItemLegibleOutputPushDelegate {
  private weak var delegate: HybridVideoPlayer?
  var player: AVPlayer? {
    delegate?.player
  }
  
  // Player observers
  var playerCurrentItemObserver: NSKeyValueObservation?
  var playerRateObserver: NSObjectProtocol?
  var playerTimeControlStatusObserver: NSKeyValueObservation?
  var playerExternalPlaybackActiveObserver: NSKeyValueObservation?
  var playerVolumeObserver: NSKeyValueObservation?
  var playerMutedObserver: NSKeyValueObservation?
  var playerTimedMetadataObserver: NSKeyValueObservation?
  var playerStatusObserver: NSKeyValueObservation?
  var playerProgressPeriodicObserver: Any?

  /// The v7 default on iOS. Android uses 250 ms.
  static let defaultProgressUpdateInterval: Double = 500

  /// Time between two onProgress events, in milliseconds.
  var progressUpdateInterval: Double = VideoPlayerObserver.defaultProgressUpdateInterval {
    didSet {
      guard progressUpdateInterval != oldValue, playerProgressPeriodicObserver != nil, let player else { return }
      removeProgressObserver()
      addProgressObserver(player: player)
    }
  }

  // Player item observers
  var playbackEndedObserver: NSObjectProtocol?
  var playbackFailedObserver: NSObjectProtocol?
  var playbackBufferEmptyObserver: NSKeyValueObservation?
  var playbackLikelyToKeepUpObserver: NSKeyValueObservation?
  var playbackBufferFullObserver: NSKeyValueObservation?
  var playerItemStatusObserver: NSKeyValueObservation?
  var playerItemAccessLogObserver: NSObjectProtocol?
  var playerItemMediaSelectionObserver: NSObjectProtocol?
  
  var metadataOutput: AVPlayerItemMetadataOutput?
  var legibleOutput: AVPlayerItemLegibleOutput?
  // The item the outputs were added to. By the time the observers are invalidated for an
  // item change, `player.currentItem` is already the new item.
  private weak var outputsItem: AVPlayerItem?
  
  init(delegate: HybridVideoPlayer) {
    self.delegate = delegate
  }
  
  deinit {
    invalidatePlayerObservers()
    invalidatePlayerItemObservers()
  }
  
  public func updatePlayerObservers() {
    invalidatePlayerItemObservers()
    invalidatePlayerObservers()
    
    initializePlayerObservers()
  }
  
  func initializePlayerObservers() {
    guard let player else {
      return
    }
    
    playerCurrentItemObserver = player.observe(\.currentItem, options: [.new, .old]) { [weak self] _, change in
      self?.onPlayerCurrentItemChanged(player: player, change: change)
    }
    
    // Rate-change notification (not KVO of \.rate) carries the reason (.setRateCalled vs
    // .appBackgrounded), used for background-resume decisions.
    playerRateObserver = NotificationCenter.default.addObserver(
      forName: AVPlayer.rateDidChangeNotification,
      object: player,
      queue: nil
    ) { [weak self] notification in
      guard let self, let player = self.player else { return }
      let reason = notification.userInfo?[AVPlayer.rateDidChangeReasonKey] as? AVPlayer.RateDidChangeReason
      self.delegate?.onRateChanged(rate: player.rate, reason: reason)
    }

    // change.newValue is always nil for enum key paths, so read the player (#5140)
    playerTimeControlStatusObserver = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
      self?.delegate?.onTimeControlStatusChanged(status: player.timeControlStatus)
    }
    
    playerExternalPlaybackActiveObserver = player.observe(\.isExternalPlaybackActive, options: [.new]) { [weak self] _, change in
      guard let isActive = change.newValue else { return }
      self?.delegate?.onExternalPlaybackActiveChanged(isActive: isActive)
    }
    
    playerVolumeObserver = player.observe(\.volume, options: [.new]) { [weak self] _, change in
      guard let volume = change.newValue else { return }
      self?.delegate?.onVolumeChanged(volume: volume)
    }

    // The native controls mute the player without the library's `muted` setter.
    playerMutedObserver = player.observe(\.isMuted, options: [.new]) { [weak self] player, _ in
      self?.delegate?.onVolumeChanged(volume: player.volume)
    }
    
    playerStatusObserver = player.observe(\.status, options: [.new]) { [weak self] player, _ in
      self?.delegate?.onPlayerStatusChanged(status: player.status)
    }
    
    addProgressObserver(player: player)
  }

  private func addProgressObserver(player: AVPlayer) {
    // AVPlayer throws on an interval of 0, which is what less than one tick of the time scale
    // becomes, and on one that does not fit a CMTime: hence the microseconds and the limits.
    let milliseconds = min(max(progressUpdateInterval, 1), 1e12)
    let interval = CMTime(seconds: milliseconds / 1000, preferredTimescale: 1_000_000)
    playerProgressPeriodicObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
      guard let self, let player = self.player, let delegate = self.delegate else { return }
      
      delegate.onProgressUpdate(currentTime: player.currentTime().seconds, bufferDuration: player.currentItem?.getbufferDuration() ?? 0)
    }
  }

  private func removeProgressObserver() {
    // A time observer has to be removed from the player that created it
    if let player = player, let periodicObserver = playerProgressPeriodicObserver {
      player.removeTimeObserver(periodicObserver)
    }
    playerProgressPeriodicObserver = nil
  }
  
  private func initializePlayerItemObservers(player: AVPlayer, playerItem: AVPlayerItem) {
    playbackEndedObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: playerItem,
      queue: nil
    ) { [weak self] notification in
      self?.delegate?.onPlayedToEnd(player: player)
    }

    // A failure in the middle of playback (an HLS segment answered 403, a lost connection): the
    // player stops, and the item's status stays `.readyToPlay`, so nothing else reports it.
    playbackFailedObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemFailedToPlayToEndTime,
      object: playerItem,
      queue: nil
    ) { [weak self] notification in
      let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
      self?.delegate?.onFailedToPlayToEnd(playerItem: playerItem, error: error)
    }

    playerItemAccessLogObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemNewAccessLogEntry,
      object: playerItem,
      queue: nil
    ) { [weak self] notification in
      self?.onPlayerAccessLog(playerItem: playerItem)
    }

    // `selectMediaOptionAutomatically` is applied asynchronously by AVFoundation, so
    // `currentMediaSelection` can still be stale right after the call returns. This is
    // the signal that a media selection group actually changed its option.
    // Also posted for a selection made in the native controls.
    playerItemMediaSelectionObserver = NotificationCenter.default.addObserver(
      forName: AVPlayerItem.mediaSelectionDidChangeNotification,
      object: playerItem,
      queue: .main
    ) { [weak self] _ in
      self?.delegate?.onMediaSelectionChanged()
    }

    setupBufferObservers(for: playerItem)
    
    playerItemStatusObserver = playerItem.observe(\.status, options: [.new]) { [weak self] _, change in
      self?.delegate?.onPlayerItemStatusChanged(status: playerItem.status)
    }
    
    let metadataOutput = AVPlayerItemMetadataOutput()
    playerItem.add(metadataOutput)
    metadataOutput.setDelegate(self, queue: .global(qos: .userInteractive))
    self.metadataOutput = metadataOutput

    // Reports the subtitle text on screen (`onTextTrackDataChanged`). It does not take over
    // rendering: the player keeps drawing the subtitles itself.
    let legibleOutput = AVPlayerItemLegibleOutput()
    playerItem.add(legibleOutput)
    legibleOutput.setDelegate(self, queue: .main)
    self.legibleOutput = legibleOutput

    outputsItem = playerItem
  }
  
  func invalidatePlayerItemObservers() {
    // Remove NotificationCenter observers
    if let playbackEndedObserver = playbackEndedObserver {
      NotificationCenter.default.removeObserver(playbackEndedObserver)
      self.playbackEndedObserver = nil
    }
    if let playbackFailedObserver {
      NotificationCenter.default.removeObserver(playbackFailedObserver)
      self.playbackFailedObserver = nil
    }
    if let playerItemAccessLogObserver = playerItemAccessLogObserver {
      NotificationCenter.default.removeObserver(playerItemAccessLogObserver)
      self.playerItemAccessLogObserver = nil
    }
    if let playerItemMediaSelectionObserver = playerItemMediaSelectionObserver {
      NotificationCenter.default.removeObserver(playerItemMediaSelectionObserver)
      self.playerItemMediaSelectionObserver = nil
    }
    // Invalidate KVO observers
    clearBufferObservers()
    playerItemStatusObserver?.invalidate()
    playerItemStatusObserver = nil
    // Remove the outputs from the item they were added to, so a replaced source does not keep
    // reporting through them.
    metadataOutput?.setDelegate(nil, queue: nil)
    legibleOutput?.setDelegate(nil, queue: nil)
    if let playerItem = outputsItem {
      if let metadataOutput, playerItem.outputs.contains(metadataOutput) {
        playerItem.remove(metadataOutput)
      }
      if let legibleOutput, playerItem.outputs.contains(legibleOutput) {
        playerItem.remove(legibleOutput)
      }
    }
    metadataOutput = nil
    legibleOutput = nil
    outputsItem = nil
  }
  
  /// `ownPlayer`: the player to clean up when the delegate is already gone (its `deinit`).
  func invalidatePlayerObservers(ownPlayer: AVPlayer? = nil) {
    // Invalidate KVO observers
    playerCurrentItemObserver?.invalidate()
    playerCurrentItemObserver = nil
    if let playerRateObserver {
      NotificationCenter.default.removeObserver(playerRateObserver)
      self.playerRateObserver = nil
    }
    playerTimeControlStatusObserver?.invalidate()
    playerTimeControlStatusObserver = nil
    playerExternalPlaybackActiveObserver?.invalidate()
    playerExternalPlaybackActiveObserver = nil
    playerVolumeObserver?.invalidate()
    playerVolumeObserver = nil
    playerMutedObserver?.invalidate()
    playerMutedObserver = nil
    playerStatusObserver?.invalidate()
    playerStatusObserver = nil
    // Remove periodic time observer from player
    if let player = ownPlayer ?? player, let periodicObserver = playerProgressPeriodicObserver {
      player.removeTimeObserver(periodicObserver)
      playerProgressPeriodicObserver = nil
    }
  }
  
  // MARK: - AVPlayerItemLegibleOutputPushDelegate
  public func legibleOutput(_: AVPlayerItemLegibleOutput,
                     didOutputAttributedStrings strings: [NSAttributedString],
                     nativeSampleBuffers _: [Any],
                     forItemTime _: CMTime) {
    delegate?.onTextTrackDataChanged(texts: strings)
  }
  
  // MARK: - AVPlayerItemMetadataOutputPushDelegate
  public func metadataOutput(_: AVPlayerItemMetadataOutput, didOutputTimedMetadataGroups groups: [AVTimedMetadataGroup], from _: AVPlayerItemTrack?) {
    for metadataGroup in groups {
      delegate?.onTimedMetadataChanged(timedMetadata: metadataGroup.items)
    }
  }
  
  // MARK: - AVPlayer Observers
  func onPlayerCurrentItemChanged(player: AVPlayer, change: NSKeyValueObservedChange<AVPlayerItem?>) {
    let newPlayerItem = change.newValue?.flatMap { $0 }
    
    // Remove observers for old player item
    invalidatePlayerItemObservers()
    
    // Notify delegate about player item state change
    delegate?.onPlayerItemWillChange(hasNewPlayerItem: newPlayerItem != nil)
    
    if let playerItem = newPlayerItem {
      // Initialize observers for new player item
      initializePlayerItemObservers(player: player, playerItem: playerItem)
      
      delegate?.onPlayerItemChange(player: player, playerItem: playerItem)
    }
  }
  
  // MARK: - AVPlayerItem Observers
  func onPlayerAccessLog(playerItem: AVPlayerItem) {
    guard let accessLog = playerItem.accessLog() else { return }
    guard let lastEvent = accessLog.events.last else { return }
    
    delegate?.onBandwidthUpdate(bitrate: lastEvent.indicatedBitrate)
  }
  
  // MARK: - Buffer State Management
  
  func setupBufferObservers(for playerItem: AVPlayerItem) {
    clearBufferObservers()
    
    // Observe buffer empty - this indicates definite buffering
    playbackBufferEmptyObserver = playerItem.observe(\.isPlaybackBufferEmpty, options: [.new, .initial]) { [weak self] playerItem, change in
      let isEmpty = change.newValue ?? playerItem.isPlaybackBufferEmpty
      if isEmpty {
        self?.delegate?.onPlaybackBufferEmpty()
      }
    }
    
    // Observe likely to keep up - this indicates that buffering has finished
    playbackLikelyToKeepUpObserver = playerItem.observe(\.isPlaybackLikelyToKeepUp, options: [.new, .initial]) { [weak self] playerItem, change in
      let isLikelyToKeepUp = change.newValue ?? playerItem.isPlaybackLikelyToKeepUp
      if isLikelyToKeepUp {
        self?.delegate?.onPlaybackLikelyToKeepUp()
      }
    }
    
    // Observe buffer full as an additional signal
    playbackBufferFullObserver = playerItem.observe(\.isPlaybackBufferFull, options: [.new, .initial]) { [weak self] playerItem, change in
      let isFull = change.newValue ?? playerItem.isPlaybackBufferFull
      if isFull {
        self?.delegate?.onPlaybackLikelyToKeepUp()
      }
    }
  }
  
  func clearBufferObservers() {
    playbackBufferEmptyObserver?.invalidate()
    playbackBufferFullObserver?.invalidate()
    playbackLikelyToKeepUpObserver?.invalidate()
    
    playbackBufferEmptyObserver = nil
    playbackBufferFullObserver = nil
    playbackLikelyToKeepUpObserver = nil
  }
}
