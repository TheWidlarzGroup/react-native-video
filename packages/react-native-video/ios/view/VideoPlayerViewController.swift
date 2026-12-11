//
//  VideoPlayerViewController.swift
//  ReactNativeVideo
//

import AVKit
import UIKit

/// `AVPlayerViewController` that can limit the interface orientations of native fullscreen.
/// AVKit asks the player view controller for its supported orientations while the
/// fullscreen presentation is on screen, so the limit applies there and nowhere else.
final class VideoPlayerViewController: AVPlayerViewController {
  var fullscreenOrientation: FullscreenOrientation = .all {
    didSet { updateSupportedOrientations() }
  }

  var fullscreenAutorotate: Bool = true {
    didSet { updateSupportedOrientations() }
  }

  private var isInFullscreen = false
  /// With autorotate, the requested orientation is held until the user has turned
  /// the device to it. Without this, iOS would rotate straight back to the way the
  /// device is held.
  private var holdsRequestedOrientation = false
  #if os(iOS)
  /// The interface orientation fullscreen was opened from, to go back to on exit.
  private var orientationBeforeFullscreen: UIInterfaceOrientation?
  #endif

  /// Set when the view that owned this controller went away during picture in picture. AVKit
  /// holds a weak delegate, and the view's observer went with the view: this one is kept here.
  private var pictureInPictureEndCleanup: PictureInPictureEndCleanup?

  /// The view is gone and picture in picture still runs on this controller. Nothing else takes
  /// the controller, and the `AVPlayer` it holds, off its parent view controller (often the root
  /// one, which lives as long as the app) once picture in picture ends, so it does that itself.
  func detachFromParentWhenPictureInPictureEnds() {
    let cleanup = PictureInPictureEndCleanup()
    pictureInPictureEndCleanup = cleanup
    delegate = cleanup
  }

  fileprivate func detachFromParent() {
    delegate = nil
    pictureInPictureEndCleanup = nil
    willMove(toParent: nil)
    view.removeFromSuperview()
    removeFromParent()
  }

  func fullscreenWillBegin() {
    isInFullscreen = true
    holdsRequestedOrientation = true
    #if os(iOS)
    orientationBeforeFullscreen = view.window?.windowScene?.interfaceOrientation
    UIDevice.current.beginGeneratingDeviceOrientationNotifications()
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(deviceOrientationDidChange),
      name: UIDevice.orientationDidChangeNotification,
      object: nil
    )
    // A device already held in the requested orientation sends no change, so fullscreen
    // follows it from the start.
    if fullscreenAutorotate && deviceIsInRequestedOrientation() {
      holdsRequestedOrientation = false
    }
    #endif
    updateSupportedOrientations()
  }

  func fullscreenDidEnd() {
    guard isInFullscreen else { return }
    isInFullscreen = false
    holdsRequestedOrientation = false
    #if os(iOS)
    NotificationCenter.default.removeObserver(self, name: UIDevice.orientationDidChangeNotification, object: nil)
    let deviceOrientation = UIDevice.current.orientation
    UIDevice.current.endGeneratingDeviceOrientationNotifications()
    #endif
    updateSupportedOrientations()
    #if os(iOS)
    restoreOrientationIfDeviceIsFlat(deviceOrientation)
    orientationBeforeFullscreen = nil
    #endif
  }

  #if os(iOS)
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    guard isInFullscreen, let mask = fullscreenOrientation.interfaceOrientationMask else {
      return super.supportedInterfaceOrientations
    }
    if fullscreenAutorotate && !holdsRequestedOrientation {
      return super.supportedInterfaceOrientations
    }
    return mask
  }

  /// iOS turns the interface back by itself when it knows how the device is held.
  /// A device that lies flat reports no usable orientation, and the app would stay in
  /// the fullscreen orientation, so the one from before fullscreen is requested.
  private func restoreOrientationIfDeviceIsFlat(_ deviceOrientation: UIDeviceOrientation) {
    guard fullscreenOrientation != .all,
      !deviceOrientation.isValidInterfaceOrientation,
      let before = orientationBeforeFullscreen,
      let scene = view.window?.windowScene,
      scene.interfaceOrientation != before
    else { return }

    if #available(iOS 16.0, *) {
      let mask: UIInterfaceOrientationMask
      switch before {
      case .portrait: mask = .portrait
      case .portraitUpsideDown: mask = .portraitUpsideDown
      case .landscapeLeft: mask = .landscapeLeft
      case .landscapeRight: mask = .landscapeRight
      default: return
      }
      scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask))
    }
  }

  @objc private func deviceOrientationDidChange() {
    guard isInFullscreen, holdsRequestedOrientation, fullscreenAutorotate else { return }
    if deviceIsInRequestedOrientation() {
      holdsRequestedOrientation = false
      updateSupportedOrientations()
    }
  }

  private func deviceIsInRequestedOrientation() -> Bool {
    let device = UIDevice.current.orientation
    switch fullscreenOrientation {
    case .landscape:
      return device.isLandscape
    case .portrait:
      return device == .portrait
    case .all:
      return true
    }
  }
  #endif

  private func updateSupportedOrientations() {
    #if os(iOS)
    if #available(iOS 16.0, *) {
      setNeedsUpdateOfSupportedInterfaceOrientations()
    }
    #endif
  }
}

/// The delegate of a controller whose view is gone (see
/// `detachFromParentWhenPictureInPictureEnds()`). There is no inline view to go back to.
private final class PictureInPictureEndCleanup: NSObject, AVPlayerViewControllerDelegate {
  func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
    detach(playerViewController)
  }

  func playerViewController(
    _ playerViewController: AVPlayerViewController,
    failedToStartPictureInPictureWithError _: Error
  ) {
    detach(playerViewController)
  }

  func playerViewControllerRestoreUserInterfaceForPictureInPictureStop(
    _: AVPlayerViewController,
    completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(false)
  }

  private func detach(_ playerViewController: AVPlayerViewController) {
    guard let controller = playerViewController as? VideoPlayerViewController else { return }
    // Not from inside AVKit's callback, which this object, released by the detach, is answering.
    DispatchQueue.main.async {
      controller.detachFromParent()
    }
  }
}

#if os(iOS)
private extension FullscreenOrientation {
  var interfaceOrientationMask: UIInterfaceOrientationMask? {
    switch self {
    case .all:
      return nil
    case .landscape:
      return .landscape
    case .portrait:
      return .portrait
    }
  }
}
#endif
