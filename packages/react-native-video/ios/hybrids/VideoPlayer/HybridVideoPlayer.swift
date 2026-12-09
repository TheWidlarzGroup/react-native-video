//
//  HybridVideoPlayer.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 09/10/2024.
//

import AVFoundation
import Foundation
import NitroModules

class HybridVideoPlayer: HybridVideoPlayerSpec, NativeVideoPlayerSpec {

  /**
   * Player instance for video playback
   */
  var player: AVPlayer {
    didSet {
      playerObserver?.initializePlayerObservers()
    }
    willSet {
      playerObserver?.invalidatePlayerObservers()
    }
  }

  var playerObserver: VideoPlayerObserver?
  private let sourceLoader = SourceLoader()
  private var storedSource: any HybridVideoPlayerSourceSpec
  private var storedPlayerItem: AVPlayerItem?
  private var storedStatus: VideoPlayerStatus = .idle

  // MARK: - Ad gate state
  //
  // `adController` owns the ad state machine (see AdPlaybackGate). When it is
  // nil - no ad SDK linked, or no `ads` config on the source - the gate is
  // permanently open and everything below behaves exactly as it did before ads
  // existed.
  //
  // Main-thread-only state.

  private(set) var adController: VideoAdControlling?

  /// The user's latched playback intent, tracked separately from `AVPlayer`'s
  /// actual state. While the gate is closed the `AVPlayer` is deliberately not
  /// touched, so its rate cannot be used to remember what JS asked for.
  private var userWantsToPlay = false

  /// The rate JS last asked for. Applied to the `AVPlayer` only once the gate
  /// is open, so a `rate` assignment cannot start content behind an ad.
  private var requestedRate: Double?

  /// A loaded content item that `commitPlayerItem` was not allowed to attach
  /// because the gate was closed. Attached by `adControllerDidOpenGate`.
  private var pendingContentItem: AVPlayerItem?

  /// The single predicate guarding `AVPlayer.replaceCurrentItem(with:)`.
  private var allowsContentAttachment: Bool {
    adController?.allowsContentAttachment ?? true
  }

  /// Points the ad controller at a (possibly new) source's ad config, creating
  /// it on first use. A player whose sources never carry an `ads` config never
  /// builds one, so it pays none of the ad SDK's setup cost.
  ///
  /// Main thread only: ad SDKs build UIKit/WebKit objects in their
  /// initialisers, and Nitro can construct the player off the main thread.
  private func configureAdController(with ads: VideoAdsConfig?) {
    let isNew = adController == nil
    if isNew {
      guard ads != nil else { return }
      adController = VideoAdControllerFactory.make(delegate: self)
    }
    adController?.configure(with: ads)
    if isNew, adController != nil {
      VideoManager.shared.refreshAdContainers(for: self)
    }
  }

  private struct LoadContext {
    let source: any HybridVideoPlayerSourceSpec
    let token: SourceLoader.Token
  }

  private struct LoadedPlayerItem {
    let item: AVPlayerItem
    let context: LoadContext
  }

  // The helpers below run on the JS thread. They only touch state that `sourceLoader`
  // guards with its lock, so they must not wait for the main thread: it is busy installing
  // the previous item exactly when JS creates or re-sources a player (#4820). Everything
  // that needs the main thread (`commitPlayerItem`, `releaseOnMainThread`) is dispatched.
  private func beginLoad() throws -> LoadContext {
    var source: (any HybridVideoPlayerSourceSpec)?
    guard let token = try sourceLoader.begin(onBegin: {
      source = storedSource
    }), let source else { throw CancellationError() }
    return LoadContext(source: source, token: token)
  }

  private func beginLoadIfPlayerItemMissing() throws -> LoadContext? {
    var source: (any HybridVideoPlayerSourceSpec)?
    guard let token = try sourceLoader.begin(
      if: { storedPlayerItem == nil },
      onBegin: { source = storedSource }
    ) else { return nil }
    guard let source else { throw CancellationError() }
    return LoadContext(source: source, token: token)
  }

  private func beginPreloadIfNeeded() throws -> LoadContext? {
    var source: (any HybridVideoPlayerSourceSpec)?
    guard let token = try sourceLoader.begin(
      // After a load that failed before its item existed (status error, no item) a new
      // preload() retries it, as it did while that failure left the status idle.
      if: { storedStatus == .idle || (storedStatus == .error && storedPlayerItem == nil) },
      onBegin: { source = storedSource }
    ) else { return nil }
    guard let source else { throw CancellationError() }
    return LoadContext(source: source, token: token)
  }

  private func replaceSourceAndBeginLoad(
    with newSource: any HybridVideoPlayerSourceSpec
  ) throws -> LoadContext {
    var previousSource: (any HybridVideoPlayerSourceSpec)?
    guard let token = try sourceLoader.begin(onBegin: {
      previousSource = storedSource
      storedSource = newSource
    }), let previousSource else { throw CancellationError() }
    let context = LoadContext(source: newSource, token: token)
    releaseAssetIfNotUsedByCurrentLoad(for: previousSource)
    // The next onAudioTrackChange describes the new source. Without this, a source with the
    // same audio tracks (the next episode, say) has the same signature and gets no event.
    // The signature belongs to the main thread (emitAudioTrackChange); this runs there before
    // the new item is committed, which is queued later.
    DispatchQueue.main.async { [weak self] in
      self?.lastEmittedAudioTrackSignature = nil
    }
    return context
  }

  private func ensureCurrentLoad(_ context: LoadContext) throws {
    guard sourceLoader.isCurrent(context.token) else { throw CancellationError() }
  }

  private func releaseAssetIfNotUsedByCurrentLoad(
    for source: any HybridVideoPlayerSourceSpec
  ) {
    let currentSource = sourceLoader.withState { storedSource }
    guard ObjectIdentifier(currentSource as AnyObject) != ObjectIdentifier(source as AnyObject) else { return }
    releaseAsset(for: source)
  }

  private func releaseAsset(for source: any HybridVideoPlayerSourceSpec) {
    (source as? HybridVideoPlayerSource)?.releaseAsset()
  }

  private func close() -> (any HybridVideoPlayerSourceSpec)? {
    sourceLoader.close(update: { storedSource })
  }

  init(source: (any HybridVideoPlayerSourceSpec)) throws {
    storedSource = source
    self.eventEmitter = HybridVideoPlayerEventEmitter()

    // Initialize AVPlayer with empty item
    self.player = AVPlayer()

    super.init()
    self.playerObserver = VideoPlayerObserver(delegate: self)
    self.playerObserver?.initializePlayerObservers()

    // Ad state lives on the main thread. Queued, not waited for (#5296): an initial load
    // commits its item through MainActor.run later, so the gate is armed before that.
    let ads = source.config.ads
    runOnMainThread { [weak self] in
      self?.configureAdController(with: ads)
    }

    if source.config.initializeOnCreation == true {
      let initialLoadContext = try beginLoad()
      Task {
        do {
          let loadedPlayerItem = try await self.loadPlayerItem(for: initialLoadContext)
          try await self.commitPlayerItem(loadedPlayerItem)
        } catch {
          // No promise to reject: the error status and onError are all the app gets.
          _ = self.loadFailed(error, context: initialLoadContext, emitOnError: true)
        }
      }
    }

    VideoManager.shared.register(player: self)
  }

  deinit {
    guard let releasedSource = close() else { return }
    try? _eventEmitter?.clearAllListeners()
    releaseAsset(for: releasedSource)
    videoRenditionLoadTask?.cancel()
    videoQualityRecheckWorkItem?.cancel()
    // Plugins are told on the main thread, as before. A weak reference formed here is already
    // empty (Swift clears it once deinit starts), so a plugin gets no usable player, as before.
    let destroyed = Weak<NativeVideoPlayer>(value: self)

    // AVFoundation objects are torn down on the main thread, but deinit can run on the JS
    // thread after a garbage collection. Hand them over instead of waiting (#4820). The
    // closure must not capture self, which is going away.
    let player = self.player
    let observer = playerObserver
    let teardown = {
      observer?.invalidatePlayerItemObservers()
      observer?.invalidatePlayerObservers(ownPlayer: player)
      NowPlayingInfoCenterManager.shared.removePlayer(player: player)
      player.replaceCurrentItem(with: nil)
      PluginsRegistry.shared.notifyPlayerDestroyed(destroyed)
    }
    if Thread.isMainThread {
      teardown()
    } else {
      DispatchQueue.main.async(execute: teardown)
    }
  }

  // MARK: - Hybrid Impl

  var source: any HybridVideoPlayerSourceSpec {
    get { sourceLoader.withState { storedSource } }
    set {
      let releasedSource = sourceLoader.cancel {
        let releasedSource = storedSource
        storedSource = newValue
        return releasedSource
      }
      // Re-arm the ad session for the new source, as replaceSourceAsync does. Ad state lives
      // on the main thread. Queued, not waited for (#5296), and before anything of the new
      // source can be committed (that happens through MainActor.run), so the gate is armed
      // first.
      let ads = newValue.config.ads
      runOnMainThread { [weak self] in
        self?.pendingContentItem = nil
        self?.configureAdController(with: ads)
      }
      withExtendedLifetime(releasedSource) {}
    }
  }

  var playerItem: AVPlayerItem? {
    get { sourceLoader.withState { storedPlayerItem } }
    set {
      sourceLoader.withState { storedPlayerItem = newValue }
      if let bufferConfig = source.config.bufferConfig {
        newValue?.setBufferConfig(config: bufferConfig)
      }
    }
  }

  var status: VideoPlayerStatus {
    get { sourceLoader.withState { storedStatus } }
    set {
      let previous = sourceLoader.withState { () -> VideoPlayerStatus in
        let previous = storedStatus
        storedStatus = newValue
        return previous
      }
      if newValue != previous {
        _eventEmitter?.onStatusChange(newValue)
      }
    }
  }

  /// Reports an asynchronous failure of the current item (e.g. a 404): sets the error status
  /// and emits `onError` only on the transition into `.error`, so a failure seen by several
  /// observers is reported once. Load promises reject instead and never call this.
  func reportAsyncError(_ error: Error?) {
    let previous = sourceLoader.withState { () -> VideoPlayerStatus in
      let previous = storedStatus
      storedStatus = .error
      return previous
    }
    guard previous != .error else { return }
    _eventEmitter?.onStatusChange(.error)
    let failure = PlayerError.playbackFailed(error: error)
    _eventEmitter?.onError(PlayerErrorEvent(code: failure.code, message: failure.message))
  }

  /// A load that failed before its player item existed (the asset, a plugin or the
  /// subtitle composition threw). The player goes to the error status, as for a playback
  /// failure and as on Android, and the returned error is a library error
  /// (`player/playback-failed` with the NSError domain, code and description when it was
  /// not one already). Loads started from JS reject with it and `wrapLoad` reports it to
  /// `onError` once; `emitOnError` is for the load on creation, which has no promise.
  /// A superseded or cancelled load changes nothing and becomes `player/cancelled`.
  private func loadFailed(_ error: Error, context: LoadContext, emitOnError: Bool = false)
    -> Error
  {
    let videoError: Error
    if let runtimeError = error as? RuntimeError,
      case let .error(withMessage: message) = runtimeError,
      message.hasPrefix("{%@")
    {
      if message.contains("/cancelled::") { return error }
      videoError = error
    } else if error is CancellationError {
      return PlayerError.cancelled.error()
    } else {
      videoError = PlayerError.playbackFailed(error: error).error()
    }

    // Checked and set under one lock: a newer load that begins in between must not get the
    // error status of this one. Cancelling a load can surface as another error than
    // `CancellationError` (URLError.cancelled from a plugin, an AVError), so whatever a
    // superseded load failed with, it was superseded.
    guard let previous = try? sourceLoader.commit(context.token, update: { () -> VideoPlayerStatus in
      let previous = storedStatus
      storedStatus = .error
      storedPlayerItem = nil
      return previous
    }) else { return PlayerError.cancelled.error() }
    settleAfterFailedLoad(context)
    guard previous != .error else { return videoError }
    _eventEmitter?.onStatusChange(.error)
    if emitOnError {
      _eventEmitter?.onError(PlayerErrorEvent(videoError))
    }
    return videoError
  }

