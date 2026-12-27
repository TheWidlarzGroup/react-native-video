//
//  VideoComponent.swift
//  ReactNativeVideo
//
//  Created by Krzysztof Moch on 30/09/2024.
//

import AVFoundation
import AVKit
import Foundation
import UIKit

@objc public class VideoComponentView: UIView {
  public weak var player: HybridVideoPlayerSpec? = nil {
    didSet {
      guard let player = player as? HybridVideoPlayer else { return }
      configureAVPlayerViewController(with: player.player)
    }
  }

  var delegate: VideoViewDelegate?
  private var playerView: UIView? = nil

  private var observer: VideoComponentViewObserver? {
    didSet {
      playerViewController?.delegate = observer
      observer?.updatePlayerViewControllerObservers()
    }
  }

  private var _keepScreenAwake: Bool = false
  var keepScreenAwake: Bool {
    get {
      guard let player = player as? HybridVideoPlayer else { return false }
      return player.player.preventsDisplaySleepDuringVideoPlayback
    }
    set {
      guard let player = player as? HybridVideoPlayer else { return }
      player.player.preventsDisplaySleepDuringVideoPlayback = newValue
      _keepScreenAwake = newValue
    }
  }

  var playerViewController: AVPlayerViewController? {
    didSet {
      guard let observer, let playerViewController else { return }
      playerViewController.delegate = observer
      observer.updatePlayerViewControllerObservers()
    }
  }

