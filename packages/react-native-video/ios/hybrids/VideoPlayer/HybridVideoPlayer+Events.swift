//
//  HybridVideoPlayer+Events.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 02/05/2025.
//

import AVFoundation
import Foundation

extension HybridVideoPlayer: VideoPlayerObserverDelegate {
  // MARK: - VideoPlayerObserverDelegate

  func onPlayedToEnd(player: AVPlayer) {
    _eventEmitter?.onEnd()

    // Finished — don't resume it on return.
    wasPlayingInBackground = false

    // Tell the ad SDK the content is over so it can play a post-roll. Without
    // this, a post-roll scheduled by the ad tag never fires: the SDK only ever
    // sees the content playhead stop short of the end.
    adController?.contentDidComplete()

    if loop {
      currentTime = 0
      if player.rate == 0 {
        try? play()
      }
    }
  }

  func onRateChanged(rate: Float, reason: AVPlayer.RateDidChangeReason?) {
    // Also changes JS did not ask for: the end of the item, an interruption, the lock screen
    publishRate(rate)
    _eventEmitter?.onPlaybackRateChange(Double(rate))
    NowPlayingInfoCenterManager.shared.updatePlaybackState()
    updateAndEmitPlaybackState()

    // A deliberate pause (PiP controls, app UI, lock screen) reports .setRateCalled; a system
    // background pause reports .appBackgrounded. Only the former cancels the background-resume
    // intent, so a video paused inside PiP isn't auto-resumed on return.
    if rate == 0, reason == .setRateCalled {
      wasPlayingInBackground = false
      wasInterruptedWhilePlaying = false
      // Not for the pause the app does itself when it is left: the foreground resumes that one
      if !wasAutoPaused {
        VideoManager.shared.requestAudioSessionUpdateAfterUserPause()
      }
    }
    if rate == 0, reason == .audioSessionInterrupted {
      wasInterruptedWhilePlaying = true
    }
    if rate != 0 {
      wasInterruptedWhilePlaying = false
    }
  }

  func onVolumeChanged(volume: Float) {
    emitVolumeChangeIfChanged()
  }

  /// AVPlayer's KVO on `volume` and `isMuted` also fires for a write of the same value, and on
  /// `volume` when the item is replaced. Report only a changed pair.
  /// `volume` and `muted` are set on the JS thread and KVO runs on the writing thread, hence the lock.
  func emitVolumeChangeIfChanged() {
    reportedVolumeLock.lock()
    let volume = player.volume
    let muted = player.isMuted
    let changed = reportedVolume.volume != volume || reportedVolume.muted != muted
    reportedVolume = (volume, muted)
    reportedVolumeLock.unlock()

    guard changed else { return }
    _eventEmitter?.onVolumeChange(onVolumeChangeData(volume: Double(volume), muted: muted))
  }

  /// A failed item can still fire buffer callbacks. They must not move the status out of
  /// `.error`, or the next failure callback would report the same failure again.
  private var hasFailed: Bool {
    player.status == .failed || playerItem?.status == .failed || hasFailedWithoutItem
  }

  /// The load failed before its item existed. `play()` makes AVPlayer wait for an item, and
  /// nothing is coming: the status stays `.error` until a source is loaded again.
  private var hasFailedWithoutItem: Bool {
    status == .error && playerItem == nil
  }

  func onPlaybackBufferEmpty() {
    guard !hasFailed, !isRedrawingTextCue else { return }
    isCurrentlyBuffering = true
    status = .loading
    updateAndEmitPlaybackState()
  }

  func onProgressUpdate(currentTime: Double, bufferDuration: Double) {
    // Safety net for #5155: the status must not depend on one KVO callback. A player that
    // AVFoundation reports as playing a ready item is ready to play, so catch up here.
    if reconcileStatusWhilePlaying() {
      updateAndEmitPlaybackState()
    }

    // The observer reports the item's own time; a cropped source counts from `cropStart`
    let cropStart = player.currentItem?.cropStartSeconds ?? 0
    _eventEmitter?.onProgress(
      .init(currentTime: max(0, currentTime - cropStart), bufferDuration: bufferDuration)
    )
    // AVFoundation can change the subtitle selection after load (for example when playback
    // starts) without `mediaSelectionDidChangeNotification`. Check again, so `onTrackChange`
    // follows what is actually selected and drawn. Deduped: emits only on a change.
    // A choice from `selectTextTrack` made before playback started is put back first.
    reapplyPendingTextTrackSelection()
    releaseAutomaticSelectionHold()
    emitSelectedTextTrackIfChanged()
  }