  /// After a load that failed before its item existed, the player may still have the item of
  /// the previous source. It must not play on: its progress would take the status back to
  /// ready, and a later `initialize()` or `preload()` would find an item and load nothing.
  /// Also without one, `play()` during the load reported buffering: nothing is coming now.
  private func settleAfterFailedLoad(_ context: LoadContext) {
    DispatchQueue.main.async { [weak self] in
      // A newer load installs its own item, on this thread too.
      guard let self, self.sourceLoader.isCurrent(context.token), self.playerItem == nil else {
        return
      }
      if self.player.currentItem != nil {
        self.player.replaceCurrentItem(with: nil)
      }
      self.isCurrentlyBuffering = false
      self.updateAndEmitPlaybackState()
    }
  }

  var isReleased: Bool { sourceLoader.isClosed }

  var eventEmitter: HybridVideoPlayerEventEmitterSpec
  var _eventEmitter: HybridVideoPlayerEventEmitter? {
    return eventEmitter as? HybridVideoPlayerEventEmitter
  }

  var volume: Double {
    set {
      // JS ignores non-finite values and clamps the rest; this guards callers that bypass it
      guard newValue.isFinite else { return }
      player.volume = Float(min(max(newValue, 0), 1))
      notifyAdOfContentAudio()
    }
    get {
      return Double(player.volume)
    }
  }

  var muted: Bool {
    set {
      player.isMuted = newValue
      notifyAdOfContentAudio()
    }
    get {
      return player.isMuted
    }
  }

  var currentTime: Double {
    set {
      // Time is counted from `cropStart` when the source is cropped, and a seek past the
      // end (or past `cropEnd`) stops there. The duration is NaN while unknown and for
      // live streams: no upper bound then.
      // With no item yet (the source is still opening, e.g. a slow server) AVPlayer drops
      // the seek. It waits for `.readyToPlay` instead, as in v6.
      // The latest call wins: a pending seek or report from an older call is dropped.
      // NaN is no position (JS ignores it too); max(0, NaN) would seek to the start.
      guard !newValue.isNaN else { return }
      guard player.currentItem != nil else {
        setPendingSeek(newValue)
        return
      }
      var target = max(0, newValue)
      if let croppedDuration = player.currentItem?.croppedDuration, croppedDuration.isFinite {
        target = min(target, croppedDuration)
      }
      // +Infinity with no known end (a live stream, a source that has not loaded yet) is
      // no position: AVPlayer would not seek at all. Checked before the pending seek is
      // dropped, so an ignored call does not cancel an earlier seek's report.
      guard target.isFinite else { return }
      clearPendingSeek()
      let cropStart = player.currentItem?.cropStartSeconds ?? 0
      // `onSeek` comes once the seek is done, with the position the player is at then, as
      // in v6: before the duration is known (a seek before `onLoad`) or for a live stream
      // the target alone cannot say where the player stops. A seek that a newer one
      // interrupted reports nothing; the newer one reports where the player lands.
      player.seek(
        to: CMTime(seconds: target + cropStart, preferredTimescale: 1000),
        toleranceBefore: .zero,
        toleranceAfter: .zero
      ) { [weak self] finished in
        guard finished, let self else { return }
        guard self.player.currentItem?.status == .readyToPlay else {
          self.markSeekReportPending()
          return
        }
        self.reportSeekPosition()
      }
    }
    get {
      // No item attached (before the first load, or while a pre-roll ad plays and the gate
      // withholds the content item) makes the time invalid, which reads as NaN. Report 0,
      // as Android does.
      if let item = player.currentItem {
        return item.croppedCurrentTime.isFinite ? item.croppedCurrentTime : 0
      }
      let time = player.currentTime()
      return time.isNumeric ? time.seconds : 0
    }
  }

  var duration: Double {
    player.currentItem?.croppedDuration ?? Double.nan
  }

