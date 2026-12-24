// ScreenUtils on iOS: UIApplication.isIdleTimerDisabled, UIScreen.brightness,
// UIWindowScene.requestGeometryUpdate, secure overlay protection, and block-based
// UIDevice.orientationDidChangeNotification (zero ObjC). Spec: ScreenUtils.native.ts next to
// this file; bake build generates ScreenUtilsSpec. Copied into the app by `bake add screen-utils`
// (registry/modules/screen-utils); the app owns it.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#endif
import Foundation
import UIKit

/// `native.ScreenUtils` on iOS.
public final class ScreenUtilsModule: ScreenUtilsSpec, @unchecked Sendable {
  private let lock = NSLock()
  private var secureField: UITextField?
  /// How often a screen with this module closed.
  private var closes = 0
  @MainActor private static var awake = KeepAwakeOwners()

  private let isIdleTimerDisabled: @MainActor () -> Bool
  private let setIdleTimerDisabled: @MainActor (Bool) -> Void

  public convenience init() {
    self.init(
      isIdleTimerDisabled: { UIApplication.shared.isIdleTimerDisabled },
      setIdleTimerDisabled: { UIApplication.shared.isIdleTimerDisabled = $0 })
  }

  /// Tests pass a flag of their own: without an app, the system's flag never changes.
  init(
    isIdleTimerDisabled: @escaping @MainActor () -> Bool,
    setIdleTimerDisabled: @escaping @MainActor (Bool) -> Void
  ) {
    self.isIdleTimerDisabled = isIdleTimerDisabled
    self.setIdleTimerDisabled = setIdleTimerDisabled
  }

  public func setKeepAwake(enabled: Bool) async throws {
    let began = lock.withLock { closes }
    try await setKeepAwake(enabled, began: began)
  }

  /// `began`: `closes` when JavaScript asked.
  @MainActor func setKeepAwake(_ enabled: Bool, began: Int) throws {
    // A call that comes late may neither keep the screen on nor turn off what is on since.
    guard lock.withLock({ closes }) == began else {
      throw BakeNativeModuleError(code: "E_FAILED", "ScreenUtils.setKeepAwake: the screen closed before it ran")
    }
    guard enabled else { return letSleep() }
    setIdleTimerDisabled(Self.awake.hold(ObjectIdentifier(self), current: isIdleTimerDisabled()))
  }

  /// The screen closed: takes back its keep-awake.
  @MainActor public func releaseResources() {
    lock.withLock { closes += 1 }
    letSleep()
  }

  @MainActor private func letSleep() {
    setIdleTimerDisabled(Self.awake.release(ObjectIdentifier(self), current: isIdleTimerDisabled()))
  }

  @MainActor public func getBrightness() async throws -> Double {
    Double(Self.activeScreen()?.brightness ?? UIScreen.main.brightness)
  }

  @MainActor public func setBrightness(value: Double) async throws {
    guard value.isFinite && value >= 0.0 && value <= 1.0 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "ScreenUtils.setBrightness: value must be finite and in [0, 1]")
    }
    (Self.activeScreen() ?? UIScreen.main).brightness = CGFloat(value)
  }

  @MainActor public func getOrientation() async throws -> ScreenOrientation {
    Self.currentOrientation()
  }

  @MainActor public func lockOrientation(lock: OrientationLock) async throws {
    guard let scene = Self.activeWindowScene() else {
      throw BakeNativeModuleError(code: "E_UNAVAILABLE", "ScreenUtils.lockOrientation: no active window scene")
    }
    let mask = Self.mask(for: lock)
    if #available(iOS 16.0, *) {
      final class OnceGate: @unchecked Sendable {
        private let lock = NSLock()
        private var done = false
        func claim() -> Bool {
          lock.withLock {
            let first = !done
            done = true
            return first
          }
        }
      }
      try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
        let gate = OnceGate()
        let finish: @Sendable (Result<Void, Error>) -> Void = { result in
          guard gate.claim() else { return }
          switch result {
          case .success: cont.resume()
          case .failure(let error): cont.resume(throwing: error)
          }
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
          finish(.failure(BakeNativeModuleError(code: "E_FAILED", error.localizedDescription)))
        }
        DispatchQueue.main.async {
          finish(.success(()))
        }
      }
    } else {
      throw BakeNativeModuleError(code: "E_UNAVAILABLE", "ScreenUtils.lockOrientation requires iOS 16+")
    }
  }

  @MainActor public func unlockOrientation() async throws {
    try await lockOrientation(lock: .all)
  }

  @MainActor public func preventScreenCapture(enabled: Bool) async throws {
    guard let window = Self.activeWindowScene()?.windows.first(where: { $0.isKeyWindow })
      ?? Self.activeWindowScene()?.windows.first else {
      throw BakeNativeModuleError(code: "E_UNAVAILABLE", "ScreenUtils.preventScreenCapture: no active window")
    }
    let existing = lock.withLock { secureField }

    if enabled {
      if let field = existing {
        field.isSecureTextEntry = true
        return
      }
      let field = UITextField()
      field.isSecureTextEntry = true
      field.isUserInteractionEnabled = false
      window.addSubview(field)
      window.layer.superlayer?.addSublayer(field.layer)
      field.layer.sublayers?.last?.addSublayer(window.layer)
      lock.withLock { secureField = field }
    } else if let field = existing {
      field.isSecureTextEntry = false
    }
  }

  public func onOrientationChange(
    emit: @escaping @Sendable (ScreenOrientation) -> Void
  ) throws -> BakeNativeSubscription {
    DispatchQueue.main.async {
      UIDevice.current.beginGeneratingDeviceOrientationNotifications()
    }
    final class TokenBox: @unchecked Sendable {
      let token: NSObjectProtocol
      init(_ token: NSObjectProtocol) { self.token = token }
    }
    let boxed = TokenBox(
      NotificationCenter.default.addObserver(
        forName: UIDevice.orientationDidChangeNotification,
        object: nil,
        queue: .main
      ) { _ in
        MainActor.assumeIsolated {
          emit(Self.currentOrientation())
        }
      }
    )
    return BakeNativeSubscription {
      NotificationCenter.default.removeObserver(boxed.token)
      DispatchQueue.main.async {
        UIDevice.current.endGeneratingDeviceOrientationNotifications()
      }
    }
  }

  @MainActor private static func activeWindowScene() -> UIWindowScene? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
  }

  @MainActor private static func activeScreen() -> UIScreen? {
    activeWindowScene()?.screen
  }

  @MainActor private static func currentOrientation() -> ScreenOrientation {
    if let orientation = activeWindowScene()?.interfaceOrientation {
      switch orientation {
      case .portrait: return .portrait
      case .portraitUpsideDown: return .portraitUpsideDown
      case .landscapeLeft: return .landscapeLeft
      case .landscapeRight: return .landscapeRight
      default: return .unknown
      }
    }
    switch UIDevice.current.orientation {
    case .portrait: return .portrait
    case .portraitUpsideDown: return .portraitUpsideDown
    case .landscapeLeft: return .landscapeLeft
    case .landscapeRight: return .landscapeRight
    default: return .unknown
    }
  }

  private static func mask(for lock: OrientationLock) -> UIInterfaceOrientationMask {
    switch lock {
    case .default, .all: return .all
    case .portrait: return .portrait
    case .landscape: return .landscape
    case .landscapeLeft: return .landscapeLeft
    case .landscapeRight: return .landscapeRight
    }
  }
}
#endif