  public var controls: Bool = false {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self, let playerViewController = self.playerViewController else { return }
        playerViewController.showsPlaybackControls = self.controls
      }
    }
  }

  public var allowsPictureInPicturePlayback: Bool = false {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self, let playerViewController = self.playerViewController else { return }

        VideoManager.shared.requestAudioSessionUpdate()
        playerViewController.allowsPictureInPicturePlayback = self.allowsPictureInPicturePlayback
        self.prepareInactiveLayer()
      }
    }
  }

  var isPictureInPictureActive = false

  public var autoEnterPictureInPicture: Bool = false {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self, let playerViewController = self.playerViewController else { return }

        VideoManager.shared.requestAudioSessionUpdate()
        playerViewController.canStartPictureInPictureAutomaticallyFromInline =
          self.autoEnterPictureInPicture
        self.prepareInactiveLayer()
      }
    }
  }

  // AVKit treats a view that fills the screen as fullscreen and starts PiP when the app is left,
  // even with canStartPictureInPictureAutomaticallyFromInline false; it has no player meanwhile,
  // and a plain layer keeps the picture on screen (Control Center, the app switcher).
  private var playerDetachedWhileInactive: AVPlayer?
  private var inactivePlayerLayer: AVPlayerLayer?

  /// A transparent layer on the player while this view may be suspended, so a suspension can take
  /// the player off the controller at once and still show a frame: AVKit decides on picture in
  /// picture as the app resigns active, and a player taken off later starts it for a moment.
  private func prepareInactiveLayer() {
    guard playerDetachedWhileInactive == nil else { return }
    guard mayStartPictureInPictureAsFullscreen,
      let playerViewController, let player = playerViewController.player
    else {
      dropInactiveLayer()
      return
    }
    if let layer = inactivePlayerLayer, layer.player === player,
      layer.superlayer === playerViewController.view.layer
    {
      return
    }
    dropInactiveLayer()
    let layer = AVPlayerLayer(player: player)
    layer.opacity = 0
    layer.frame = playerViewController.view.bounds
    layer.videoGravity = playerViewController.videoGravity
    playerViewController.view.layer.addSublayer(layer)
    inactivePlayerLayer = layer
  }

  /// PiP allowed, auto-enter off, and the view fills its window: the case AVKit takes for
  /// fullscreen. Native fullscreen is left alone, where leaving the app starts PiP as usual.
  private var mayStartPictureInPictureAsFullscreen: Bool {
    guard allowsPictureInPicturePlayback, !autoEnterPictureInPicture, let window,
      observer?.isFullscreen != true, playerViewController?.presentedViewController == nil
    else { return false }
    return convert(bounds, to: window).insetBy(dx: -1, dy: -1).contains(window.bounds)
  }

  /// Whether the player was taken off the controller for an inactive app and is being given back.
  /// The controller's display readiness flips then, which is not a new frame for the app.
  private(set) var isSwappingPlayerForInactive = false

  func suspendPictureInPictureWhileInactive() {
    guard mayStartPictureInPictureAsFullscreen, !isPictureInPictureActive,
      let playerViewController, let player = playerViewController.player
    else { return }
    prepareInactiveLayer()
    guard let layer = inactivePlayerLayer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.frame = playerViewController.view.bounds
    layer.videoGravity = playerViewController.videoGravity
    layer.opacity = 1
    CATransaction.commit()
    playerDetachedWhileInactive = player
    isSwappingPlayerForInactive = true
    playerViewController.player = nil
  }

  private var inactiveLayerObservation: NSKeyValueObservation?

  func restorePictureInPictureWhenActive() {
    guard let player = playerDetachedWhileInactive else { return }
    playerDetachedWhileInactive = nil
    inactiveLayerObservation = nil
    guard let playerViewController, playerViewController.player == nil else {
      hideInactiveLayer()
      return
    }
    playerViewController.player = player
    // The layer goes once the controller shows a frame again, so the picture does not blink
    inactiveLayerObservation = playerViewController.observe(\.isReadyForDisplay, options: [.new]) {
      [weak self] controller, _ in
      guard controller.isReadyForDisplay else { return }
      DispatchQueue.main.async { self?.hideInactiveLayer() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
      self?.hideInactiveLayer()
    }
  }

  /// In the background iOS pauses an AVPlayer that is on an AVPlayerLayer (Technical Q&A QA1668),
  /// which would stop `playInBackground` audio of a view suspended above: the layer lets go of the
  /// player there and takes it back when the app returns.
  func releaseInactiveLayerPlayerInBackground() {
    inactivePlayerLayer?.player = nil
  }

  func reattachInactiveLayerPlayerInForeground() {
    guard let layer = inactivePlayerLayer, layer.player == nil,
      let player = playerDetachedWhileInactive ?? playerViewController?.player
    else { return }
    layer.player = player
  }

  /// Back to transparent, ready for the next suspension.
  private func hideInactiveLayer() {
    guard playerDetachedWhileInactive == nil else { return }
    isSwappingPlayerForInactive = false
    inactiveLayerObservation = nil
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    inactivePlayerLayer?.opacity = 0
    CATransaction.commit()
    prepareInactiveLayer()
  }

  private func dropInactiveLayer() {
    inactivePlayerLayer?.removeFromSuperlayer()
    inactivePlayerLayer = nil
  }

  public var resizeMode: VideoResizeMode = .none {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self, let playerViewController = self.playerViewController else { return }
        playerViewController.videoGravity = resizeMode.toVideoGravity()
        self.syncInactiveLayer()
      }
    }
  }

  public var fullscreenOrientation: FullscreenOrientation = .all {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        (self.playerViewController as? VideoPlayerViewController)?.fullscreenOrientation = self.fullscreenOrientation
      }
    }
  }

  public var fullscreenAutorotate: Bool = true {
    didSet {
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        (self.playerViewController as? VideoPlayerViewController)?.fullscreenAutorotate = self.fullscreenAutorotate
      }
    }
  }

  public var subtitleStyle = SubtitleStyle(
    fontScale: nil, foregroundColor: nil, backgroundColor: nil, windowColor: nil, edgeType: nil, edgeColor: nil, bottomPadding: nil
  ) {
    didSet {
      DispatchQueue.main.async { [weak self] in
        self?.applySubtitleStyle()
      }
    }
  }

  private var currentItemObservation: NSKeyValueObservation?

  private func applySubtitleStyle() {
    guard let player = player as? HybridVideoPlayer else { return }
    guard let currentItem = player.player.currentItem else { return }

    currentItem.textStyleRules = SubtitleStyleUtils.buildTextStyleRules(from: subtitleStyle)

    // While playing, the next cue picks the new rules up on its own, and forcing a re-selection
    // would trigger AVFoundation's re-selection side effects on every style change (e.g. a slider).
    // Only redraw the on-screen cue while paused, where nothing else would refresh it.
    guard !player.isPlaying else { return }

    // A `textStyleRules` update alone is only picked up on the *next* cue transition, not applied
    // to a cue that's already on screen (including a paused frame).
    if let group = currentItem.asset.mediaSelectionGroup(forMediaCharacteristic: .legible),
      currentItem.currentMediaSelection.selectedMediaOption(in: group) != nil {
      player.redrawPausedTextCue()
    } else {
      // No selection group (external subtitles on a plain MP4 are composition tracks): toggling
      // a track's `isEnabled` redraws it. Only the enabled ones, so the selection stays as it is.
      for track in currentItem.tracks where track.assetTrack?.mediaType == .text && track.isEnabled {
        track.isEnabled = false
        track.isEnabled = true
      }
    }
  }

  @objc public var nitroId: NSNumber = -1 {
    didSet {
      VideoComponentView.globalViewsMap.setObject(self, forKey: nitroId)
    }
  }

  @objc public static var globalViewsMap: NSMapTable<NSNumber, VideoComponentView> =
    .strongToWeakObjects()

  @objc public override init(frame: CGRect) {
    super.init(frame: frame)
    VideoManager.shared.register(view: self)
    setupPlayerView()
    observer = VideoComponentViewObserver(view: self)
  }

  deinit {
    VideoManager.shared.unregister(view: self)
    detachPlayerViewController()
  }

  /// The controller is a child of the nearest view controller. Without this, that parent keeps
  /// it, and the `AVPlayer` it holds, for as long as the screen lives: one controller and one
  /// player for every `VideoView` that was ever mounted there.
  private func detachPlayerViewController() {
    guard let controller = playerViewController else { return }

    // Picture in picture and native fullscreen are run by this controller and may outlive the
    // view. Leave it in place for them.
    if isPictureInPictureActive || controller.presentedViewController != nil {
      // This view's observer, the controller's delegate, goes with the view, so nothing would
      // take the controller off its parent after picture in picture. Native fullscreen is not
      // handed over: exitFullscreenBeforeUnmount() still needs the observer as its delegate.
      if isPictureInPictureActive, controller.presentedViewController == nil,
        let videoController = controller as? VideoPlayerViewController
      {
        if Thread.isMainThread {
          videoController.detachFromParentWhenPictureInPictureEnds()
        } else {
          DispatchQueue.main.async {
            videoController.detachFromParentWhenPictureInPictureEnds()
          }
        }
      }
      return
    }

    let detach = {
      controller.willMove(toParent: nil)
      controller.view.removeFromSuperview()
      controller.removeFromParent()
    }

    if Thread.isMainThread {
      detach()
    } else {
      DispatchQueue.main.async(execute: detach)
    }
  }

  @objc public required init?(coder: NSCoder) {
    super.init(coder: coder)
    setupPlayerView()
  }

  func setNitroId(nitroId: NSNumber) {
    self.nitroId = nitroId
  }

  private func setupPlayerView() {
    // Create a UIView to hold the video player layer
    playerView = UIView(frame: self.bounds)
    playerView?.translatesAutoresizingMaskIntoConstraints = false
    if let playerView = playerView {
      addSubview(playerView)
      NSLayoutConstraint.activate([
        playerView.leadingAnchor.constraint(equalTo: self.leadingAnchor),
        playerView.trailingAnchor.constraint(equalTo: self.trailingAnchor),
        playerView.topAnchor.constraint(equalTo: self.topAnchor),
        playerView.bottomAnchor.constraint(equalTo: self.bottomAnchor),
      ])
    }
  }

  public func configureAVPlayerViewController(with player: AVPlayer) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self, let playerView = self.playerView else { return }

      // Skip reconfiguration if player hasn't changed and controller already exists. While the app
      // is inactive the controller holds no player; the same one set again keeps the suspension.
      if let existingController = self.playerViewController,
        existingController.player === player
          || (existingController.player == nil && self.playerDetachedWhileInactive === player)
      {
        // The controller may have been built before the player's ad session
        // was configured (or before a source swap re-armed it).
        self.attachAdContainer(to: existingController)
        return
      }

      // A view that is off the window (a list with removeClippedSubviews cut it out) has no view
      // controller to add a new one to. Keep the old controller then, and configure again when
      // the view is back in a window (didMoveToWindow); dropping it here left the view empty
      // when it came back, until a later render set the player again.
      guard self.findViewController() != nil else { return }

      // Re-applies subtitleStyle to whichever AVPlayerItem is current - .initial covers an item
      // that's already attached by the time this runs, .new covers every later source change.
      self.currentItemObservation = player.observe(\.currentItem, options: [.new, .initial]) { [weak self] _, _ in
        DispatchQueue.main.async {
          self?.applySubtitleStyle()
        }
      }

      // Remove previous controller if any
      if self.playerViewController != nil {
        // What was tracked described the old controller (#4774).
        self.observer?.resetFullscreenState()
      }
      self.playerViewController?.willMove(toParent: nil)
      self.playerViewController?.view.removeFromSuperview()
      self.playerViewController?.removeFromParent()

      let controller = VideoPlayerViewController()
      controller.fullscreenOrientation = self.fullscreenOrientation
      controller.fullscreenAutorotate = self.fullscreenAutorotate
      controller.player = player
      controller.showsPlaybackControls = controls
      controller.videoGravity = self.resizeMode.toVideoGravity()
      controller.view.frame = playerView.bounds
      controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      controller.view.backgroundColor = .clear

      // We manage this manually in NowPlayingInfoCenterManager
      controller.updatesNowPlayingInfoCenter = false

      // The PiP props usually arrive before this controller exists (it is created
      // asynchronously), and their didSet has nothing to apply them to then.
      controller.allowsPictureInPicturePlayback = self.allowsPictureInPicturePlayback
      controller.canStartPictureInPictureAutomaticallyFromInline = self.autoEnterPictureInPicture

      if #available(iOS 16.0, *) {
        if let initialSpeed = controller.speeds.first(where: { $0.rate == player.rate }) {
          controller.selectSpeed(initialSpeed)
        }
      }
       // Disable video frame analysis to prevent visual lookup
      if #available(iOS 16.0, macCatalyst 18.0, *) {
        controller.allowsVideoFrameAnalysis = false
      }

      // Find nearest UIViewController
      if let parentVC = self.findViewController() {
        parentVC.addChild(controller)
        playerView.addSubview(controller.view)
        controller.didMove(toParent: parentVC)
        self.playerViewController = controller

        // The IMA ad UI (skip button, countdown, click-through) has to live in
        // AVKit's contentOverlayView rather than a sibling view, so that it
        // travels with AVKit's fullscreen re-parenting.
        self.attachAdContainer(to: controller)
        self.prepareInactiveLayer()
      }
    }
  }

  /// Hands the current player's ad container to this AVPlayerViewController.
  /// Safe to call repeatedly.
  func attachAdContainer(to controller: AVPlayerViewController) {
    guard let player = player as? HybridVideoPlayer else { return }
    player.adController?.attach(to: controller)
  }

  /// Attaches the player's ad container to the controller this view already has, for an ad
  /// controller that was created after the controller was built.
  func attachAdContainerToCurrentController() {
    guard let controller = playerViewController else { return }
    attachAdContainer(to: controller)
  }

  /// AVKit can rebuild `contentOverlayView`'s subtree across fullscreen and
  /// PiP transitions, so the ad container is re-asserted afterwards.
  func reassertAdContainer() {
    guard let player = player as? HybridVideoPlayer else { return }
    player.adController?.reassertAdContainer()
  }

  /// AVKit crashes (UIKit hierarchy check) if IMA's child view controller is still attached
  /// to the old parent when a fullscreen transition moves the ad container, and it only
  /// reports `willBeginFullScreenPresentation` after that point. So the child is detached
  /// before every transition request. Returns whether there was one to detach: without an ad
  /// on screen nothing changes, so fullscreen without ads behaves exactly as before.
  private func detachAdContainerForTransition() -> Bool {
    (player as? HybridVideoPlayer)?.adController?.prepareAdContainerForTransition() ?? false
  }

  /// Delay between detaching the ad container and the fullscreen request: AVKit declines a
  /// request that arrives in the same run-loop turn as the change.
  private static let adTransitionDelaySeconds = 0.25
  /// A request AVKit ignores (already in that state) runs no completion, which would leave
  /// the ad container detached. Re-asserting is idempotent, so it is always done after this.
  private static let adContainerReassertSeconds = 1.5

  // Helper to find nearest UIViewController
  private func findViewController() -> UIViewController? {
    var responder: UIResponder? = self
    while let r = responder {
      if let vc = r as? UIViewController {
        return vc
      }
      responder = r.next
    }
    return nil
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    // Back on screen: a player set while the view was off the window gets its controller now.
    // The same player as the current controller's returns early in configureAVPlayerViewController.
    guard window != nil, let player = player as? HybridVideoPlayer else { return }
    configureAVPlayerViewController(with: player.player)
  }

  public override func willMove(toSuperview newSuperview: UIView?) {
    super.willMove(toSuperview: newSuperview)

    if newSuperview == nil {
      PluginsRegistry.shared.notifyVideoViewDestroyed(view: self)

      #if os(iOS)
      exitFullscreenBeforeUnmount()
      #endif

      // We want to disable this when view is about to unmount
      if keepScreenAwake {
        keepScreenAwake = false
      }
    } else {
      PluginsRegistry.shared.notifyVideoViewCreated(view: self)

      // We want to restore keepScreenAwake after component remount
      if _keepScreenAwake {
        keepScreenAwake = true
      }
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()

    // Update the frame of the playerViewController's view when the view's layout changes
    playerViewController?.view.frame = playerView?.bounds ?? .zero
    playerViewController?.contentOverlayView?.frame = playerView?.bounds ?? .zero
    for subview in playerViewController?.contentOverlayView?.subviews ?? [] {
      subview.frame = playerView?.bounds ?? .zero
    }
    syncInactiveLayer()
  }

  /// Keeps the inactive layer on the controller's size and gravity (a rotation, a new resizeMode),
  /// and drops or prepares it as the view starts or stops filling its window.
  private func syncInactiveLayer() {
    if let layer = inactivePlayerLayer, let playerViewController {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      layer.frame = playerViewController.view.bounds
      layer.videoGravity = playerViewController.videoGravity
      CATransaction.commit()
    }
    prepareInactiveLayer()
  }

  #if os(iOS)
  /// The view is leaving the hierarchy while its player is fullscreen. AVKit keeps its fullscreen
  /// presentation alive on its own, so without this it stays on top of the app (a black screen
  /// once the item is gone) and every later `enterFullscreen()`, from any view, is ignored until
  /// the app restarts.
  private func exitFullscreenBeforeUnmount() {
    guard let playerViewController, let observer,
      observer.isFullscreen || observer.isFullscreenBusy
    else { return }
    let player = playerViewController.player
    let wasPlaying = player.map { $0.timeControlStatus != .paused } ?? false
    // The dismissal below moves the ad container like any fullscreen exit, so IMA's child view
    // controller must not be attached to the fullscreen controller then (an ad on screen when
    // the view unmounts). The ad controller re-attaches it to the next view that hosts this
    // player (VideoManager.refreshAdContainers).
    _ = detachAdContainerForTransition()
    // AVKit pauses the player when it leaves native fullscreen. After a normal exit the observer
    // resumes it, but this view and its observer are going away, so resume it here once the
    // dismissal is done. In v7 the player outlives the view, and an unmount outside fullscreen
    // does not pause it either.
    let exitFullscreen = {
      playerViewController.exitFullscreen(animated: false) {
        if wasPlaying {
          player?.play()
        }
      }
    }

    // Nothing queued may run after the view is gone.
    observer.queuedFullscreenTarget = nil

    if observer.isFullscreenBusy {
      // Unmounted while entering (or right after asking to enter). AVKit ignores an exit in the
      // middle of a transition and then finishes presenting fullscreen over an app whose view is
      // gone, which covers the app and blocks every later enterFullscreen(). Exit once the
      // transition is over instead.
      observer.runAfterFullscreenTransition { observer in
        guard observer.isFullscreen || playerViewController.presentedViewController != nil
        else { return }
        exitFullscreen()
        // AVKit does not leave fullscreen for a controller whose inline view is no longer in a
        // window, which is the case now. Dismiss what it presented if it is still up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
          guard let presented = playerViewController.presentedViewController else { return }
          presented.presentingViewController?.dismiss(animated: false) {
            if wasPlaying {
              player?.play()
            }
          }
        }
      }
      return
    }

    observer.resetFullscreenState(keepingFullscreen: true)
    exitFullscreen()
  }
  #endif

  public func enterFullscreen() throws {
    guard playerViewController != nil else {
      throw VideoViewError.viewIsDeallocated.error()
    }

    DispatchQueue.main.async { [weak self] in
      self?.requestFullscreen(true)
    }
  }

  public func exitFullscreen() throws {
    guard playerViewController != nil else {
      throw VideoViewError.viewIsDeallocated.error()
    }

    DispatchQueue.main.async { [weak self] in
      self?.requestFullscreen(false)
    }
  }

  /// AVKit asserts when a fullscreen transition is requested while another one is running
  /// (#4774). A request made in that window is remembered and applied when the transition
  /// ends, so `enterFullscreen()` followed by `exitFullscreen()` ends inline instead of being
  /// dropped. Only the last request counts. Main thread only.
  private func requestFullscreen(_ target: Bool) {
    guard let playerViewController, let observer else { return }

    if observer.isFullscreenBusy {
      observer.queuedFullscreenTarget = target
      return
    }
    observer.queuedFullscreenTarget = nil
    guard observer.isFullscreen != target else { return }

    // Marks the request pending before any delay below, so a request made meanwhile is
    // queued instead of starting a second transition.
    observer.fullscreenRequestWillStart()

    guard detachAdContainerForTransition() else {
      performFullscreenRequest(target, on: playerViewController)
      return
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.adTransitionDelaySeconds) {
      [weak self] in
      guard let self, let playerViewController = self.playerViewController else { return }
      self.performFullscreenRequest(target, on: playerViewController)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.adContainerReassertSeconds) {
      [weak self] in
      self?.reassertAdContainer()
    }
  }

  private func performFullscreenRequest(
    _ target: Bool, on playerViewController: AVPlayerViewController
  ) {
    if target {
      playerViewController.enterFullscreen(animated: true)
    } else {
      // Called through its IMP, with a real BOOL and a completion block. Through
      // `perform(_:with:with:)` with a nil handler, AVKit on iOS 18 left fullscreen without
      // calling the delegate: `onFullscreenChange(false)` never came, and the next
      // `enterFullscreen()` was dropped (or, before the request queue, showed a black screen).
      playerViewController.exitFullscreen(animated: true) { [weak observer = self.observer] in
        DispatchQueue.main.async {
          observer?.fullscreenExitRequestDidComplete()
        }
      }
    }
  }

  /// Called by the observer when a transition has ended, was cancelled, or never started.
  func applyQueuedFullscreenRequest() {
    guard let observer, !observer.isFullscreenBusy,
      let target = observer.queuedFullscreenTarget
    else { return }
    observer.queuedFullscreenTarget = nil
    requestFullscreen(target)
  }

  public func startPictureInPicture() throws {
    guard let playerViewController else {
      throw VideoViewError.viewIsDeallocated.error()
    }

    guard AVPictureInPictureController.isPictureInPictureSupported() else {
      throw VideoViewError.pictureInPictureNotSupported.error()
    }

    DispatchQueue.main.async {
      // Here we skip error handling for simplicity
      // We do check for PiP support earlier in the code
      try? playerViewController.startPictureInPicture()
    }
  }

  public func stopPictureInPicture() throws {
    guard let playerViewController else {
      throw VideoViewError.viewIsDeallocated.error()
    }

    DispatchQueue.main.async {
      // Here we skip error handling for simplicity
      // We do check for PiP support earlier in the code
      playerViewController.stopPictureInPicture()
    }
  }
}