  var rate: Double {
    set {
      // JS ignores non-finite values; this guards callers that bypass it
      guard newValue.isFinite else { return }

      // Assigning `player.rate` starts playback as a side effect, so this
      // setter has to go through the gate too - otherwise `rate = 1` would be
      // a back door straight past a pending ad decision.
      requestedRate = newValue

      guard allowsContentAttachment else { return }

      // AVPlayer can get stuck when its rate changes in the first milliseconds of playback: it
      // reports .playing, but its clock stays at 0. This is a race in AVFoundation, reproduced
      // without this library (iOS 18.1 simulator, 15 of 240 loads). It did not happen when the
      // rate was set before play() or once the clock was running. Not worked around here.
      let value = Float(newValue)
      sendPlaybackWrite(
        expect: { state in
          state.rate = value
          // play() starts at the last rate that was not 0 (defaultRate below)
          if value != 0 {
            state.requestedRate = value
          }
        },
        { hybridPlayer in
          // A rate of 0 only pauses: `play()` starts at `defaultRate`, so 0 there would keep the
          // player paused. It starts again at the last rate, as on Android.
          if #available(iOS 16.0, tvOS 16.0, *), value != 0 {
            hybridPlayer.player.defaultRate = value
          }
          hybridPlayer.player.rate = value
        }
      )
    }
    get {
      return Double(withPublishedPlayback { $0.rate })
    }
  }

  // MARK: - Playback control on the main thread
  //
  // Before iOS 16 AVPlayer's play(), pause() and rate belong to the main thread (AVPlayer.h marks
  // them NS_SWIFT_NONISOLATED only when deploying to iOS 16 or later), and v7 supports iOS 15.1.
  // JS calls them on its own thread, so they are sent to the main thread in the order JS made
  // them. JS reads `rate` and `isPlaying` from a copy: a write updates it at once, so a read right
  // after a write gives what was written, and the main thread puts AVPlayer's own rate there once
  // no write is waiting. volume, muted and seeking are NS_SWIFT_NONISOLATED in the SDK and stay on
  // the calling thread.

  private struct PublishedPlayback {
    /// AVPlayer's rate as JS sees it: 0 while paused.
    var rate: Float = 0
    /// The last rate other than 0. play() starts at it on iOS 16 and later (`defaultRate`).
    var requestedRate: Float = 1
    /// Writes sent to the main thread and not applied yet. While there are any, `rate` is what
    /// the last of them will leave, not what AVPlayer reports now.
    var pendingWrites = 0
  }

  private let publishedPlaybackLock = NSLock()
  private var publishedPlayback = PublishedPlayback()

  private func withPublishedPlayback<T>(_ body: (inout PublishedPlayback) -> T) -> T {
    publishedPlaybackLock.lock()
    defer { publishedPlaybackLock.unlock() }
    return body(&publishedPlayback)
  }

  /// Applies `write` on the main thread after every write sent before it, and sets the copy JS
  /// reads to the state the write will leave (`expect`). On the main thread with no write
  /// waiting, `write` runs at once, as before.
  private func sendPlaybackWrite(
    expect: (inout PublishedPlayback) -> Void,
    _ write: @escaping @MainActor (HybridVideoPlayer) -> Void
  ) {
    let runNow = withPublishedPlayback { state -> Bool in
      expect(&state)
      let runNow = Thread.isMainThread && state.pendingWrites == 0
      if !runNow {
        state.pendingWrites += 1
      }
      return runNow
    }

    if runNow {
      MainActor.assumeIsolated {
        write(self)
        publishRate(player.rate)
      }
      return
    }

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      MainActor.assumeIsolated {
        // A write JS sent before release() has nothing left to act on.
        if !self.isReleased {
          write(self)
        }
        self.withPublishedPlayback { $0.pendingWrites -= 1 }
        self.publishRate(self.player.rate)
      }
    }
  }

  /// Puts AVPlayer's rate into the copy JS reads, unless a write from JS is still waiting.
  /// Called on the main thread after each write and when AVPlayer reports a rate change.
  func publishRate(_ rate: Float) {
    withPublishedPlayback { state in
      if state.pendingWrites == 0 {
        state.rate = rate
      }
    }
  }

  var loop: Bool = false {
    didSet {
      // A player that stops at the end cannot be started again from the background
      player.actionAtItemEnd = loop ? .none : .pause
    }
  }

  var mixAudioMode: MixAudioMode = .auto {
    didSet {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  var ignoreSilentSwitchMode: IgnoreSilentSwitchMode = .auto {
    didSet {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  var playInBackground: Bool = false {
    didSet {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  var playWhenInactive: Bool = false

  // iOS default: 500 ms, as before this option existed. Android uses 250 ms.
  var progressUpdateInterval: Double = VideoPlayerObserver.defaultProgressUpdateInterval {
    didSet {
      guard progressUpdateInterval.isFinite, progressUpdateInterval > 0 else {
        progressUpdateInterval = oldValue
        return
      }
      playerObserver?.progressUpdateInterval = progressUpdateInterval
    }
  }

  var disableAudioSessionManagement: Bool = false {
    didSet {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  // Kept on the AVPlayer itself; AVPlayer's default is false
  var usesExternalPlaybackWhileExternalScreenIsActive: Bool {
    get {
      #if os(visionOS)
        return false
      #else
        return player.usesExternalPlaybackWhileExternalScreenIsActive
      #endif
    }
    set {
      #if !os(visionOS)
        player.usesExternalPlaybackWhileExternalScreenIsActive = newValue
      #endif
    }
  }

  var allowsExternalPlayback: Bool {
    get {
      return player.allowsExternalPlayback
    }
    set {
      player.allowsExternalPlayback = newValue
    }
  }

  var audioOutput: AudioOutput = .speaker {
    didSet {
      VideoManager.shared.requestAudioSessionUpdate()
    }
  }

  var wasAutoPaused: Bool = false

  /// Seek state that the `currentTime` setter writes on the JS thread and `.readyToPlay`
  /// reads on the main thread, hence the lock. Use the helpers below.
  private let pendingSeekLock = NSLock()
  /// A seek asked for before the player had an item, made at `.readyToPlay`.
  private var seekPendingUntilItem: Double?
  /// A seek finished before the item was ready to play. AVPlayer then reports it done at
  /// the target at once, also past the end, so `onSeek` waits for `.readyToPlay`.
  private var seekReportPendingUntilReady = false

  /// Remembers a seek asked for before there is an item; it replaces any older one.
  func setPendingSeek(_ target: Double) {
    pendingSeekLock.lock()
    seekPendingUntilItem = target
    seekReportPendingUntilReady = false
    pendingSeekLock.unlock()
  }

  /// Drops any pending seek and report: a newer seek or a new source.
  func clearPendingSeek() {
    pendingSeekLock.lock()
    seekPendingUntilItem = nil
    seekReportPendingUntilReady = false
    pendingSeekLock.unlock()
  }

  func markSeekReportPending() {
    pendingSeekLock.lock()
    seekReportPendingUntilReady = true
    pendingSeekLock.unlock()
  }

  /// Returns the pending seek and report, and clears both.
  func takePendingSeek() -> (target: Double?, report: Bool) {
    pendingSeekLock.lock()
    defer { pendingSeekLock.unlock() }
    let pending = (target: seekPendingUntilItem, report: seekReportPendingUntilReady)
    seekPendingUntilItem = nil
    seekReportPendingUntilReady = false
    return pending
  }

  var wasInterruptedWhilePlaying: Bool = false

  /// Whether the player was playing when backgrounded — used to resume it on
  /// return if the system paused background playback.
  var wasPlayingInBackground: Bool = false

  // Text track selection state
  private var selectedExternalTrackIndex: Int? = nil

  /// A subtitle choice from `selectTextTrack` on a media selection group (HLS, also with
  /// external subtitles) that playback has not run with yet. When playback starts AVFoundation
  /// applies its own selection criteria and can drop a choice made before that: nothing is
  /// drawn and `selectedTrack` reads nil. The choice is made again once playback runs (see
  /// `reapplyPendingTextTrackSelection`). `.some(nil)` is an explicit "no subtitles".
  /// `selectTextTrack` runs on the JS thread and the re-apply on the main thread, hence the lock.
  private struct PendingLegibleSelection {
    let option: AVMediaSelectionOption?
    weak var item: AVPlayerItem?
    /// The choice has been selected on the ready item with automatic selection off (the hold).
    var isInPlace = false
  }
  private var pendingLegibleSelection: PendingLegibleSelection?
  private let pendingLegibleSelectionLock = NSLock()

  /// AVFoundation's automatic media selection is off for `item` since a `selectTextTrack`.
  /// It applies its own criteria up to some tens of milliseconds after playback starts, when
  /// the choice above has already been seen playing, and would turn it off for good. Off only
  /// from when the item is ready until playback has run for `automaticSelectionHoldSeconds`: a
  /// choice made in the native controls meanwhile stays, and `selectMediaOptionAutomatically`
  /// needs it on.
  private struct AutomaticSelectionHold {
    weak var item: AVPlayerItem?
    /// When playback was seen running, nil while it does not run.
    var playingSince: CFTimeInterval?
    /// `selectAudioTrack` asked for the automatic audio track meanwhile.
    var automaticAudioRequested = false
  }
  private var automaticSelectionHold: AutomaticSelectionHold?
  private static let automaticSelectionHoldSeconds: CFTimeInterval = 1

  /// After the hold's release turns automatic selection on and selects the subtitle again, iOS 27
  /// can still turn it off for a few milliseconds before that choice is back (now and then; not
  /// seen on iOS 26). Until `selectionSettleSeconds` later, a change of the subtitle
  /// selection and an emptied subtitle are reported only if they last, so the app gets no
  /// `onTrackChange(null)` and `onTextTrackDataChanged([])` for a drop that is undone at once.
  /// A `selectTextTrack` ends it. Guarded by `pendingLegibleSelectionLock`.
  private struct SelectionSettle {
    weak var item: AVPlayerItem?
    let until: CFTimeInterval
  }
  private var selectionSettle: SelectionSettle?
  private static let selectionSettleSeconds: CFTimeInterval = 0.3

  /// The subtitle (legible) media selection group of the current item. The selection check runs
  /// on every progress tick, and `mediaSelectionGroup(forMediaCharacteristic:)` is a
  /// synchronous call on the main thread there, so the group is loaded once per item
  /// (asynchronously when the item is set, see `preloadLegibleGroup`) and read from here.
  /// `getAvailableTextTracks()` and `selectedTrack` run on the JS thread too, hence the lock.
  private struct LegibleGroupCache {
    weak var item: AVPlayerItem?
    let group: AVMediaSelectionGroup?
  }
  private var legibleGroupCache: LegibleGroupCache?
  private let legibleGroupCacheLock = NSLock()

  /// The legible group of `item`: from the cache, or loaded now (and cached) when the
  /// asynchronous load has not finished yet. Same value as
  /// `item.asset.mediaSelectionGroup(forMediaCharacteristic: .legible)`.
  func legibleGroup(of item: AVPlayerItem) -> AVMediaSelectionGroup? {
    legibleGroupCacheLock.lock()
    if let cache = legibleGroupCache, cache.item === item {
      legibleGroupCacheLock.unlock()
      return cache.group
    }
    legibleGroupCacheLock.unlock()

    let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: .legible)
    storeLegibleGroup(group, for: item)
    return group
  }

  private func storeLegibleGroup(_ group: AVMediaSelectionGroup?, for item: AVPlayerItem) {
    legibleGroupCacheLock.lock()
    legibleGroupCache = LegibleGroupCache(item: item, group: group)
    legibleGroupCacheLock.unlock()
  }

  /// Forgets the cached group; the next item gets its own.
  func clearLegibleGroupCache() {
    legibleGroupCacheLock.lock()
    legibleGroupCache = nil
    legibleGroupCacheLock.unlock()
  }

  /// Loads the legible group of a new item off the main thread, so the first read on a progress
  /// tick finds it cached.
  func preloadLegibleGroup(of item: AVPlayerItem) {
    guard #available(iOS 15, tvOS 15, *) else { return }
    Task { [weak self, weak item] in
      guard let item,
        let group = try? await item.asset.loadMediaSelectionGroup(for: .legible)
      else { return }
      guard let self, self.player.currentItem === item else { return }
      self.storeLegibleGroup(group, for: item)
    }
  }

  private func selectLegibleOption(
    _ option: AVMediaSelectionOption?,
    in group: AVMediaSelectionGroup,
    of item: AVPlayerItem
  ) {
    pendingLegibleSelectionLock.lock()
    automaticSelectionHold = AutomaticSelectionHold(
      item: item,
      automaticAudioRequested: automaticSelectionHold?.automaticAudioRequested ?? false
    )
    selectionSettle = nil
    pendingLegibleSelectionLock.unlock()
    applyAutomaticSelectionHold(to: item)
    item.select(option, in: group)
    let isInPlace = isAutomaticSelectionOff(for: item)
    pendingLegibleSelectionLock.lock()
    pendingLegibleSelection = PendingLegibleSelection(
      option: option, item: item, isInPlace: isInPlace)
    pendingLegibleSelectionLock.unlock()
  }

  /// Main thread. Makes a choice from `selectTextTrack` stick across the start of playback:
  /// selects it again when AVFoundation has changed it, and forgets it once playback runs with
  /// it and the hold is released, so a later choice in the native controls is not overridden.
  func reapplyPendingTextTrackSelection() {
    pendingLegibleSelectionLock.lock()
    let pending = pendingLegibleSelection
    pendingLegibleSelectionLock.unlock()
    guard let pending else { return }

    guard let item = player.currentItem, item === pending.item,
      let group = legibleGroup(of: item)
    else {
      clearPendingLegibleSelection(ifStill: pending)
      return
    }

    let current = item.currentMediaSelection.selectedMediaOption(in: group)
    if current != pending.option {
      // Another subtitle is the user's choice in the native controls, newer than the app's
      // (#5360): it stays. Only a drop to none is AVFoundation's, and that one is undone.
      if isOtherChoice(current, than: pending, in: item) {
        clearPendingLegibleSelection(ifStill: pending)
        return
      }
      item.select(pending.option, in: group)
    } else if player.timeControlStatus == .playing, !isAutomaticSelectionHeld(for: item) {
      // Kept while the hold runs, not only until the first playing tick: on iOS 26 a seek right
      // after the start (an app that restores the position at onLoad) still drops the choice for
      // a moment, and it must be selected again then, without a report of the drop.
      clearPendingLegibleSelection(ifStill: pending)
      return
    }
    if !pending.isInPlace, isAutomaticSelectionOff(for: item) {
      markPendingLegibleSelectionInPlace(ifStill: pending)
    }
  }

  /// Whether the hold has turned AVFoundation's automatic selection off for the ready `item`.
  private func isAutomaticSelectionOff(for item: AVPlayerItem) -> Bool {
    item.status == .readyToPlay && !player.appliesMediaSelectionCriteriaAutomatically
      && isAutomaticSelectionHeld(for: item)
  }

  private func markPendingLegibleSelectionInPlace(ifStill pending: PendingLegibleSelection) {
    pendingLegibleSelectionLock.lock()
    if pendingLegibleSelection?.item === pending.item,
      pendingLegibleSelection?.option === pending.option
    {
      pendingLegibleSelection?.isInPlace = true
    }
    pendingLegibleSelectionLock.unlock()
  }

  /// Whether the hold of `AutomaticSelectionHold` is on for `item` (playback has not run for
  /// `automaticSelectionHoldSeconds` with the choice yet).
  private func isAutomaticSelectionHeld(for item: AVPlayerItem) -> Bool {
    pendingLegibleSelectionLock.lock()
    defer { pendingLegibleSelectionLock.unlock() }
    return automaticSelectionHold?.item === item
  }

  /// Only for a ready item: before that AVFoundation picks the audio track by the system language.
  /// Called by `selectTextTrack`, and from the `.readyToPlay` hook for a choice made earlier.
  func applyAutomaticSelectionHold(to item: AVPlayerItem) {
    pendingLegibleSelectionLock.lock()
    let isHeld = automaticSelectionHold?.item === item
    pendingLegibleSelectionLock.unlock()
    if isHeld, item.status == .readyToPlay {
      player.appliesMediaSelectionCriteriaAutomatically = false
    }
  }

  /// Main thread. Turns AVFoundation's automatic media selection on again once playback has run
  /// with the choice from `selectTextTrack`, or its item is not the current one any more.
  func releaseAutomaticSelectionHold() {
    pendingLegibleSelectionLock.lock()
    guard let hold = automaticSelectionHold else {
      pendingLegibleSelectionLock.unlock()
      return
    }
    // nil when the item is gone or replaced
    let item = player.currentItem === hold.item ? hold.item : nil
    if item != nil {
      guard player.timeControlStatus == .playing else {
        automaticSelectionHold?.playingSince = nil
        pendingLegibleSelectionLock.unlock()
        return
      }
      // Not the item's time: a seek would end it at once.
      let now = CACurrentMediaTime()
      let since = hold.playingSince ?? now
      if now - since < Self.automaticSelectionHoldSeconds {
        automaticSelectionHold?.playingSince = since
        pendingLegibleSelectionLock.unlock()
        return
      }
    }
    automaticSelectionHold = nil
    pendingLegibleSelectionLock.unlock()

    // On iOS 27 turning it on applies the criteria at once, also to a group with a choice, so the
    // selections are made again. Read now, they include one made in the native controls meanwhile.
    var selections: [(group: AVMediaSelectionGroup, option: AVMediaSelectionOption?)] = []
    if let item {
      if let group = legibleGroup(of: item) {
        selections.append((group, item.currentMediaSelection.selectedMediaOption(in: group)))
        beginSelectionSettle(for: item)
      }
      if let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: .audible),
        let option = item.currentMediaSelection.selectedMediaOption(in: group),
        requestedAudioTrackId != nil
          || (!hold.automaticAudioRequested && option != group.defaultOption)
      {
        selections.append((group, option))
      }
    }
    player.appliesMediaSelectionCriteriaAutomatically = true
    for selection in selections {
      item?.select(selection.option, in: selection.group)
    }
    if item != nil, hold.automaticAudioRequested, requestedAudioTrackId == nil {
      applyAudioTrackSelection()
    }
    // `selectTextTrack` may have started a new hold meanwhile; its choice is still pending.
    if let item = player.currentItem { applyAutomaticSelectionHold(to: item) }
  }

  /// Whether the current item's subtitle selection differs from a `selectTextTrack` choice that
  /// is still pending. On iOS 26 AVFoundation turns the choice off for a few milliseconds when the
  /// item gets going after it (a `selectTextTrack` at `onLoad`, with a seek or `play()` there),
  /// before the hold above is in play; `reapplyPendingTextTrackSelection` selects it again on the
  /// next tick. Until then the drop is not reported, so the app gets no `onTrackChange(null)` for
  /// it. The selection the app asked for is reported once it is back.
  var isPendingSelectionOverridden: Bool {
    pendingLegibleSelectionLock.lock()
    let pending = pendingLegibleSelection
    pendingLegibleSelectionLock.unlock()
    guard let pending, let item = player.currentItem, item === pending.item,
      let group = legibleGroup(of: item)
    else { return false }
    let current = item.currentMediaSelection.selectedMediaOption(in: group)
    return current != pending.option && !isOtherChoice(current, than: pending, in: item)
  }

  /// Whether `current` is a subtitle chosen instead of the pending one, not a drop of it: another
  /// option (the native controls' menu can only pick one on a ready item). AVFoundation's own
  /// changes around the start and a seek turn the subtitle off (none), they don't pick another.
  /// After `selectTextTrack(null)` a subtitle is the user's pick only once "none" is in place
  /// with automatic selection off: before that it is AVFoundation's own choice at load, which the
  /// app's "none" replaces, and with automatic selection on AVFoundation can pick one itself.
  private func isOtherChoice(
    _ current: AVMediaSelectionOption?,
    than pending: PendingLegibleSelection,
    in item: AVPlayerItem
  ) -> Bool {
    guard let current, current != pending.option, item.status == .readyToPlay else {
      return false
    }
    if pending.option != nil { return true }
    return pending.isInPlace && isAutomaticSelectionOff(for: item)
  }

  /// Main thread. Opens the window of `SelectionSettle` for `item`.
  private func beginSelectionSettle(for item: AVPlayerItem) {
    pendingLegibleSelectionLock.lock()
    selectionSettle = SelectionSettle(
      item: item, until: CACurrentMediaTime() + Self.selectionSettleSeconds)
    pendingLegibleSelectionLock.unlock()
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.selectionSettleSeconds) { [weak self] in
      self?.endSelectionSettleIfDue()
    }
  }

  /// Whether a subtitle change is held back now (see `SelectionSettle`).
  var isSettlingSelection: Bool {
    pendingLegibleSelectionLock.lock()
    let settle = selectionSettle
    pendingLegibleSelectionLock.unlock()
    guard let settle, let item = settle.item else { return false }
    return item === player.currentItem && CACurrentMediaTime() < settle.until
  }

  /// Main thread. Closes a window that has run its time and reports what the subtitle settled on.
  private func endSelectionSettleIfDue() {
    pendingLegibleSelectionLock.lock()
    // A millisecond of slack: the timer and `until` are taken a moment apart.
    guard let settle = selectionSettle, CACurrentMediaTime() + 0.001 >= settle.until else {
      // Ended by `selectTextTrack`, or a later window is open: that one ends on its own.
      pendingLegibleSelectionLock.unlock()
      return
    }
    selectionSettle = nil
    pendingLegibleSelectionLock.unlock()
    emitSelectedTextTrackIfChanged()
    if isTextTrackClearHeld {
      clearTextTrackDataIfShown()
    }
  }

  private func clearPendingLegibleSelection(ifStill pending: PendingLegibleSelection) {
    pendingLegibleSelectionLock.lock()
    // A newer choice from JS may have arrived in the meantime; keep that one.
    if pendingLegibleSelection?.item === pending.item,
      pendingLegibleSelection?.option === pending.option
    {
      pendingLegibleSelection = nil
    }
    pendingLegibleSelectionLock.unlock()
  }
  // The text track last reported by onTrackChange, nil for none.
  private var emittedTextTrackId: String? = nil
  // Whether the last onTextTrackDataChanged reported text (a `[]` is due when it goes away).
  var isTextTrackDataShown = false
  // The text last reported, and whether its `[]` waits for the selection to settle.
  var shownTextTrackData: [String] = []
  var isTextTrackClearHeld = false

  // MARK: - Video track (quality) selection state
  //
  // Main-thread-only, like the ad gate state above. Quality selection is a pure
  // imperative call on the live player: nothing here touches `source` or
  // `bufferConfig`, so a quality pick can never make JS recreate the player.

  /// The id the user pinned through `selectVideoTrack`, or nil for automatic.
  /// Deliberately outlives the `AVPlayerItem` it was applied to - it is a
  /// request about the source, and every source replacement builds a new item.
  private var requestedVideoTrackId: String? {
    didSet { publishVideoTracks() }
  }

  /// The current source's rendition ladder, best first. Empty for non-HLS
  /// sources, and until the master playlist has been fetched.
  private var cachedVideoRenditions: [VideoRendition] = [] {
    didSet { publishVideoTracks() }
  }

  /// Which URL `cachedVideoRenditions` describes. Fetching the master playlist
  /// is a real extra HTTP request (AVPlayer fetches it too but exposes none of
  /// it), so it is done once per source.
  private var cachedVideoRenditionsURL: URL?
  /// The headers that fetch was made with, so replacing a source with the same
  /// URL but different headers (e.g. a refreshed token) fetches again.
  private var cachedVideoRenditionsHeaders: [String: String] = [:]
  private var videoRenditionLoadTask: Task<Void, Never>?

  /// The rendition actually on screen, nearest-matched from the access log.
  private var activeVideoTrackId: String?

  /// True while caps written by a pin are still on the item. Returning to Auto
  /// needs to know it has something to undo, by which point
  /// `requestedVideoTrackId` is already nil.
  private var hasPinnedVideoQuality = false

  private var videoQualityRecheckWorkItem: DispatchWorkItem?

  // MARK: - Audio track selection state
  //
  // Main-thread-only. Alternate audio renditions are a real AVFoundation media
  // selection group, exactly like text tracks, so a pick is an exact switch
  // rather than a hint to an ABR algorithm. There is nothing to approximate,
  // hence no requested/active split and no recheck timer.

  /// The id the user asked for through `selectAudioTrack`, or nil for
  /// automatic. Kept only because a call can legitimately arrive before the
  /// asset's media selection groups exist (nothing to select in yet), in which
  /// case it is replayed from the `.readyToPlay` hook.
  private var requestedAudioTrackId: String?

  /// Dedupe key for `onAudioTrackChange`. The emission points below fire more
  /// often than the track set actually changes.
  private var lastEmittedAudioTrackSignature: String?

  /// The acknowledgement a `selectAudioTrack()` with no id still owes (see
  /// `acknowledgeAudioTrackSelection`).
  private struct PendingAutomaticAudioAck {
    /// The item the automatic selection was asked of.
    weak var item: AVPlayerItem?
    /// The track that was selected when it was asked for.
    let previousTrackId: String?
    let fallback: DispatchWorkItem
  }

  /// Main thread only.
  private var pendingAutomaticAudioAck: PendingAutomaticAudioAck?

  /// How long an automatic selection may take before it is acknowledged anyway. AVFoundation
  /// applies one within milliseconds; the wait only runs out when it keeps the track that was
  /// already selected, and so posts no change.
  private static let automaticAudioAckFallbackSeconds: TimeInterval = 1.0

  // MARK: - Published track state
  //
  // The track state above lives on the main thread, and JS reads it through getters. A
  // getter that hops to the main thread blocks the JS thread for as long as the main thread
  // is busy (#4820). So the main thread publishes a copy here whenever the state changes,
  // and the getters read the copy.

  private struct PublishedTracks {
    var videoRenditions: [VideoRendition] = []
    var selectedVideoTrackId: String?
    /// `selectVideoTrack` calls made from JS that the main thread has not applied yet.
    /// While there are any, `selectedVideoTrackId` is what JS asked for last.
    var pendingVideoSelections = 0

    var audioTracks: [AudioTrack] = []
    var selectedAudioTrackId: String?
    /// Same as `pendingVideoSelections`, for `selectAudioTrack`.
    var pendingAudioSelections = 0
  }

  private let publishedTracksLock = NSLock()
  private var publishedTracks = PublishedTracks()

  private func withPublishedTracks<T>(_ body: (inout PublishedTracks) -> T) -> T {
    publishedTracksLock.lock()
    defer { publishedTracksLock.unlock() }
    return body(&publishedTracks)
  }

  /// Main thread only.
  private func publishVideoTracks() {
    withPublishedTracks {
      $0.videoRenditions = cachedVideoRenditions
      if $0.pendingVideoSelections == 0 {
        $0.selectedVideoTrackId = requestedVideoTrackId
      }
    }
  }

  /// Main thread only.
  private func publishAudioTracks(_ tracks: [AudioTrack], selectedTrackId: String?) {
    withPublishedTracks {
      $0.audioTracks = tracks
      if $0.pendingAudioSelections == 0 {
        $0.selectedAudioTrackId = selectedTrackId
      }
    }
  }

  var isCurrentlyBuffering: Bool = false

  /// The value the last `onBuffer` event carried, so the event is sent when buffering starts
  /// or stops and not every time the playback state is re-evaluated.
  var lastReportedBuffering: Bool?
  var lastReportedPlaybackState: (isPlaying: Bool, isBuffering: Bool)?

  /// What the last `onVolumeChange` carried, at first AVPlayer's defaults (see
  /// `emitVolumeChangeIfChanged`).
  var reportedVolume: (volume: Float, muted: Bool) = (1, false)
  let reportedVolumeLock = NSLock()

  // Set while redrawPausedTextCue() moves the paused position, so that step is not reported as buffering
  var isRedrawingTextCue = false

  // A style change alone only reaches the next cue: moving the paused position by 1/90000 s
  // redraws the one on screen. Re-selecting the track does it too, but hides the cue on HLS.
  func redrawPausedTextCue() {
    guard let currentItem = player.currentItem, player.rate == 0 else { return }
    let step = CMTime(value: 1, timescale: 90000)
    var target = CMTimeAdd(currentItem.currentTime(), step)
    if currentItem.duration.isNumeric && target > currentItem.duration {
      target = CMTimeSubtract(currentItem.currentTime(), step)
    }
    isRedrawingTextCue = true
    player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async { self?.isRedrawingTextCue = false }
    }
  }

  var isPlaying: Bool {
    // An ad break counts as playing: the content player is deliberately paused
    // underneath it, but lifecycle handling (VideoManager) must still treat the
    // player as active so that backgrounding pauses the ad and returning
    // resumes it.
    return withPublishedPlayback { $0.rate } != 0 || adController?.isPlayingAd == true
  }

  // MARK: - Ads

  var isPlayingAd: Bool {
    return adController?.isPlayingAd ?? false
  }

  var adState: VideoAdState {
    return adController?.adState ?? .idle
  }

  var showNotificationControls: Bool = false {
    didSet {
      if showNotificationControls {
        NowPlayingInfoCenterManager.shared.registerPlayer(player: player)
      } else {
        NowPlayingInfoCenterManager.shared.removePlayer(player: player)
      }
    }
  }

  func initialize() throws -> Promise<Void> {
    let context: LoadContext?
    do {
      context = try beginLoadIfPlayerItemMissing()
    } catch {
      let promise = Promise<Void>()
      promise.reject(withError: PlayerError.cancelled.error())
      return promise
    }

    guard let context else {
      let promise = Promise<Void>()
      promise.resolve(withResult: ())
      return promise
    }

    return Promise.async { [weak self] in
      guard let self else {
        throw LibraryError.deallocated(objectName: "HybridVideoPlayer").error()
      }

      do {
        let loadedPlayerItem = try await self.loadPlayerItem(for: context)
        try await self.commitPlayerItem(loadedPlayerItem)
      } catch {
        throw self.loadFailed(error, context: context)
      }
    }
  }

  func release() {
    guard let releasedSource = close() else { return }

    try? _eventEmitter?.clearAllListeners()
    releaseAsset(for: releasedSource)

    // Always defer teardown by one main-loop turn. AVPlayer and plugin callbacks can
    // synchronously re-enter release while their own lifecycle transition is in progress.
    DispatchQueue.main.async { [self] in
      releaseOnMainThread()
    }
  }

  private func releaseOnMainThread() {
    // Ads first: a live IMAAdsManager can asynchronously touch the player (and
    // its own internal one) while the rest of this teardown runs.
    adController?.destroy()
    adController = nil
    pendingContentItem = nil
    userWantsToPlay = false

    videoRenditionLoadTask?.cancel()
    videoRenditionLoadTask = nil
    videoQualityRecheckWorkItem?.cancel()
    videoQualityRecheckWorkItem = nil
    cachedVideoRenditions = []
    cachedVideoRenditionsURL = nil
    cachedVideoRenditionsHeaders = [:]
    activeVideoTrackId = nil
    requestedVideoTrackId = nil
    hasPinnedVideoQuality = false

    requestedAudioTrackId = nil
    lastEmittedAudioTrackSignature = nil
    pendingAutomaticAudioAck?.fallback.cancel()
    pendingAutomaticAudioAck = nil
    publishAudioTracks([], selectedTrackId: nil)

    playerObserver?.invalidatePlayerItemObservers()
    playerObserver?.invalidatePlayerObservers()
    playerObserver = nil
    clearLegibleGroupCache()

    NowPlayingInfoCenterManager.shared.removePlayer(player: player)
    playerItem = nil
    player.replaceCurrentItem(with: nil)
    releaseAutomaticSelectionHold()
    status = .idle

    VideoManager.shared.unregister(player: self)
  }

  private func commitPlayerItem(_ loadedPlayerItem: LoadedPlayerItem) async throws {
    try await MainActor.run {
      try self.sourceLoader.commit(loadedPlayerItem.context.token) {
        self.storedPlayerItem = loadedPlayerItem.item
      }

      let bufferConfig = loadedPlayerItem.context.source.config.bufferConfig
      if let bufferConfig {
        loadedPlayerItem.item.setBufferConfig(config: bufferConfig)
      }
      // A new source: its bitrate is not known until the access log reports it.
      self.updateMemoryEstimate(
        bitrate: 0,
        forwardBufferSeconds: loadedPlayerItem.item.preferredForwardBufferDuration)
      // Off-main manifest fetch for the quality ladder. It runs before the ad
      // gate so the list is ready when content starts; the caps target the
      // committed `playerItem`, which is set above even while an ad holds the gate.
      self.beginVideoRenditionLoad(for: loadedPlayerItem.context.source)
      // The audio tracks of the previous source are gone; the new ones are published once
      // the item is ready (`applyAudioTrackSelectionIfReady`).
      self.publishAudioTracks([], selectedTrackId: self.requestedAudioTrackId)

      // ===================================================================
      // THE GATE. This is the only place in the library that attaches a
      // content item to the AVPlayer, so it is the only place that has to be
      // guarded for "no content frame before the ad decision" to hold.
      // ===================================================================
      guard self.allowsContentAttachment else {
        self.pendingContentItem = loadedPlayerItem.item
        return
      }

      self.pendingContentItem = nil
      self.player.replaceCurrentItem(with: loadedPlayerItem.item)
      self.releaseAutomaticSelectionHold()
      self.applyStallingPolicy(bufferConfig)
      self.applyLatchedPlaybackIntent()
    }
  }

  // MARK: - Playback intent reconciliation

  /// Applies whatever JS asked for while the gate was closed. Only ever called
  /// with the gate open.
  private func applyLatchedPlaybackIntent() {
    guard player.currentItem != nil else { return }

    if let requestedRate, #available(iOS 16.0, tvOS 16.0, *) {
      player.defaultRate = Float(requestedRate)
    }

    guard userWantsToPlay else { return }
    player.play()
    applyRequestedRateIfNeeded()
  }

  /// `automaticallyWaitsToMinimizeStalling` is a player property, not an item one: set for
  /// every source so a source without the option gets the AVPlayer default back. Applied once
  /// the new item is in place (also when an ad gate attaches it later) and only when the value
  /// changes, because the setter makes AVPlayer publish `timeControlStatus` again.
  private func applyStallingPolicy(_ bufferConfig: BufferConfig?) {
    let waitsToMinimizeStalling = bufferConfig?.automaticallyWaitsToMinimizeStalling ?? true
    if player.automaticallyWaitsToMinimizeStalling != waitsToMinimizeStalling {
      player.automaticallyWaitsToMinimizeStalling = waitsToMinimizeStalling
    }
  }

  /// An ad plays in the ad SDK's own player: give it the content player's new audio level.
  /// Ad state lives on the main thread; queued, never waited for from JS (#5296).
  private func notifyAdOfContentAudio() {
    runOnMainThread { [weak self] in
      self?.adController?.contentAudioDidChange()
    }
  }

  private func applyRequestedRateIfNeeded() {
    guard let requestedRate, requestedRate != 1.0 else { return }
    player.rate = Float(requestedRate)
  }

  private func loadPlayerItem(for context: LoadContext) async throws -> LoadedPlayerItem {
    try ensureCurrentLoad(context)
    let playerItem = try await sourceLoader.load(
      token: context.token
    ) {
      try self.ensureCurrentLoad(context)
      return try await self.initializePlayerItem(source: context.source, context: context)
    }
    try ensureCurrentLoad(context)
    return LoadedPlayerItem(item: playerItem, context: context)
  }

  func preload() throws -> NitroModules.Promise<Void> {
    let promise = Promise<Void>()

    let context: LoadContext?
    do {
      context = try beginPreloadIfNeeded()
    } catch {
      promise.reject(withError: PlayerError.cancelled.error())
      return promise
    }

    guard let context else {
      promise.resolve(withResult: ())
      return promise
    }

    Task.detached(priority: .userInitiated) { [weak self] in
      guard let self else {
        promise.reject(
          withError: LibraryError.deallocated(objectName: "HybridVideoPlayer")
            .error()
        )
        return
      }

      do {
        let loadedPlayerItem = try await self.loadPlayerItem(for: context)
        try await self.commitPlayerItem(loadedPlayerItem)
        promise.resolve(withResult: ())
      } catch {
        promise.reject(withError: self.loadFailed(error, context: context))
      }
    }

    return promise
  }

  /// Every JS- and lifecycle-initiated request to start playback funnels
  /// through here. Nothing else in the library may call `player.play()`.
  func play() throws {
    // The ad gate and the latched intent are main-thread state: the write runs there, in call
    // order, never waited for from JS (#5296). After it the copy JS reads takes AVPlayer's real
    // rate, so a play the gate holds back reads as paused.
    sendPlaybackWrite(
      expect: { state in
        // play() starts at defaultRate on iOS 16 and later, at 1.0 before (AVPlayer.h)
        if #available(iOS 16.0, tvOS 16.0, *) {
          state.rate = state.requestedRate
        } else {
          state.rate = 1
        }
      },
      { hybridPlayer in hybridPlayer.playThroughAdGate() }
    )
  }

  @MainActor
  private func playThroughAdGate() {
    userWantsToPlay = true

    if let adController {
      if adController.isPlayingAd {
        // Resume the *ad*, not the content underneath it.
        adController.resumeAd()
        return
      }

      // Ads are configured but nobody activated them yet. A play request is
      // the strongest possible signal of intent, so activate now rather than
      // sit behind a gate that would otherwise never be opened.
      if adController.isArmed {
        adController.activate(completion: {})
      }

      guard adController.allowsContentAttachment else {
        // Gated: intent is latched and applied by adControllerDidOpenGate.
        return
      }
    }

    player.play()
    applyRequestedRateIfNeeded()
  }

  /// Every JS- and lifecycle-initiated request to stop playback funnels through
  /// here. Nothing else in the library may call `player.pause()`.
  func pause() throws {
    sendPlaybackWrite(
      expect: { state in state.rate = 0 },
      { hybridPlayer in
        hybridPlayer.wasPlayingInBackground = false
        // A pause the app asks for cancels the resume the library planned when it paused the
        // player on leaving the app: an AppState listener that pauses runs after that, in the
        // background.
        hybridPlayer.wasAutoPaused = false
        hybridPlayer.userWantsToPlay = false

        if let adController = hybridPlayer.adController, adController.isPlayingAd {
          // Pausing during an ad pauses the ad and clears intent, so content does
          // not auto-resume when the break ends.
          adController.pauseAd()
          return
        }

        hybridPlayer.player.pause()
      }
    )
  }

  /// The pause the library makes when the app is left; the player plays again on return.
  /// The flag is set first: the rate change this pause reports reads it.
  func pauseForApp() {
    sendPlaybackWrite(
      expect: { state in state.rate = 0 },
      { hybridPlayer in
        hybridPlayer.wasPlayingInBackground = false
        hybridPlayer.wasAutoPaused = true

        if let adController = hybridPlayer.adController, adController.isPlayingAd {
          // The ad pauses with the app and resumes on return, through play(). The intent
          // to play stays, unlike a pause the app asks for.
          adController.pauseAd()
          return
        }

        hybridPlayer.player.pause()
      }
    )
  }

  func activateAds() throws -> Promise<Void> {
    let promise = Promise<Void>()

    // On the main thread, after any ad setup still queued by init or a source change.
    runOnMainThread { [weak self] in
      guard let adController = self?.adController else {
        // No ad SDK linked, or no ads configured: nothing gates content.
        promise.resolve(withResult: ())
        return
      }
      // Never rejects - the gate always fails open, and the promise resolves
      // as soon as the ad decision is known (the same moment `onAdsResolved`
      // fires), including via the fail-open watchdog.
      adController.activate {
        promise.resolve(withResult: ())
      }
    }

    return promise
  }

  func deactivateAds() throws {
    runOnMainThread { [weak self] in
      self?.adController?.deactivate()
    }
  }

  func skipAd() throws {
    runOnMainThread { [weak self] in
      self?.adController?.skipAd()
    }
  }

  func seekBy(time: Double) throws {
    guard !time.isNaN else { return }
    guard let currentItem = player.currentItem else {
      throw PlayerError.notInitialized.error()
    }

    // Duration is NaN for live streams
    let fixedDurration = duration.isNaN ? Double.infinity : duration

    // Clap by <0, duration>
    let newTime = max(0, min(currentItem.croppedCurrentTime + time, fixedDurration))

    currentTime = newTime
  }

  func seekTo(time: Double) {
    currentTime = time
  }

  /// Emits `onSeek` with the position the player is at, kept within the duration once it
  /// is known.
  func reportSeekPosition() {
    var position = currentTime
    if let croppedDuration = player.currentItem?.croppedDuration, croppedDuration.isFinite {
      position = min(position, croppedDuration)
    }
    _eventEmitter?.onSeek(position)
  }

  func replaceSourceAsync(
    source: Variant__any_HybridVideoPlayerSourceSpec__NullType?
  ) throws
    -> Promise<Void>
  {
    let promise = Promise<Void>()
    // A seek made before the old source was ready neither runs nor reports for the new one.
    clearPendingSeek()

    /**
     @frozen
     public indirect enum Variant__any_HybridVideoPlayerSourceSpec__NullType {
       case first((any HybridVideoPlayerSourceSpec))
       case second(NullType)
     }
     */

    // if source is nil, release player
    // if source is not NullType, set source
    guard let source else {
      release()
      promise.resolve(withResult: ())
      return promise
    }

    switch source {
    case .second(_):
      release()
      promise.resolve(withResult: ())
      return promise
    case .first(let newSource):
      // Re-arm the ad session for the new source before anything can load.
      // `configure` destroys the previous IMAAdsManager and bumps the
      // generation token, so a late ad response for the old source is dropped.
      // Queued, not waited for (#5296); it runs before the new item is committed (MainActor.run).
      let ads = newSource.config.ads
      runOnMainThread { [weak self] in
        self?.pendingContentItem = nil
        self?.configureAdController(with: ads)
      }

      let replacementContext: LoadContext
      do {
        replacementContext = try replaceSourceAndBeginLoad(with: newSource)
      } catch {
        promise.reject(withError: PlayerError.cancelled.error())
        return promise
      }

      Task.detached(priority: .userInitiated) { [weak self] in
        guard let self else {
          promise.reject(
            withError: LibraryError.deallocated(objectName: "HybridVideoPlayer")
              .error()
          )
          return
        }

        do {
          let loadedPlayerItem = try await self.loadPlayerItem(for: replacementContext)
          try await self.commitPlayerItem(loadedPlayerItem)
          promise.resolve(withResult: ())
        } catch {
          promise.reject(withError: self.loadFailed(error, context: replacementContext))
        }
      }
    }

    return promise
  }

  // MARK: - Methods

  func initializePlayerItem() async throws -> AVPlayerItem {
    let context = try beginLoad()
    return try await loadPlayerItem(for: context).item
  }

  /// Creates the item for `asset` with the source's external subtitles, crop and start
  /// position. `AVPlayerItem` belongs to the main actor in current SDKs, so the item is built
  /// and configured there; the external subtitles path already created its item there.
  @MainActor
  private static func makePlayerItem(
    asset: AVAsset,
    config: NativeVideoConfig,
    drmSource: HybridVideoPlayerSource?
  ) async throws -> AVPlayerItem {
    // Returns a plain `AVPlayerItem(asset:)` when the source has no external subtitles.
    let playerItem = try await AVPlayerItem.withExternalSubtitles(for: asset, config: config)

    // HLS with external subtitles plays an asset of its own, which has to receive the keys too.
    if let drmManager = drmSource?.drmManager, let drmParams = drmSource?.config.drm,
      let playedAsset = playerItem.asset as? AVURLAsset, playedAsset !== asset
    {
      do {
        try drmManager.createContentKeyRequest(for: playedAsset, drmParams: drmParams)
      } catch {
        print("[ReactNativeVideo] Failed to request keys for the source with subtitles: \(error)")
      }
    }

    playerItem.setCrop(start: config.cropStart, end: config.cropEnd)

    // Seeking an item that has no player yet sets where its playback starts.
    // `startPosition` counts from `cropStart`.
    let startSeconds = playerItem.cropStartSeconds + max(0, config.startPosition ?? 0) / 1000
    if startSeconds > 0 {
      playerItem.seek(
        to: CMTime(seconds: startSeconds, preferredTimescale: 1000),
        toleranceBefore: .zero,
        toleranceAfter: .zero,
        completionHandler: nil
      )
    }

    return playerItem
  }

  private func initializePlayerItem(
    source: any HybridVideoPlayerSourceSpec,
    context: LoadContext
  ) async throws -> AVPlayerItem {
    // Ensure the source is a valid HybridVideoPlayerSource
    guard let hybridSource = source as? HybridVideoPlayerSource else {
      status = .error
      throw PlayerError.invalidSource.error()
    }

    // (maybe) Override source with plugins
    let _source = await PluginsRegistry.shared.overrideSource(
      source: hybridSource
    )
    try ensureCurrentLoad(context)

    let isLocalSource = _source.url.isFileURL || _source.url.scheme?.lowercased() == "ph"
    _eventEmitter?.onLoadStart(
      .init(sourceType: isLocalSource ? .local : .network, source: _source)
    )

    let asset: AVAsset
    if let source = _source as? HybridVideoPlayerSource {
      asset = try await source.getAsset(
        isCurrent: { self.sourceLoader.isCurrent(context.token) }
      )
    } else {
      try ensureCurrentLoad(context)
      asset = try await _source.getAsset()
    }
    try ensureCurrentLoad(context)

    let playerItem = try await Self.makePlayerItem(
      asset: asset,
      config: source.config,
      drmSource: _source as? HybridVideoPlayerSource
    )
    try ensureCurrentLoad(context)

    if let metadata = source.config.metadata {
      let title = metadata.title
      let artist = metadata.artist
      let imageUri = metadata.imageUri

      DispatchQueue.main.async { [weak playerItem] in
        guard let playerItem else { return }
        var items: [AVMetadataItem] = []

        if let title {
          items.append(.make(identifier: .commonIdentifierTitle, value: title as NSString))
        }
        if let artist {
          items.append(.make(identifier: .commonIdentifierArtist, value: artist as NSString))
        }
        if !items.isEmpty {
          playerItem.externalMetadata = items
          NowPlayingInfoCenterManager.shared.updateStaticInfo(ifCurrentItem: playerItem)
        }
      }

      // Load artwork in background to not block player initialization
      if let imageUri, let imageUrl = URL(string: imageUri) {
        Task { [weak playerItem] in
          guard let (data, _) = try? await URLSession.shared.data(from: imageUrl) else {
            print("[RNV] Failed to load artwork from: \(imageUrl)")
            return
          }
          DispatchQueue.main.async {
            guard let playerItem else { return }
            playerItem.externalMetadata = playerItem.externalMetadata + [.make(identifier: .commonIdentifierArtwork, value: data as NSData)]
            NowPlayingInfoCenterManager.shared.updateStaticInfo(ifCurrentItem: playerItem)
          }
        }
      } else if let imageUri {
        print("[RNV] Invalid imageUri for artwork: \(imageUri)")
      }
    }

    return playerItem
  }

  // MARK: - Text Track Management

  func getAvailableTextTracks() throws -> [TextTrack] {
    guard let currentItem = player.currentItem else {
      return []
    }

    var tracks: [TextTrack] = []

    if let sideloaded = currentItem.sideloadedTextTracks {
      for (index, track) in sideloaded.tracks.enumerated() {
        tracks.append(
          TextTrack(
            id: "external-\(index)",
            label: track.label,
            language: track.language,
            selected: index == sideloaded.selectedIndex
          )
        )
      }
      return tracks
    }

    if let mediaSelection = legibleGroup(of: currentItem) {
      for (index, option) in mediaSelection.options.enumerated() {
        let isSelected =
          currentItem.currentMediaSelection.selectedMediaOption(
            in: mediaSelection
          ) == option

        let name =
          option.commonMetadata.first(where: { $0.commonKey == .commonKeyTitle }
          )?.stringValue
          ?? option.displayName

        let isExternal =
          source.config.externalSubtitles?.contains { subtitle in
            name.contains(subtitle.label)
          } ?? false

        let trackId =
          isExternal
          ? "external-\(index)"
          : "builtin-\(option.displayName)-\(option.locale?.identifier ?? "unknown")"

        tracks.append(
          TextTrack(
            id: trackId,
            label: option.displayName,
            language: option.locale?.identifier,
            selected: isSelected
          )
        )
      }
    }

    return tracks
  }

  func selectTextTrack(textTrack: Variant_NullType_TextTrack?) throws {
    guard let currentItem = player.currentItem else {
      throw PlayerError.notInitialized.error()
    }

    if let sideloaded = currentItem.sideloadedTextTracks {
      selectSideloadedTextTrack(textTrack, in: sideloaded, of: currentItem)
      return
    }

    guard
      let mediaSelection = legibleGroup(of: currentItem)
    else {
      return
    }

    // If textTrack is nil, deselect any selected track
    guard let textTrack = textTrack else {
      selectLegibleOption(nil, in: mediaSelection, of: currentItem)
      selectedExternalTrackIndex = nil
      emitSelectedTextTrackIfChanged()
      return
    }

    switch textTrack {
    case .first(_):
      selectLegibleOption(nil, in: mediaSelection, of: currentItem)
      selectedExternalTrackIndex = nil
      emitSelectedTextTrackIfChanged()
      return
    case .second(let textTrack):
      // If textTrack id is empty, deselect any selected track
      if textTrack.id.isEmpty {
        selectLegibleOption(nil, in: mediaSelection, of: currentItem)
        selectedExternalTrackIndex = nil
        emitSelectedTextTrackIfChanged()
        return
      }

      if textTrack.id.hasPrefix("external-") {
        let trackIndexStr = String(textTrack.id.dropFirst("external-".count))
        if let trackIndex = Int(trackIndexStr),
          trackIndex < mediaSelection.options.count
        {
          let option = mediaSelection.options[trackIndex]
          selectLegibleOption(option, in: mediaSelection, of: currentItem)
          selectedExternalTrackIndex = trackIndex
          emitSelectedTextTrackIfChanged()
        }
      } else if textTrack.id.hasPrefix("builtin-") {
        for option in mediaSelection.options {
          let optionId =
            "builtin-\(option.displayName)-\(option.locale?.identifier ?? "unknown")"
          if optionId == textTrack.id {
            selectLegibleOption(option, in: mediaSelection, of: currentItem)
            selectedExternalTrackIndex = nil
            emitSelectedTextTrackIfChanged()
            return
          }
        }
      }
    }
  }

  // Reports a selection change once, made here or in the native controls (they post it as well).
  func emitSelectedTextTrackIfChanged() {
    // Reported when the window ends, if the change is still there (see `SelectionSettle`).
    if isSettlingSelection { return }
    // AVFoundation's own change, which `reapplyPendingTextTrackSelection` undoes: not reported.
    if isPendingSelectionOverridden { return }
    let track = selectedTrack
    guard track?.id != emittedTextTrackId else { return }
    emittedTextTrackId = track?.id
    // The legible output goes quiet when the track is turned off, so clear what it showed.
    clearTextTrackDataIfShown()
    _eventEmitter?.onTrackChange(track.map { .second($0) })
  }

  private func selectSideloadedTextTrack(
    _ textTrack: Variant_NullType_TextTrack?,
    in sideloaded: SideloadedTextTracks,
    of item: AVPlayerItem
  ) {
    if case .second(let track) = textTrack, !track.id.isEmpty {
      guard
        track.id.hasPrefix("external-"),
        let index = Int(track.id.dropFirst("external-".count)),
        sideloaded.tracks.indices.contains(index)
      else {
        return
      }
      sideloaded.selectedIndex = index
    } else {
      sideloaded.selectedIndex = nil
    }

    selectedExternalTrackIndex = sideloaded.selectedIndex
    sideloaded.apply(to: item)
    emitSelectedTextTrackIfChanged()
  }

  var selectedTrack: TextTrack? {
    guard let currentItem = player.currentItem else {
      return nil
    }

    if let sideloaded = currentItem.sideloadedTextTracks {
      guard let index = sideloaded.selectedIndex else {
        return nil
      }
      let track = sideloaded.tracks[index]
      return TextTrack(
        id: "external-\(index)",
        label: track.label,
        language: track.language,
        selected: true
      )
    }

    guard
      let mediaSelection = legibleGroup(of: currentItem)
    else {
      return nil
    }

    guard
      let selectedOption = currentItem.currentMediaSelection
        .selectedMediaOption(in: mediaSelection)
    else {
      return nil
    }

    guard let index = mediaSelection.options.firstIndex(of: selectedOption)
    else {
      return nil
    }

    // Same rule as getAvailableTextTracks(), so the id matches the one in the list
    let name =
      selectedOption.commonMetadata.first(where: { $0.commonKey == .commonKeyTitle })?
      .stringValue
      ?? selectedOption.displayName

    let isExternal =
      source.config.externalSubtitles?.contains { subtitle in
        name.contains(subtitle.label)
      } ?? false

    let trackId =
      isExternal
      ? "external-\(index)"
      : "builtin-\(selectedOption.displayName)-\(selectedOption.locale?.identifier ?? "unknown")"

    return TextTrack(
      id: trackId,
      label: selectedOption.displayName,
      language: selectedOption.locale?.identifier,
      selected: true
    )
  }

  // MARK: - Video Track (Quality) Management
  //
  // AVFoundation has no concept of "play this exact HLS variant". The closest it
  // offers is a set of caps on the AVPlayerItem that constrain which variants
  // its ABR algorithm may choose. Everything below is built on that, which is
  // why the reported state distinguishes what was *requested*
  // (`selectedTrackId`) from what is actually *playing* (`activeTrackId`).

  func getAvailableVideoTracks() throws -> [VideoTrack] {
    let (renditions, selectedTrackId) = withPublishedTracks {
      ($0.videoRenditions, $0.selectedVideoTrackId)
    }
    return renditions.map { $0.videoTrack(selected: $0.id == selectedTrackId) }
  }

  var selectedVideoTrackId: String? {
    withPublishedTracks { $0.selectedVideoTrackId }
  }

  func selectVideoTrack(trackId: String?) throws {
    // Published first, so a getter called right after this returns what was just selected.
    withPublishedTracks {
      $0.selectedVideoTrackId = trackId
      $0.pendingVideoSelections += 1
    }

    runOnMainThread { [weak self] in
      guard let self else { return }
      self.withPublishedTracks { $0.pendingVideoSelections -= 1 }
      self.requestedVideoTrackId = trackId
      // Applied right now if the item is already ready; otherwise the
      // `.readyToPlay` hook in HybridVideoPlayer+Events.swift picks it up, since
      // AVFoundation ignores these properties before then.
      self.applyVideoQualityCaps()
      self.emitVideoTrackChange()
    }
  }

  private func videoTracksSnapshot() -> [VideoTrack] {
    cachedVideoRenditions.map { $0.videoTrack(selected: $0.id == requestedVideoTrackId) }
  }

  private func emitVideoTrackChange() {
    _eventEmitter?.onVideoTrackChange(
      VideoTrackChangeData(
        availableTracks: videoTracksSnapshot(),
        selectedTrackId: requestedVideoTrackId,
        activeTrackId: activeVideoTrackId
      )
    )
  }

  /// Fetches and caches the rendition ladder for a newly committed source.
  /// Main thread only.
  private func beginVideoRenditionLoad(for source: any HybridVideoPlayerSourceSpec) {
    guard let url = (source as? NativeVideoPlayerSourceSpec)?.url else { return }
    let headers = source.config.headers ?? [:]
    guard cachedVideoRenditionsURL != url || cachedVideoRenditionsHeaders != headers else { return }

    videoRenditionLoadTask?.cancel()
    cachedVideoRenditionsURL = url
    cachedVideoRenditionsHeaders = headers
    cachedVideoRenditions = []
    activeVideoTrackId = nil

    guard url.pathExtension == "m3u8" else {
      // Progressive sources have a single rendition, so there is nothing to
      // choose from and any pin carried over from a previous source is void.
      requestedVideoTrackId = nil
      applyVideoQualityCaps()
      emitVideoTrackChange()
      return
    }

    videoRenditionLoadTask = Task.detached(priority: .utility) { [weak self] in
      var renditions: [VideoRendition] = []
      do {
        renditions = try await VideoTrackUtils.loadRenditions(from: url, headers: headers)
      } catch {
        // Playback is unaffected, but the quality list stays empty - say why
        // (e.g. a 403 from a gated playlist) instead of failing silently.
        print("[RNV] Could not load HLS renditions from \(url.absoluteString): \(error)")
      }
      guard !Task.isCancelled else { return }

      await MainActor.run { [weak self, renditions] in
        guard let self, self.cachedVideoRenditionsURL == url,
          self.cachedVideoRenditionsHeaders == headers
        else { return }
        self.cachedVideoRenditions = renditions
        // A pin names a rung of a specific ladder. If the new source has no such
        // rung, fall back to automatic rather than keep reporting a selection
        // that cannot be honoured.
        if let requested = self.requestedVideoTrackId,
          !renditions.contains(where: { $0.id == requested })
        {
          self.requestedVideoTrackId = nil
        }
        self.applyVideoQualityCaps()
        self.emitVideoTrackChange()
      }
    }
  }

  /// Hook for the `.readyToPlay` transition and for source replacement: a pin
  /// outlives the item it was written to, so every new item has to have it
  /// written again.
  func applyVideoQualityCapsIfReady() {
    runOnMainThreadSync { applyVideoQualityCaps() }
  }

  /// Main thread only.
  private func applyVideoQualityCaps() {
    // Deliberately the library's own committed content item, not
    // `player.currentItem`: during an ad break the content item may not be
    // attached at all, and capping whatever the player happens to be holding
    // would write these properties onto the wrong item.
    guard let item = playerItem else { return }
    // On iOS 13+ these properties are ignored when set before the item is ready
    // to play, and silently so - nothing reports the write was dropped.
    guard item.status == .readyToPlay else { return }

    videoQualityRecheckWorkItem?.cancel()
    videoQualityRecheckWorkItem = nil

    guard
      let requestedVideoTrackId,
      let index = cachedVideoRenditions.firstIndex(where: { $0.id == requestedVideoTrackId })
    else {
      guard hasPinnedVideoQuality else { return }
      hasPinnedVideoQuality = false
      clearVideoQualityCaps(on: item)
      return
    }

    let rendition = cachedVideoRenditions[index]

    // Deliberately not the rendition's own bitrate. AVFoundation does not
    // document whether it compares `<` or `<=` against the cap, and an exact cap
    // cannot separate the same-resolution/different-bitrate rendition pairs real
    // ladders contain. The midpoint to the next-higher rendition admits this one
    // and excludes the next. The top rendition has no next, so it gets headroom.
    let cap: Double =
      index == 0
      ? Double(rendition.bitrate) * 1.5
      : (Double(rendition.bitrate) + Double(cachedVideoRenditions[index - 1].bitrate)) / 2.0
    let size = CGSize(width: rendition.width, height: rendition.height)

    hasPinnedVideoQuality = true

    // Two-step write. Setting these once is not reliable; zeroing first and
    // writing the real values on a later runloop turn is.
    zeroVideoQualityCaps(on: item)

    DispatchQueue.main.async { [weak self, weak item] in
      guard let self, let item else { return }
      guard self.requestedVideoTrackId == rendition.id else { return }
      self.writeVideoQualityCaps(cap: cap, size: size, on: item)
      self.armVideoQualityRecheck(for: rendition, cap: cap, size: size)
    }
  }

  private func zeroVideoQualityCaps(on item: AVPlayerItem) {
    // Apple's documented "no limit" sentinels.
    item.preferredPeakBitRate = 0
    item.preferredPeakBitRateForExpensiveNetworks = 0
    item.preferredMaximumResolution = .zero
    item.preferredMaximumResolutionForExpensiveNetworks = .zero
  }

  private func clearVideoQualityCaps(on item: AVPlayerItem) {
    zeroVideoQualityCaps(on: item)

    // Auto must not silently defeat Data Saver: whatever caps the app configured
    // through `bufferConfig` go straight back on.
    if let bufferConfig = source.config.bufferConfig {
      item.setBufferConfig(config: bufferConfig)
    }
  }

  private func writeVideoQualityCaps(cap: Double, size: CGSize, on item: AVPlayerItem) {
    item.preferredPeakBitRate = cap
    item.preferredMaximumResolution = size
    // The `ForExpensiveNetworks` variants take precedence over the base ones on
    // cellular. Without them a manual pick would be silently overridden by Data
    // Saver's cellular cap, and a manual pick is supposed to win outright.
    item.preferredPeakBitRateForExpensiveNetworks = cap
    item.preferredMaximumResolutionForExpensiveNetworks = size
  }

  /// One-shot re-application. AVFoundation is unreliable specifically when the
  /// cap is *raised* - it will happily stay on the low variant it already has.
  /// A seek would force the switch but re-buffers and stalls, which defeats the
  /// point of a seamless quality change, so this only writes the caps once more
  /// and otherwise lets `activeTrackId` report the truth.
  private func armVideoQualityRecheck(for rendition: VideoRendition, cap: Double, size: CGSize) {
    videoQualityRecheckWorkItem?.cancel()

    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.videoQualityRecheckWorkItem = nil
      guard self.requestedVideoTrackId == rendition.id,
        let item = self.playerItem,
        let indicated = item.accessLog()?.events.last?.indicatedBitrate,
        let actual = VideoTrackUtils.nearestRendition(to: indicated, in: self.cachedVideoRenditions),
        actual.id != rendition.id
      else { return }

      self.writeVideoQualityCaps(cap: cap, size: size, on: item)
    }

    videoQualityRecheckWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 4.0, execute: work)
  }

  /// Parallel hop off the access log that already feeds `onBandwidthUpdate`.
  /// Only emits when the mapped rendition actually changes - the access log
  /// fires often, and re-emitting an unchanged ladder on every entry would be
  /// pure noise on the JS side.
  func updateActiveVideoTrack(indicatedBitrate: Double) {
    runOnMainThreadSync {
      guard !cachedVideoRenditions.isEmpty else { return }
      guard
        let match = VideoTrackUtils.nearestRendition(
          to: indicatedBitrate,
          in: cachedVideoRenditions
        ), match.id != activeVideoTrackId
      else { return }

      activeVideoTrackId = match.id
      emitVideoTrackChange()
    }
  }

  // MARK: - Audio Track Management
  //
  // The text-track code above is the template, not a rough guide: alternate
  // audio renditions live in exactly the same construct (an
  // `AVMediaSelectionGroup`), differing only in media characteristic
  // (`.audible` instead of `.legible`). `AVPlayerItem.select(_:in:)` switches
  // the rendition outright and takes effect on the next few sample buffers -
  // this is a real selection, not a preference the player may ignore.

  func getAvailableAudioTracks() throws -> [AudioTrack] {
    let (tracks, selectedTrackId, pending) = withPublishedTracks {
      ($0.audioTracks, $0.selectedAudioTrackId, $0.pendingAudioSelections)
    }
    // A selection JS has just made and the main thread has not applied yet is shown as
    // selected, like `selectedAudioTrackId` reports it.
    guard pending > 0, let selectedTrackId, tracks.contains(where: { $0.id == selectedTrackId })
    else { return tracks }
    return tracks.map {
      AudioTrack(
        id: $0.id,
        label: $0.label,
        language: $0.language,
        selected: $0.id == selectedTrackId,
        channels: $0.channels
      )
    }
  }

  var selectedAudioTrackId: String? {
    // Deliberately the item's *actual* current selection rather than the
    // latched request: the selection is exact, so there is a real answer to
    // report, and under automatic selection AVFoundation still picks a concrete
    // option (system language / accessibility settings) that callers want to
    // see reflected in their menu.
    withPublishedTracks { $0.selectedAudioTrackId }
  }

  func selectAudioTrack(trackId: String?) throws {
    withPublishedTracks {
      // Published first when it names a track of this source (or the list is not known
      // yet), so a getter called right after this returns it. Automatic (nil) and an id
      // of another source are resolved by the main thread below.
      if let trackId, $0.audioTracks.isEmpty || $0.audioTracks.contains(where: { $0.id == trackId }) {
        $0.selectedAudioTrackId = trackId
      }
      $0.pendingAudioSelections += 1
    }

    runOnMainThread { [weak self] in
      guard let self else { return }
      self.withPublishedTracks { $0.pendingAudioSelections -= 1 }
      self.requestedAudioTrackId = trackId
      self.pendingLegibleSelectionLock.lock()
      self.automaticSelectionHold?.automaticAudioRequested = trackId == nil
      self.pendingLegibleSelectionLock.unlock()
      // Takes effect immediately when the asset's media selection groups are
      // already loaded, which is the normal case; otherwise it is replayed by
      // `applyAudioTrackSelectionIfReady()` from the `.readyToPlay` hook in
      // HybridVideoPlayer+Events.swift.
      // Read before the selection changes it (see `acknowledgeAudioTrackSelection`).
      let previousTrackId = self.currentAudioTrackId()
      self.applyAudioTrackSelection()
      self.acknowledgeAudioTrackSelection(
        automatic: trackId == nil, previousTrackId: previousTrackId)
    }
  }

  /// Main thread only. Sends the `onAudioTrackChange` that acknowledges a `selectAudioTrack`
  /// call: once, with the track the item really plays.
  ///
  /// A given track is selected synchronously (`select(_:in:)`), so it is acknowledged at once.
  /// Automatic selection may not be: right after `selectMediaOptionAutomatically` returns,
  /// `currentMediaSelection` can still name `previousTrackId`, the track it replaces (iOS 27
  /// does; iOS 26 has usually applied it by then). An event sent then reports that track, and a
  /// second one follows with the right track. So while the item still plays `previousTrackId`,
  /// the acknowledgement waits for `mediaSelectionDidChangeNotification`
  /// (`onMediaSelectionChanged`), or, when AVFoundation keeps that track and posts nothing, for
  /// `automaticAudioAckFallbackSeconds`.
  private func acknowledgeAudioTrackSelection(automatic: Bool, previousTrackId: String?) {
    pendingAutomaticAudioAck?.fallback.cancel()
    pendingAutomaticAudioAck = nil

    guard automatic, let context = audioSelectionContext(),
      currentAudioTrackId() == previousTrackId
    else {
      emitAudioTrackChange(force: true)
      return
    }

    let fallback = DispatchWorkItem { [weak self] in
      guard let self, let pending = self.pendingAutomaticAudioAck else { return }
      self.pendingAutomaticAudioAck = nil
      // Another source since: its own events describe it.
      guard pending.item === self.audioSelectionContext()?.item else { return }
      self.emitAudioTrackChange(force: true)
    }
    pendingAutomaticAudioAck = PendingAutomaticAudioAck(
      item: context.item, previousTrackId: previousTrackId, fallback: fallback)
    DispatchQueue.main.asyncAfter(
      deadline: .now() + Self.automaticAudioAckFallbackSeconds, execute: fallback)
  }

  /// The committed content item and its audible selection group, or nil when
  /// either does not exist yet.
  ///
  /// Prefers the library's own committed item over `player.currentItem`, so the
  /// selection always targets the item this player loaded for the current
  /// source rather than whatever the `AVPlayer` happens to be holding.
  /// Main thread only.
  private func audioSelectionContext() -> (item: AVPlayerItem, group: AVMediaSelectionGroup)? {
    guard let item = playerItem ?? player.currentItem else { return nil }
    guard
      let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: .audible)
    else { return nil }
    return (item, group)
  }

  /// Positional, like the video-track ids and for the same reason: nothing on
  /// `AVMediaSelectionOption` is both stable and unique (two English options -
  /// stereo and 5.1, or original and described - share a display name and a
  /// language tag). The index disambiguates; the rest keeps the id readable and
  /// lets a stale id from another source be recognised as unresolvable.
  private func audioTrackId(for option: AVMediaSelectionOption, at index: Int) -> String {
    let language = option.extendedLanguageTag ?? option.locale?.identifier ?? "unknown"
    return "audio-\(index)-\(option.displayName)-\(language)"
  }

  /// Main thread only.
  private func audioTracksSnapshot() -> [AudioTrack] {
    guard let (item, group) = audioSelectionContext() else { return [] }

    let selectedOption = item.currentMediaSelection.selectedMediaOption(in: group)

    return group.options.enumerated().map { index, option in
      AudioTrack(
        id: audioTrackId(for: option, at: index),
        label: option.displayName,
        language: option.extendedLanguageTag ?? option.locale?.identifier,
        selected: option == selectedOption,
        channels: audioChannelCount(for: option, selectedOption: selectedOption, in: item)
      )
    }
  }

  /// Best effort, and deliberately only for the option actually being rendered.
  ///
  /// `AVMediaSelectionOption` carries no channel count of its own - for HLS the
  /// `CHANNELS` attribute of `#EXT-X-MEDIA` is not surfaced by AVFoundation at
  /// all - so the only public source is the format description of the audio
  /// track the player has loaded, which by definition describes the *selected*
  /// option. Reporting that same count against the other options would be a
  /// guess, so they get nil (the field is optional for exactly this reason).
  /// Main thread only.
  private func audioChannelCount(
    for option: AVMediaSelectionOption,
    selectedOption: AVMediaSelectionOption?,
    in item: AVPlayerItem
  ) -> Double? {
    guard option == selectedOption else { return nil }

    let audioTracks = item.tracks
      .compactMap { $0.assetTrack }
      .filter { $0.mediaType == .audio }
    guard audioTracks.count == 1 else { return nil }

    for case let formatDescription as CMFormatDescription in audioTracks[0].formatDescriptions {
      guard
        let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(formatDescription)
      else { continue }
      let channels = asbd.pointee.mChannelsPerFrame
      if channels > 0 { return Double(channels) }
    }

    return nil
  }

  /// Main thread only.
  private func currentAudioTrackId() -> String? {
    guard let (item, group) = audioSelectionContext() else { return nil }
    guard
      let selectedOption = item.currentMediaSelection.selectedMediaOption(in: group),
      let index = group.options.firstIndex(of: selectedOption)
    else { return nil }
    return audioTrackId(for: selectedOption, at: index)
  }

  /// Writes `requestedAudioTrackId` onto the committed content item.
  ///
  /// Returns false only when media selection *is* available and the request
  /// names no option in it - i.e. the id belongs to a different source.
  /// Main thread only.
  @discardableResult
  private func applyAudioTrackSelection() -> Bool {
    guard let (item, group) = audioSelectionContext() else { return true }

    guard let requestedAudioTrackId else {
      // Automatic. Deliberately *not* `select(nil, in: group)`: for an audible
      // group that means "no audio at all", and it is silently ignored unless
      // the group sets `allowsEmptySelection` (audible groups generally do
      // not). `selectMediaOptionAutomatically` is the real "back to default"
      // call - it hands the choice back to AVFoundation's media selection
      // criteria (system language, accessibility preferences).
      item.selectMediaOptionAutomatically(in: group)
      return true
    }

    for (index, option) in group.options.enumerated()
    where audioTrackId(for: option, at: index) == requestedAudioTrackId {
      item.select(option, in: group)
      return true
    }

    return false
  }

  /// Hook for the `.readyToPlay` transition: media selection groups do not
  /// exist before the asset is loaded, so a selection made earlier - or carried
  /// over from the previous source - has to be written again here, and this is
  /// also where the available set is first published.
  func applyAudioTrackSelectionIfReady() {
    runOnMainThreadSync {
      if !applyAudioTrackSelection() {
        // The group is known and has no such option: the id named a rendition
        // of a different source. Drop it rather than keep reporting a selection
        // that cannot be honoured.
        requestedAudioTrackId = nil
        applyAudioTrackSelection()
      }
      emitAudioTrackChange()
    }
  }

  /// Main thread only. `force` is for an explicit `selectAudioTrack` call,
  /// which must always be acknowledged even if it changed nothing.
  private func emitAudioTrackChange(force: Bool = false) {
    let tracks = audioTracksSnapshot()
    let selectedTrackId = currentAudioTrackId() ?? requestedAudioTrackId
    publishAudioTracks(tracks, selectedTrackId: selectedTrackId)

    var force = force
    if let pending = pendingAutomaticAudioAck {
      if pending.item !== audioSelectionContext()?.item {
        // Another source since: its events are its own.
        pending.fallback.cancel()
        pendingAutomaticAudioAck = nil
      } else if selectedTrackId == pending.previousTrackId {
        // `selectAudioTrack()` with no id, not applied yet: an event now would report the
        // track being replaced (see `acknowledgeAudioTrackSelection`).
        return
      } else {
        // Applied: this event is the acknowledgement.
        pending.fallback.cancel()
        pendingAutomaticAudioAck = nil
        force = true
      }
    }

    let signature =
      tracks
      .map { track -> String in
        let channels: String = track.channels.map { "\($0)" } ?? "-"
        return "\(track.id)|\(track.selected)|\(channels)"
      }
      .joined(separator: ",") + "#" + (selectedTrackId ?? "-")

    guard force || signature != lastEmittedAudioTrackSignature else { return }
    lastEmittedAudioTrackSignature = signature

    _eventEmitter?.onAudioTrackChange(
      AudioTrackChangeData(
        availableTracks: tracks,
        selectedTrackId: selectedTrackId
      )
    )
  }

  /// Second, deduped emission point. At `.readyToPlay` the asset's media
  /// selection groups exist but `AVPlayerItem.tracks` is often still empty, so
  /// the first snapshot has no channel count. Re-checking once playback is
  /// actually able to proceed fills it in, and the signature check makes the
  /// call free when nothing changed.
  func refreshAudioTracksIfChanged() {
    runOnMainThreadSync { emitAudioTrackChange() }
  }

  // MARK: - Memory Management

  func dispose() {
    release()
  }

  /// Bitrate from the access log and the forward buffer of the current item, read by
  /// `memorySize` on the JS thread without touching AVFoundation there (#4820).
  private let memoryEstimateLock = NSLock()
  private var memoryEstimateBitrate: Double = 0
  private var memoryEstimateForwardBuffer: Double = 0

  func updateMemoryEstimate(bitrate: Double? = nil, forwardBufferSeconds: Double? = nil) {
    memoryEstimateLock.lock()
    defer { memoryEstimateLock.unlock() }
    if let bitrate { memoryEstimateBitrate = bitrate }
    if let forwardBufferSeconds { memoryEstimateForwardBuffer = forwardBufferSeconds }
  }

  var memorySize: Int {
    guard !isReleased else { return 0 }
    memoryEstimateLock.lock()
    let bitrate = memoryEstimateBitrate
    let forwardBuffer = memoryEstimateForwardBuffer
    memoryEstimateLock.unlock()
    return VideoMemoryEstimate.bytes(bitrate: bitrate, forwardBufferSeconds: forwardBuffer)
  }
}

