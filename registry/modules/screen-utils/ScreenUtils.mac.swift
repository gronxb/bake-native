// ScreenUtils on macOS: ProcessInfo display sleep activity and NSWindow.sharingType capture
// prevention. Spec: ScreenUtils.native.ts next to this file; bake build generates ScreenUtilsSpec.
// Copied into the app by `bake add screen-utils` (registry/modules/screen-utils); the app owns it.
#if canImport(AppKit)
import AppKit
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation

/// `native.ScreenUtils` on macOS.
public final class ScreenUtilsModule: ScreenUtilsSpec, @unchecked Sendable {
  internal struct Hooks: @unchecked Sendable {
    var beginSleepActivity: () -> NSObjectProtocol
    var endSleepActivity: (NSObjectProtocol) -> Void
    var screenFrame: @MainActor () -> CGRect?
    var setWindowSharing: @MainActor (NSWindow.SharingType) -> Void
    var center: NotificationCenter

    static let live = Hooks(
      beginSleepActivity: {
        ProcessInfo.processInfo.beginActivity(
          options: [.idleDisplaySleepDisabled, .idleSystemSleepDisabled],
          reason: "BakeNative ScreenUtils keep-awake"
        )
      },
      endSleepActivity: { ProcessInfo.processInfo.endActivity($0) },
      screenFrame: { NSScreen.main?.frame },
      setWindowSharing: { type in
        for window in NSApplication.shared.windows {
          window.sharingType = type
        }
      },
      center: .default
    )
  }

  private let lock = NSLock()
  private let hooks: Hooks
  private var sleepActivity: NSObjectProtocol?

  public convenience init() {
    self.init(hooks: .live)
  }

  internal init(hooks: Hooks) {
    self.hooks = hooks
  }

  deinit {
    if let activity = sleepActivity {
      hooks.endSleepActivity(activity)
    }
  }

  public func setKeepAwake(enabled: Bool) async throws {
    lock.withLock {
      if enabled {
        if sleepActivity == nil {
          sleepActivity = hooks.beginSleepActivity()
        }
      } else if let activity = sleepActivity {
        hooks.endSleepActivity(activity)
        sleepActivity = nil
      }
    }
  }

  public func getBrightness() async throws -> Double {
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ScreenUtils.getBrightness is not available via public AppKit APIs on macOS"
    )
  }

  public func setBrightness(value: Double) async throws {
    guard value.isFinite && value >= 0.0 && value <= 1.0 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "ScreenUtils.setBrightness: value must be finite and in [0, 1]")
    }
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ScreenUtils.setBrightness is not available via public AppKit APIs on macOS"
    )
  }

  @MainActor public func getOrientation() async throws -> ScreenOrientation {
    Self.orientation(for: hooks.screenFrame())
  }

  public func lockOrientation(lock: OrientationLock) async throws {
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ScreenUtils.lockOrientation is not supported on macOS"
    )
  }

  public func unlockOrientation() async throws {}

  @MainActor public func preventScreenCapture(enabled: Bool) async throws {
    hooks.setWindowSharing(enabled ? .none : .readOnly)
  }

  public func onOrientationChange(
    emit: @escaping @Sendable (ScreenOrientation) -> Void
  ) throws -> BakeNativeSubscription {
    let hooks = self.hooks
    final class TokenBox: @unchecked Sendable {
      let token: NSObjectProtocol
      init(_ token: NSObjectProtocol) { self.token = token }
    }
    let boxed = TokenBox(
      hooks.center.addObserver(
        forName: NSApplication.didChangeScreenParametersNotification,
        object: nil,
        queue: .main
      ) { _ in
        MainActor.assumeIsolated {
          emit(Self.orientation(for: hooks.screenFrame()))
        }
      }
    )
    return BakeNativeSubscription {
      hooks.center.removeObserver(boxed.token)
    }
  }

  private static func orientation(for frame: CGRect?) -> ScreenOrientation {
    guard let frame, frame.width > 0, frame.height > 0 else { return .unknown }
    return frame.width >= frame.height ? .landscapeLeft : .portrait
  }
}
#endif
