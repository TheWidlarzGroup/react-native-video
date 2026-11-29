//
//  HybridReactNativeVideoView.swift
//  ReactNativeVideo
//

import AVKit
import Foundation
import NitroModules
import UIKit

/// `VideoView` as a Nitro Hybrid View. React sets the props on the main thread, in one batch per
/// update; the methods come through `hybridRef` on the JS thread, and `VideoComponentView` moves
/// their UI work to the main thread.
final class HybridReactNativeVideoView: HybridReactNativeVideoViewSpec {
  let view = VideoComponentView(frame: .zero)

  override init() {
    super.init()
    view.delegate = VideoViewDelegate(hybridView: self)
  }

  deinit {
    // JS holds this object through `hybridRef` and may release it on its own thread. The view
    // goes away on the main thread.
    let view = view
    DispatchQueue.main.async { withExtendedLifetime(view) {} }
  }

  // MARK: - Props

  var player: (any HybridVideoPlayerSpec)? {
    get { view.player }
    set { view.player = newValue }
  }

  var controls: Bool {
    get { view.controls }
    set { view.controls = newValue }
  }

  var pictureInPicture: Bool {
    get { view.allowsPictureInPicturePlayback }
    set { view.allowsPictureInPicturePlayback = newValue }
  }

  var autoEnterPictureInPicture: Bool {
    get { view.autoEnterPictureInPicture }
    set { view.autoEnterPictureInPicture = newValue }
  }

  var resizeMode: VideoResizeMode {
    get { view.resizeMode }
    set { view.resizeMode = newValue }
  }

  var keepScreenAwake: Bool {
    get { view.keepScreenAwake }
    set { view.keepScreenAwake = newValue }
  }

  var fullscreenOrientation: FullscreenOrientation {
    get { view.fullscreenOrientation }
    set { view.fullscreenOrientation = newValue }
  }

  var fullscreenAutorotate: Bool {
    get { view.fullscreenAutorotate }
    set { view.fullscreenAutorotate = newValue }
  }

  var subtitleStyle: SubtitleStyle {
    get { view.subtitleStyle }
    set { view.subtitleStyle = newValue }
  }

  // Android only
  var surfaceType: SurfaceType = .surface

  // Android only: AVPlayerViewController has no API to hide single controls
  var controlsStyles: NativeControlsStyles = NativeControlsStyles(
    hideSeekBar: false,
    hideDuration: false,
    hidePosition: false,
    hidePlayPause: false,
    hideForward: false,
    hideRewind: false,
    hideNext: false,
    hidePrevious: false,
    hideFullscreen: false,
    hideSettingButton: false,
    hideNavigationBarOnFullScreenMode: true,
    hideNotificationBarOnFullScreenMode: true
  )

  var onPictureInPictureChange: ((_ isInPictureInPicture: Bool) -> Void)?
  var onFullscreenChange: ((_ fullscreen: Bool) -> Void)?
  var willEnterFullscreen: (() -> Void)?
  var willExitFullscreen: (() -> Void)?
  var willEnterPictureInPicture: (() -> Void)?
  var willExitPictureInPicture: (() -> Void)?

  // MARK: - Methods (JS thread)

  func enterFullscreen() throws {
    try view.enterFullscreen()
  }

  func exitFullscreen() throws {
    try view.exitFullscreen()
  }

  func enterPictureInPicture() throws {
    try view.startPictureInPicture()
  }

  func exitPictureInPicture() throws {
    try view.stopPictureInPicture()
  }

  func canEnterPictureInPicture() throws -> Bool {
    return AVPictureInPictureController.isPictureInPictureSupported()
  }

  func onDropView() {
    // React dropped the view: no event may reach JS callbacks that belong to it any more.
    onPictureInPictureChange = nil
    onFullscreenChange = nil
    willEnterFullscreen = nil
    willExitFullscreen = nil
    willEnterPictureInPicture = nil
    willExitPictureInPicture = nil
    view.viewWasDropped()
  }
}