// MARK: - VideoAdControllerDelegate

extension HybridVideoPlayer: VideoAdControllerDelegate {

  var adControllerContentPlayer: AVPlayer { player }

  var adControllerEventEmitter: HybridVideoPlayerEventEmitter? { _eventEmitter }

  func adControllerWillPresentAdBreak(_ controller: VideoAdControlling) {
    // Stop content without touching `userWantsToPlay`, so that intent survives
    // the break and content resumes by itself when the gate reopens.
    player.pause()
  }

  func adControllerDidOpenGate(_ controller: VideoAdControlling) {
    if let pendingContentItem {
      self.pendingContentItem = nil
      player.replaceCurrentItem(with: pendingContentItem)
      releaseAutomaticSelectionHold()
      applyStallingPolicy(sourceLoader.withState { storedSource }.config.bufferConfig)
    }
    applyLatchedPlaybackIntent()
  }

  func adController(_ controller: VideoAdControlling, didChangeState state: VideoAdState) {
    _eventEmitter?.onAdStateChange(state)
    // Entering or leaving an ad break changes what is actually on screen, but
    // not the content player's rate, so `onPlaybackStateChange` has to be
    // re-derived here or JS would believe playback stopped for the whole break.
    updateAndEmitPlaybackState()
  }

  func adControllerDidChangeAdPlaybackState(_ controller: VideoAdControlling) {
    updateAndEmitPlaybackState()
  }
}
