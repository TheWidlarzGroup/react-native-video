//
//  VideoManager.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 27/04/2025.
//

import Foundation
import AVFoundation

class VideoManager {
  // MARK: - Singleton
  static let shared = VideoManager()
  
  private let players = NSHashTable<HybridVideoPlayer>.weakObjects()
  // Players told onAudioFocusChange(false) for the interruption going on (see emitAudioFocusChange).
  private let playersToldInterrupted = NSHashTable<HybridVideoPlayer>.weakObjects()
  private let videoView = NSHashTable<VideoComponentView>.weakObjects()
  
  private var isAudioSessionActive = false
  private var isInterrupted = false
  // A background app can only resume with a mixable session; cleared when it is in front again (#4825)
  private var mixUntilForeground = false
  private var remoteControlEventsActive = false
  private var pendingPauseUpdate: DispatchWorkItem?
  private static let userPauseSettleDelay: TimeInterval = 1
  private typealias SessionConfiguration = (
    category: AVAudioSession.Category,
    mode: AVAudioSession.Mode,
    options: AVAudioSession.CategoryOptions
  )
  // The category, mode and options the library last asked for. A session that differs from it was
  // set up by the app or another audio library (see isSetUpByOthers).
  private var ownSessionConfiguration: SessionConfiguration?

  /// Global flag to force disable audio session management
  private var isAudioSessionManagementForcedDisabled: Bool = false

  /// Returns true if audio session management is disabled either globally or by any player
  private var isAudioSessionManagementDisabled: Bool {
    if isAudioSessionManagementForcedDisabled {
      return true
    }

    // Check if any player has audio session management disabled
    return players.allObjects.contains { player in
      player.disableAudioSessionManagement
    }
  }

  func setAudioSessionManagementDisabled(_ disabled: Bool) {
    runOnMainThreadSync { [weak self] in
      guard let self else { return }
      self.isAudioSessionManagementForcedDisabled = disabled

      if disabled {
        // Deactivate audio session when disabling management
        // so other libraries can take control
        self.deactivateAudioSession()
      } else {
        // Re-enable audio session management
        self.updateAudioSessionConfiguration()
      }
    }
  }
  