  /// Returns true when the status or the buffering flag had to be corrected.
  private func reconcileStatusWhilePlaying() -> Bool {
    guard !hasFailed,
      playerItem?.status == .readyToPlay,
      player.timeControlStatus == .playing,
      status != .readytoplay || isCurrentlyBuffering
    else { return false }

    #if DEBUG
      // Means the timeControlStatus observer missed a change (#5155); shows up in e2e device.log
      NSLog("[ReactNativeVideo] status caught up to readyToPlay from the progress tick")
    #endif
    isCurrentlyBuffering = false
    status = .readytoplay
    return true
  }

  func onPlaybackLikelyToKeepUp() {
    guard !hasFailed else { return }
    isCurrentlyBuffering = false
    if player.timeControlStatus != .waitingToPlayAtSpecifiedRate {
      status = .readytoplay
    }
    updateAndEmitPlaybackState()

    // By this point `AVPlayerItem.tracks` is populated, which is the only
    // public source of an audio channel count. Deduped, so this is a no-op
    // unless the snapshot actually changed since `.readyToPlay`.
    refreshAudioTracksIfChanged()
  }

  func onExternalPlaybackActiveChanged(isActive: Bool) {
    _eventEmitter?.onExternalPlaybackChange(isActive)
  }

  func onTimeControlStatusChanged(status: AVPlayer.TimeControlStatus) {
    if player.status == .failed || playerItem?.status == .failed {
      reportAsyncError(playerItem?.error ?? player.error)
      isCurrentlyBuffering = false
      emitPlaybackStateIfChanged(isPlaying: false, isBuffering: false)
      return
    }

    if hasFailedWithoutItem {
      isCurrentlyBuffering = false
      return
    }

    switch status {
    case .waitingToPlayAtSpecifiedRate:
      isCurrentlyBuffering = true
      self.status = .loading
      break

    case .playing:
      isCurrentlyBuffering = false
      self.status = .readytoplay
      break

    case .paused:
      isCurrentlyBuffering = false
      // AVPlayer also reports paused when an item is assigned, long before it can play
      if playerItem?.status == .readyToPlay {
        self.status = .readytoplay
      }
      break

    @unknown default:
      break
    }

    updateAndEmitPlaybackState()
    // A paused player has no progress ticks, and starting playback is when the subtitle
    // selection can change, so check it here as well (see `onProgressUpdate`).
    reapplyPendingTextTrackSelection()
    releaseAutomaticSelectionHold()
    emitSelectedTextTrackIfChanged()

    // Keep the audio session in sync with playback: starting/stopping changes whether we hold
    // the session and the mix mode (mix-with-others vs interrupt), which is otherwise only
    // recomputed on prop/lifecycle changes — not on play/pause.
    if status != .paused {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  func onPlayerStatusChanged(status: AVPlayer.Status) {
    if status == .failed || playerItem?.status == .failed {
      reportAsyncError(playerItem?.error ?? player.error)
      isCurrentlyBuffering = false
      updateAndEmitPlaybackState()
    }
  }

  func onPlayerItemStatusChanged(status: AVPlayerItem.Status) {
    if status == .failed {
      reportAsyncError(playerItem?.error ?? player.error)
      isCurrentlyBuffering = false
      updateAndEmitPlaybackState()
      return
    }

    switch status {
    case .unknown:
      isCurrentlyBuffering = true
      self.status = .loading

      // Set initial buffering state when we have a playerItem
      if let playerItem = self.playerItem {
        if playerItem.isPlaybackBufferEmpty {
          isCurrentlyBuffering = true
        }
      }

    case .readyToPlay:
      guard let playerItem else { return }

      playerItem.sideloadedTextTracks?.apply(to: playerItem)

      let height = playerItem.presentationSize.height
      let width = playerItem.presentationSize.width
      // An HLS asset lists no tracks, so the size it is shown in tells.
      let orientation: VideoOrientation =
        playerItem.asset.tracks.first(where: { $0.mediaType == .video })?
        .orientation ?? VideoOrientation(size: playerItem.presentationSize)

      _eventEmitter?.onLoad(
        .init(currentTime, duration, height, width, orientation)
      )

      // A seek asked for before there was an item runs now, and reports when it is done.
      // Otherwise a seek made before the item was ready reports where it landed now.
      let pendingSeek = takePendingSeek()
      if let target = pendingSeek.target {
        currentTime = target
      } else if pendingSeek.report {
        reportSeekPosition()
      }

      // AVFoundation ignores preferredPeakBitRate/preferredMaximumResolution
      // written before the item is ready to play, so a quality pin made earlier
      // - or carried over from the previous source - is (re)written here.
      applyVideoQualityCapsIfReady()

      // Media selection groups only exist once the asset is loaded, so this is
      // both where an audio pick made earlier gets replayed and where the
      // available audio renditions are first published.
      applyAudioTrackSelectionIfReady()
      // A subtitle chosen before this: the audio track has been picked by now.
      applyAutomaticSelectionHold(to: playerItem)
      reapplyPendingTextTrackSelection()
      commitInitialTextTrackSelection(of: playerItem)
      emitSelectedTextTrackIfChanged()

      if playerItem.isPlaybackLikelyToKeepUp
        && !playerItem.isPlaybackBufferEmpty
      {
        isCurrentlyBuffering = false
        self.status = .readytoplay
      }

    case .failed:
      reportAsyncError(playerItem?.error ?? player.error)
      isCurrentlyBuffering = false

    @unknown default:
      break
    }

    updateAndEmitPlaybackState()
  }

  func onTextTrackDataChanged(texts: [NSAttributedString]) {
    // One event per subtitle that appears, with its lines, and one `[]` when it goes away
    // (same on Android and the web). The legible output also sends empty updates while no
    // subtitle is shown; only the first one after a subtitle is reported.
    let strings = texts.map { $0.string }.filter { !$0.isEmpty }
    guard !strings.isEmpty else {
      clearTextTrackDataIfShown()
      return
    }
    isTextTrackDataShown = true
    // The same subtitle back after its `[]` was held back: nothing changed for the app.
    let isRepeat = isTextTrackClearHeld && strings == shownTextTrackData
    isTextTrackClearHeld = false
    guard !isRepeat else { return }
    shownTextTrackData = strings
    _eventEmitter?.onTextTrackDataChanged(strings)
  }

  /// Reports `[]` if the last `onTextTrackDataChanged` had text, so the app can clear it.
  /// While the subtitle selection settles, the `[]` waits (see `SelectionSettle`).
  func clearTextTrackDataIfShown() {
    guard isTextTrackDataShown else { return }
    if isSettlingSelection {
      isTextTrackClearHeld = true
      return
    }
    isTextTrackClearHeld = false
    isTextTrackDataShown = false
    _eventEmitter?.onTextTrackDataChanged([])
  }

  func onMediaSelectionChanged() {
    emitSelectedTextTrackIfChanged()
    // Deduped like the other emission points, so this only fires when the snapshot
    // really changed, e.g. once an automatic selection has actually been applied.
    refreshAudioTracksIfChanged()
  }

  func onTimedMetadataChanged(timedMetadata: [AVMetadataItem]) {
    var metadata: [TimedMetadataObject] = []
    for item in timedMetadata {
      let value = item.value as? String
      let identifier = item.identifier?.rawValue

      if let value, let identifier {
        metadata.append(.init(value: value, identifier: identifier))
      }
    }

    // A group with only items that have no text value (binary ID3 frames such as PRIV) gives
    // nothing to report; Android and the web send no event then either.
    guard !metadata.isEmpty else { return }
    _eventEmitter?.onTimedMetadata(.init(metadata: metadata))
  }

  func onBandwidthUpdate(bitrate: Double) {
    updateMemoryEstimate(bitrate: bitrate)
    _eventEmitter?.onBandwidthUpdate(
      .init(bitrate: bitrate, width: nil, height: nil)
    )

    // Same access-log entry, second consumer: on iOS a quality selection is a
    // cap rather than a hard lock, so what is actually being rendered has to be
    // derived rather than assumed.
    updateActiveVideoTrack(indicatedBitrate: bitrate)
  }

  func onPlayerItemChange(player _: AVPlayer, playerItem: AVPlayerItem?) {
    if let playerItem { preloadLegibleGroup(of: playerItem) }
    // The new item starts with its own selection.
    emitSelectedTextTrackIfChanged()
    guard showNotificationControls, let playerItem else { return }
    DispatchQueue.main.async {
      NowPlayingInfoCenterManager.shared.updateStaticInfo(ifCurrentItem: playerItem)
    }
  }

  func onPlayerItemWillChange(hasNewPlayerItem: Bool) {
    clearLegibleGroupCache()
    // The old item's outputs are gone, so a subtitle it showed will not be cleared by them.
    clearTextTrackDataIfShown()
    if hasNewPlayerItem {
      // Set initial buffering state when playerItem is assigned
      isCurrentlyBuffering = true
      status = .loading
      updateAndEmitPlaybackState()
    } else {
      // Clean up state when playerItem is cleared
      isCurrentlyBuffering = false
    }
  }

  func updateAndEmitPlaybackState() {
    // While an ad break is on screen the content player is deliberately paused
    // underneath it and its item may not even be attached yet, so its rate and
    // buffering state describe something the viewer cannot see. Report the ad's
    // own state instead - which is what `isPlaying` (the property) already
    // does, and what Android reports naturally because ads there share the
    // content player. Without this, an app driving a play/pause button off
    // `onPlaybackStateChange` sees `isPlaying: false` for the whole break and
    // its "resume" call lands on `resumeAd()` of an already-playing ad, i.e.
    // taps appear to do nothing at all.
    // Sent only on a change, like the content's state below.
    if let adController, adController.isPlayingAd {
      emitPlaybackStateIfChanged(isPlaying: !adController.isAdPaused, isBuffering: false)
      if lastReportedBuffering != false {
        lastReportedBuffering = false
        _eventEmitter?.onBuffer(false)
      }
      return
    }

    // After a failure `play()` still sets the rate to 1: there is nothing to play.
    let isPlaying = player.rate > 0 && !isCurrentlyBuffering && !hasFailed

    emitPlaybackStateIfChanged(isPlaying: isPlaying, isBuffering: isCurrentlyBuffering)
    if lastReportedBuffering != isCurrentlyBuffering {
      lastReportedBuffering = isCurrentlyBuffering
      _eventEmitter?.onBuffer(isCurrentlyBuffering)
    }
  }

  /// The state is recomputed on many callbacks (rate, item status, buffer KVO, among them
  /// `isPlaybackBufferFull`, which flips while a long source plays). Report only changes.
  private func emitPlaybackStateIfChanged(isPlaying: Bool, isBuffering: Bool) {
    if let last = lastReportedPlaybackState, last.isPlaying == isPlaying,
      last.isBuffering == isBuffering
    {
      return
    }
    lastReportedPlaybackState = (isPlaying, isBuffering)
    _eventEmitter?.onPlaybackStateChange(.init(isPlaying: isPlaying, isBuffering: isBuffering))
  }
}

extension HybridVideoPlayer {
  /// At `.readyToPlay` an HLS item reports the manifest's default subtitle (`DEFAULT=YES`) as
  /// selected, but that selection is only provisional: when playback starts right away,
  /// AVFoundation drops it and nothing is drawn, while the library has already reported the
  /// track as selected. Selecting the reported option explicitly makes it stick, so what is
  /// reported is what is drawn, whenever `play()` is called. Nothing changes when no option is
  /// selected (no default in the manifest, or the system settings chose none) or for
  /// sideloaded subtitles on non-HLS sources, which manage their own selection.
  func commitInitialTextTrackSelection(of item: AVPlayerItem) {
    guard item.sideloadedTextTracks == nil,
      let group = legibleGroup(of: item),
      let option = item.currentMediaSelection.selectedMediaOption(in: group)
    else { return }
    item.select(option, in: group)
  }
}
