import AVFoundation
import AVKit
import Foundation
import MediaAccessibility
import React

#if os(iOS)
    class RCTPictureInPicture: NSObject, AVPictureInPictureControllerDelegate {
        private(set) var _pipController: AVPictureInPictureController?
        private var _onPictureInPictureEnter: (() -> Void)?
        private var _onPictureInPictureExit: (() -> Void)?
        private var _onRestoreUserInterfaceForPictureInPictureStop: (() -> Void)?
        private var _restoreUserInterfaceForPIPStopCompletionHandler: ((Bool) -> Void)?
        private var _startRetry: DispatchWorkItem?
        private var _isPictureInPictureActive: Bool {
            return _pipController?.isPictureInPictureActive ?? false
        }

        init(
            _ onPictureInPictureEnter: (() -> Void)? = nil,
            _ onPictureInPictureExit: (() -> Void)? = nil,
            _ onRestoreUserInterfaceForPictureInPictureStop: (() -> Void)? = nil
        ) {
            _onPictureInPictureEnter = onPictureInPictureEnter
            _onPictureInPictureExit = onPictureInPictureExit
            _onRestoreUserInterfaceForPictureInPictureStop = onRestoreUserInterfaceForPictureInPictureStop
        }

        func pictureInPictureControllerWillStartPictureInPicture(_: AVPictureInPictureController) {
            cancelPendingStart()
        }

        func pictureInPictureControllerDidStartPictureInPicture(_: AVPictureInPictureController) {
            guard let _onPictureInPictureEnter else { return }

            _onPictureInPictureEnter()
        }

        func pictureInPictureControllerDidStopPictureInPicture(_: AVPictureInPictureController) {
            guard let _onPictureInPictureExit else { return }

            _onPictureInPictureExit()
        }

        func pictureInPictureController(
            _: AVPictureInPictureController,
            restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
        ) {
            guard let _onRestoreUserInterfaceForPictureInPictureStop else { return }

            _onRestoreUserInterfaceForPictureInPictureStop()

            _restoreUserInterfaceForPIPStopCompletionHandler = completionHandler
        }

        func setRestoreUserInterfaceForPIPStopCompletionHandler(_ restore: Bool) {
            guard let _restoreUserInterfaceForPIPStopCompletionHandler else { return }
            _restoreUserInterfaceForPIPStopCompletionHandler(restore)
            self._restoreUserInterfaceForPIPStopCompletionHandler = nil
        }

        func setupPipController(_ playerLayer: AVPlayerLayer?) {
            guard let playerLayer else { return }
            if !AVPictureInPictureController.isPictureInPictureSupported() {
                return
            }
            // Create new controller passing reference to the AVPlayerLayer
            _pipController = AVPictureInPictureController(playerLayer: playerLayer)
            if #available(iOS 14.2, *) {
                _pipController?.canStartPictureInPictureAutomaticallyFromInline = true
            }
            _pipController?.delegate = self
        }

        func deinitPipController() {
            cancelPendingStart()
            _pipController = nil
        }

        /// `setUpController` is called while there is no controller, it may be too early to create one.
        func enterPictureInPicture(setUpController: @escaping () -> Void) {
            guard !_isPictureInPictureActive, _startRetry == nil else { return }
            startPictureInPicture(until: Date(timeIntervalSinceNow: 5), setUpController)
        }

        /// A controller that was created a moment ago is not ready (#4534). AVKit ignores the start then, without
        /// telling the delegate, and on the layer of an AVPlayerViewController even when `isPictureInPicturePossible`
        /// is already true. So ask again until it says that picture in picture will start.
        private func startPictureInPicture(until deadline: Date, _ setUpController: @escaping () -> Void) {
            guard Date() < deadline else {
                cancelPendingStart()
                return
            }

            if _pipController == nil {
                setUpController()
            }

            let retry = DispatchWorkItem { [weak self] in
                self?.startPictureInPicture(until: deadline, setUpController)
            }
            _startRetry = retry
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: retry)

            if let _pipController, _pipController.isPictureInPicturePossible {
                _pipController.startPictureInPicture()
            }
        }

        func cancelPendingStart() {
            _startRetry?.cancel()
            _startRetry = nil
        }

        func exitPictureInPicture() {
            cancelPendingStart()
            guard let _pipController else { return }
            if _isPictureInPictureActive {
                let state = UIApplication.shared.applicationState
                if state == .background || state == .inactive {
                    deinitPipController()
                    _onPictureInPictureExit?()
                    _onRestoreUserInterfaceForPictureInPictureStop?()
                } else {
                    _pipController.stopPictureInPicture()
                }
            }
        }
    }
#else
    class RCTPictureInPicture: NSObject, AVPictureInPictureControllerDelegate {
        let _pipController: NSObject? = nil

        func setRestoreUserInterfaceForPIPStopCompletionHandler(_: Bool) {}
        func setupPipController(_: AVPlayerLayer?) {}
        func deinitPipController() {}
        func cancelPendingStart() {}
        func enterPictureInPicture(setUpController _: @escaping () -> Void) {}
        func exitPictureInPicture() {}
    }
#endif