  private init() {
    // Subscribe to audio interruption notifications
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAudioSessionInterruption),
      name: AVAudioSession.interruptionNotification,
      object: nil
    )
    
    // Subscribe to route change notifications
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAudioRouteChange),
      name: AVAudioSession.routeChangeNotification,
      object: nil
    )
    
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationWillResignActive(notification:)),
      name: UIApplication.willResignActiveNotification,
      object: nil
    )
    
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationDidBecomeActive(notification:)),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )
    
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationDidEnterBackground(notification:)),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )
    
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(applicationWillEnterForeground(notification:)),
      name: UIApplication.willEnterForegroundNotification,
      object: nil
    )
  }
  
  deinit {
    NotificationCenter.default.removeObserver(self)
  }
  
  // MARK: - public
  
  func register(player: HybridVideoPlayer) {
    runOnMainThread { [player] in
      self.players.add(player)
      PluginsRegistry.shared.notifyPlayerCreated(player: player)
      // AVPlayer activates the session on play(), so the category has to be set before (#5140).
      // A session the app has set up itself stays until a video is heard.
      self.updateAudioSessionConfiguration()
    }
  }
  
  func unregister(player: HybridVideoPlayer) {
    guard !Thread.isMainThread else {
      // Weak table membership is already cleared during deinit, after release is claimed.
      guard players.contains(player) || player.isReleased else { return }
      unregisterOnMainThread(player: player)
      return
    }

    deferUnregisterToMainThread(player: player)
  }

  private func deferUnregisterToMainThread(player: HybridVideoPlayer) {
    runOnMainThread { [weak player] in
      guard let player, self.players.contains(player) else { return }
      self.unregisterOnMainThread(player: player)
    }
  }

  private func unregisterOnMainThread(player: HybridVideoPlayer) {
    players.remove(player)
    withExtendedLifetime(player) {
      PluginsRegistry.shared.notifyPlayerDestroyed(player: player)
    }
  }
  
  func register(view: VideoComponentView) {
    runOnMainThread { [weak view] in
      guard let view else { return }
      self.videoView.add(view)
    }
  }
  
  func unregister(view: VideoComponentView) {
    runOnMainThreadSync {
      videoView.remove(view)
    }
  }
  
  func requestAudioSessionUpdate() {
    runOnMainThread { [weak self] in
      self?.updateAudioSessionConfiguration()
    }
  }

  /// A user pause leaves the session active and exclusive, so other apps can never take over
  /// or resume. Release it once the pause has settled; a seek or scrub that plays again within
  /// the delay keeps it.
  func requestAudioSessionUpdateAfterUserPause() {
    runOnMainThread { [weak self] in
      guard let self else { return }
      self.pendingPauseUpdate?.cancel()
      let update = DispatchWorkItem { [weak self] in
        self?.updateAudioSessionIfPausedByUser()
      }
      self.pendingPauseUpdate = update
      DispatchQueue.main.asyncAfter(deadline: .now() + Self.userPauseSettleDelay, execute: update)
    }
  }

  private func updateAudioSessionIfPausedByUser() {
    pendingPauseUpdate = nil

    // In the background the session is what lets the app start playing again
    guard UIApplication.shared.applicationState == .active else { return }

    // Lock screen controls and PiP need the session while paused
    if remoteControlEventsActive || videoView.allObjects.contains(where: { $0.isPictureInPictureActive }) {
      return
    }

    let keepsSession = players.allObjects.contains { player in
      player.player.rate != 0
        || player.wasAutoPaused
        || player.wasPlayingInBackground
        || player.showNotificationControls
    }
    if keepsSession {
      return
    }

    // Skips itself during an interruption, so the system's own resume still works (#4825)
    updateAudioSessionConfiguration()
  }

  /// Clears the resume intent for the player backing `avPlayer` — for remote
  /// (lock screen / Control Center / headset) pauses, which bypass `pause()`.
  func clearBackgroundResumeIntent(for avPlayer: AVPlayer) {
    runOnMainThread { [weak self, weak avPlayer] in
      guard let self, let avPlayer else { return }
      for player in self.players.allObjects where player.player === avPlayer {
        player.wasPlayingInBackground = false
      }
    }
  }

  // Leaving the app pauses a player without playInBackground; in PiP it has to keep playing
  func pictureInPictureWillStart(view: VideoComponentView?) {
    runOnMainThread { [weak self, weak view] in
      guard let self, let viewPlayer = view?.player as AnyObject? else { return }
      for player in self.players.allObjects where player === viewPlayer && player.wasAutoPaused {
        player.wasAutoPaused = false
        try? player.play()
      }
    }
  }

  private func isInPictureInPicture(_ player: HybridVideoPlayer) -> Bool {
    videoView.allObjects.contains { view in
      view.isPictureInPictureActive && (view.player as AnyObject?) === player
    }
  }

  // MARK: - Remote Control Events
  func setRemoteControlEventsActive(_ active: Bool) {
    runOnMainThread { [weak self] in
      guard let self,
            !self.isAudioSessionManagementDisabled,
            self.remoteControlEventsActive != active else { return }

      self.remoteControlEventsActive = active
      self.updateAudioSessionConfiguration()
    }
  }
  
  // MARK: - Audio Session Management
  private func activateAudioSession() {
    // No early-return: there's no public `isActive` getter, so the cached flag goes stale
    // when the system deactivates the session (e.g. while suspended). setActive(true) is idempotent.
    do {
      try AVAudioSession.sharedInstance().setActive(true)
      isAudioSessionActive = true
    } catch {
      print("Failed to activate audio session: \(error.localizedDescription)")
    }
  }

  private func deactivateAudioSession() {
    if !isAudioSessionActive {
      return
    }

    do {
      try AVAudioSession.sharedInstance().setActive(
        false, options: .notifyOthersOnDeactivation
      )
      isAudioSessionActive = false
    } catch {
      print("Failed to deactivate audio session: \(error.localizedDescription)")
    }
  }

  private func updateAudioSessionConfiguration() {
    if isAudioSessionManagementDisabled {
      return
    }

    // Reconfiguring during an interruption makes the system's own resume fail (#4825)
    if isInterrupted || players.allObjects.contains(where: { $0.wasInterruptedWhilePlaying }) {
      return
    }

    let isAnyPlayerPlaying = players.allObjects.contains { hybridPlayer in
      hybridPlayer.player.isMuted == false && hybridPlayer.player.rate != 0
    }
    
    let anyPlayerNeedsNotMixWithOthers = players.allObjects.contains { player in
      player.mixAudioMode == .donotmix
    }
    
    let anyPlayerNeedsNotificationControls = players.allObjects.contains { player in
      player.showNotificationControls
    }

    // No video is heard, so a session the app or another audio library has set up is not ours to
    // change. Made mixable, the session of an audio library in the same app can no longer own the
    // lock screen, and .playback in place of .playAndRecord stops a recording. A video that is
    // heard takes the session as before.
    let leavesSessionOfOthers = !isAnyPlayerPlaying && !anyPlayerNeedsNotificationControls
      && !remoteControlEventsActive
    guard configureAudioSession(unlessSetUpByOthers: leavesSessionOfOthers) else {
      return
    }

    if isAnyPlayerPlaying || anyPlayerNeedsNotMixWithOthers || anyPlayerNeedsNotificationControls || remoteControlEventsActive {
      activateAudioSession()
    } else {
      deactivateAudioSession()
    }
  }

  /// Returns false, and changes nothing, when `unlessSetUpByOthers` is set and the session is not
  /// the library's.
  private func configureAudioSession(unlessSetUpByOthers: Bool) -> Bool {
    let audioSession = AVAudioSession.sharedInstance()

    let anyViewNeedsPictureInPicture = videoView.allObjects.contains { view in
      view.allowsPictureInPicturePlayback
    }
    
    let anyPlayerNeedsSilentSwitchObey = players.allObjects.contains { player in
      player.ignoreSilentSwitchMode == .obey
    }
    
    let anyPlayerNeedsSilentSwitchIgnore = players.allObjects.contains { player in
      player.ignoreSilentSwitchMode == .ignore
    }

    let anyPlayerNeedsBackgroundPlayback = players.allObjects.contains { player in
      player.playInBackground
    }
    
    let anyPlayerNeedsNotificationControls = players.allObjects.contains { player in
      player.showNotificationControls
    }

    let anyPlayerNeedsEarpiece = players.allObjects.contains { player in
      player.audioOutput == .earpiece
    }
    
    let category: AVAudioSession.Category = determineAudioCategory(
      silentSwitchObey: anyPlayerNeedsSilentSwitchObey,
      silentSwitchIgnore: anyPlayerNeedsSilentSwitchIgnore,
      earpiece: anyPlayerNeedsEarpiece,
      pip: anyViewNeedsPictureInPicture,
      backgroundPlayback: anyPlayerNeedsBackgroundPlayback,
      notificationControls: anyPlayerNeedsNotificationControls
    )
    
    let audioMixingMode = determineAudioMixingMode()

    // One read of the session, right before the write. The app can set the session from another
    // thread while this runs: a check made earlier lets the write below replace what it has just set.
    let current: SessionConfiguration = (
      audioSession.category, audioSession.mode, audioSession.categoryOptions
    )
    if unlessSetUpByOthers && isSetUpByOthers(current) {
      return false
    }

    var audioSessionCategoryOptions = current.options
    audioSessionCategoryOptions.remove(.duckOthers)
    audioSessionCategoryOptions.remove(.mixWithOthers)

    switch audioMixingMode {
    case .mixwithothers:
      audioSessionCategoryOptions.insert(.mixWithOthers)
    case .duckothers:
      audioSessionCategoryOptions.insert(.duckOthers)
    case .auto, .donotmix:
      // Do nothing as we already cleared the options
      break
    }
    
    // moviePlayback is only valid with the playback category. playAndRecord (earpiece) keeps the
    // default mode, which routes to the receiver unless headphones are connected.
    let mode: AVAudioSession.Mode = category == .playAndRecord ? .default : .moviePlayback

    // setCategory is a relatively expensive IPC and this runs on every audio-session refresh —
    // skip it when nothing changed (category/mode/options are readable, unlike the active state).
    if current.category == category
      && current.mode == mode
      && current.options == audioSessionCategoryOptions {
      ownSessionConfiguration = current
      return true
    }

    do {
      try audioSession.setCategory(category, mode: mode, options: audioSessionCategoryOptions)
      // What was asked for, not read back: the app may set its session right after this write,
      // and a read here would take that session for the library's own.
      ownSessionConfiguration = (category, mode, audioSessionCategoryOptions)
    } catch {
      print("ReactNativeVideo: Failed to set audio session category: \(error.localizedDescription)")
    }
    return true
  }

  /// Whether the app or another audio library has set the session up since the library last did.
  /// The session an app starts with (.soloAmbient, default mode) counts as set up by nobody.
  private func isSetUpByOthers(_ session: SessionConfiguration) -> Bool {
    if let own = ownSessionConfiguration,
       own.category == session.category,
       own.mode == session.mode,
       Self.mixesTheSame(own.options, session.options) {
      return false
    }
    return !(session.category == .soloAmbient && session.mode == .default)
  }

  /// Compares only the options the library decides itself; the system may add or change others.
  /// .duckOthers also makes the session mixable, so with it .mixWithOthers is not compared.
  private static func mixesTheSame(
    _ own: AVAudioSession.CategoryOptions,
    _ session: AVAudioSession.CategoryOptions
  ) -> Bool {
    if own.contains(.duckOthers) || session.contains(.duckOthers) {
      return own.contains(.duckOthers) == session.contains(.duckOthers)
    }
    return own.contains(.mixWithOthers) == session.contains(.mixWithOthers)
  }
  
  private func determineAudioCategory(
    silentSwitchObey: Bool,
    silentSwitchIgnore: Bool,
    earpiece: Bool,
    pip: Bool,
    backgroundPlayback: Bool,
    notificationControls: Bool
  ) -> AVAudioSession.Category {
    // Handle conflicting settings
    if silentSwitchObey && silentSwitchIgnore {
      print(
        "Warning: Conflicting ignoreSilentSwitch settings found (obey vs ignore) - defaulting to ignore"
      )
      return .playback
    }
    
    // PiP, background playback, or notification controls require playback category
    if pip || backgroundPlayback || notificationControls || remoteControlEventsActive {
      if silentSwitchObey {
        print(
          "Warning: ignoreSilentSwitch=obey cannot be used with PiP, backgroundPlayback, or notification controls - using playback category"
        )
      }
      
      if earpiece {
        print(
          "Warning: audioOutput=earpiece cannot be used with PiP, backgroundPlayback, or notification controls - using playback category"
        )
      }
      
      // Set up background playback policy if needed
      if backgroundPlayback {
        players.allObjects.forEach { player in
          if player.playInBackground {
            player.player.audiovisualBackgroundPlaybackPolicy = .continuesIfPossible
          } else {
            player.player.audiovisualBackgroundPlaybackPolicy = .pauses
          }
        }
      }
      
      return .playback
    }
    
    // Earpiece requires playAndRecord
    if earpiece {
      if silentSwitchObey {
        print(
          "Warning: audioOutput=earpiece cannot be used with ignoreSilentSwitch=obey - using playAndRecord category"
        )
      }
      return .playAndRecord
    }
    
    // Honor silent switch if requested
    if silentSwitchObey {
      return .ambient
    }
    
    // Default to playback for most cases
    return .playback
  }
  
  func determineAudioMixingMode() -> MixAudioMode {
    if mixUntilForeground {
      return .mixwithothers
    }

    let activePlayers = players.allObjects.filter { player in
      player.isPlaying && player.player.isMuted != true
    }
    
    if activePlayers.isEmpty {
      // A mixable session cannot be the Now Playing app,
      // so play from the lock screen would go to another app. But not while another app plays:
      // an exclusive session would stop its audio (a podcast when a paused video mounts, Music
      // started after our pause).
      let keepsNowPlaying = !AVAudioSession.sharedInstance().isOtherAudioPlaying
        && players.allObjects.contains { player in
          player.showNotificationControls && player.mixAudioMode != .mixwithothers
        }
      return keepsNowPlaying ? .auto : .mixwithothers
    }
    
    let anyPlayerNeedsNotMixWithOthers = activePlayers.contains { player in
      player.mixAudioMode == .donotmix
    }
    
    let anyPlayerNeedsDucksOthers = activePlayers.contains { player in
      player.mixAudioMode == .duckothers
    }
    
    let anyPlayerHasAutoMixAudioMode = activePlayers.contains { player in
      player.mixAudioMode == .auto
    }
    
    if anyPlayerNeedsNotMixWithOthers {
      return .donotmix
    }
    
    if anyPlayerHasAutoMixAudioMode {
      return .auto
    }
    
    if anyPlayerNeedsDucksOthers {
      return .duckothers
    }
    
    return .mixwithothers
  }
  
  
  // MARK: - Notification Handlers
  
  @objc
  private func handleAudioSessionInterruption(notification: Notification) {
    guard let userInfo = notification.userInfo,
          let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: typeValue)
    else {
      return
    }

    let options = (userInfo[AVAudioSessionInterruptionOptionKey] as? UInt).map {
      AVAudioSession.InterruptionOptions(rawValue: $0)
    }
    // An interruption that only tells that the app was suspended in the background
    // (AVAudioSession.InterruptionReason.appWasSuspended, raw value 1, deprecated in iOS 16)
    // is no loss of audio now, and no .ended follows it, so it sends no onAudioFocusChange.
    let wasSuspended = (userInfo[AVAudioSessionInterruptionReasonKey] as? UInt) == 1

    runOnMainThread { [weak self] in
      guard let self else { return }

      switch type {
      case .began:
        // The interruption deactivated our session — keep the cache honest.
        self.isAudioSessionActive = false
        self.isInterrupted = true
        // Not a system background pause; don't auto-resume after an interruption.
        for player in self.players.allObjects {
          player.wasPlayingInBackground = false
        }
        // The Android counterpart is a loss of audio focus: another app or a call took the audio.
        if !wasSuspended {
          self.emitAudioFocusChange(false)
        }

      case .ended:
        // Interruption ended, check if we should resume audio session
        self.isInterrupted = false
        self.emitAudioFocusChange(true)
        if options?.contains(.shouldResume) == true {
          for player in self.players.allObjects {
            player.wasInterruptedWhilePlaying = false
          }
          self.mixUntilForeground = UIApplication.shared.applicationState != .active
          self.updateAudioSessionConfiguration()
        } else {
          for player in self.players.allObjects {
            player.wasInterruptedWhilePlaying = false
          }
          self.updateAudioSessionConfiguration()
        }

      @unknown default:
        break
      }
    }
  }
  
  /// onAudioFocusChange, as on Android: false to every player when an interruption begins (a
  /// call, another app's audio that does not mix), true when it ends, only to the players that
  /// heard false. The audio session is shared by all players, so all of them hear about it, also
  /// those with mixWithOthers: a call interrupts them too.
  private func emitAudioFocusChange(_ hasAudioFocus: Bool) {
    if hasAudioFocus {
      for player in playersToldInterrupted.allObjects where players.contains(player) {
        player._eventEmitter?.onAudioFocusChange(true)
      }
      playersToldInterrupted.removeAllObjects()
    } else {
      for player in players.allObjects where !playersToldInterrupted.contains(player) {
        playersToldInterrupted.add(player)
        player._eventEmitter?.onAudioFocusChange(false)
      }
    }
  }

  @objc
  private func handleAudioRouteChange(notification: Notification) {
    guard let userInfo = notification.userInfo,
          let reasonValue = userInfo[AVAudioSessionRouteChangeReasonKey] as? UInt,
          let reason = AVAudioSession.RouteChangeReason(rawValue: reasonValue)
    else {
      return
    }

    runOnMainThread { [weak self] in
      guard let self else { return }

      switch reason {
      case .oldDeviceUnavailable:
        // Output device removed (e.g. headphones) — iOS pauses; don't resume onto the speaker.
        for player in self.players.allObjects {
          player.wasPlayingInBackground = false
        }
        self.updateAudioSessionConfiguration()
      case .categoryChange, .override, .wakeFromSleep, .newDeviceAvailable:
        // Reconfigure audio session when route changes
        self.updateAudioSessionConfiguration()
      default:
        break
      }
    }
  }
  
  @objc func applicationWillResignActive(notification: Notification) {
    runOnMainThread { [weak self] in
      guard let self else { return }
      for view in self.videoView.allObjects {
        view.suspendPictureInPictureWhileInactive()
      }

      // Pause all players when the app is about to become inactive
      for player in self.players.allObjects {
        if player.playInBackground || player.playWhenInactive || !player.isPlaying || player.player.isExternalPlaybackActive == true
          || self.isInPictureInPicture(player) {
          continue
        }

        player.pauseForApp()
      }
    }
  }
  
  @objc func applicationDidBecomeActive(notification: Notification) {
    runOnMainThread { [weak self] in
      guard let self else { return }
      for view in self.videoView.allObjects {
        view.restorePictureInPictureWhenActive()
      }

      // Resume all players when the app becomes active
      for player in self.players.allObjects {
        if player.wasAutoPaused {
          try? player.play()
          player.wasAutoPaused = false
        }
      }
    }
  }
  
  @objc func applicationDidEnterBackground(notification: Notification) {
    runOnMainThread { [weak self] in
      guard let self else { return }
      for view in self.videoView.allObjects {
        view.releaseInactiveLayerPlayerInBackground()
      }
      // Pause all players when the app enters background
      for player in self.players.allObjects {
        if self.isInPictureInPicture(player) {
          continue
        }

        if player.playInBackground || player.player.isExternalPlaybackActive == true || !player.isPlaying {
          player.wasPlayingInBackground = player.playInBackground && player.isPlaying
          continue
        }

        player.pauseForApp()
      }
    }
  }

  @objc func applicationWillEnterForeground(notification: Notification) {
    runOnMainThread { [weak self] in
      guard let self else { return }
      for view in self.videoView.allObjects {
        view.reattachInactiveLayerPlayerInForeground()
      }
      // Resume all players when the app enters foreground
      for player in self.players.allObjects {
        if player.wasAutoPaused {
          try? player.play()
          player.wasAutoPaused = false
        } else if player.wasPlayingInBackground && !player.isPlaying {
          // Was playing when backgrounded but the system paused it — resume.
          try? player.play()
        }

        player.wasPlayingInBackground = false
      }

      self.isInterrupted = false
      self.mixUntilForeground = false
      for player in self.players.allObjects {
        player.wasInterruptedWhilePlaying = false
      }

      // Re-assert the session — it may have been deactivated by the system while backgrounded.
      self.updateAudioSessionConfiguration()
    }
  }
}
