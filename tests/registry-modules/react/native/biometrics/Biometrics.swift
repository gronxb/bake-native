// Biometrics on iOS and macOS: LocalAuthentication (LAContext). Spec: Biometrics.native.ts next
// to this file; bake build generates BiometricsSpec. Copied into the app by `bake add biometrics`
// (registry/modules/biometrics); the app owns it.
//
// Add `NSFaceIDUsageDescription` to Info.plist on iOS so Face ID prompts display your app's
// reason instead of failing with LAError.biometryNotAvailable.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import LocalAuthentication

/// `native.Biometrics`: Face ID, Touch ID, and Optic ID through `LAContext`.
public final class BiometricsModule: BiometricsSpec {
  protocol AuthContext: AnyObject, Sendable {
    var biometryType: LABiometryType { get }
    var localizedCancelTitle: String? { get set }
    var localizedFallbackTitle: String? { get set }
    func canEvaluate(_ policy: LAPolicy) -> (Bool, Error?)
    func evaluate(_ policy: LAPolicy, localizedReason: String) async throws -> Bool
  }

  private final class LiveContext: AuthContext, @unchecked Sendable {
    private let context = LAContext()
    var biometryType: LABiometryType { context.biometryType }
    var localizedCancelTitle: String? {
      get { context.localizedCancelTitle }
      set { context.localizedCancelTitle = newValue }
    }
    var localizedFallbackTitle: String? {
      get { context.localizedFallbackTitle }
      set { context.localizedFallbackTitle = newValue }
    }
    func canEvaluate(_ policy: LAPolicy) -> (Bool, Error?) {
      var error: NSError?
      let ok = context.canEvaluatePolicy(policy, error: &error)
      return (ok, error)
    }
    func evaluate(_ policy: LAPolicy, localizedReason: String) async throws -> Bool {
      try await context.evaluatePolicy(policy, localizedReason: localizedReason)
    }
  }

  private let makeContext: @Sendable () -> any AuthContext

  public init() {
    self.makeContext = { LiveContext() }
  }

  init(makeContext: @escaping @Sendable () -> any AuthContext) {
    self.makeContext = makeContext
  }

  public func isAvailable() async throws -> Bool {
    let context = makeContext()
    let (ok, error) = context.canEvaluate(.deviceOwnerAuthenticationWithBiometrics)
    if ok {
      return true
    }
    if let laError = error as? LAError {
      switch laError.code {
      case .biometryNotEnrolled, .biometryLockout, .passcodeNotSet:
        return context.biometryType != .none
      default:
        return false
      }
    }
    return false
  }

  public func isEnrolled() async throws -> Bool {
    let context = makeContext()
    let (ok, error) = context.canEvaluate(.deviceOwnerAuthenticationWithBiometrics)
    if ok {
      return true
    }
    if let laError = error as? LAError, laError.code == .biometryLockout {
      return true
    }
    return false
  }

  public func supportedTypes() async throws -> [BiometryType] {
    let context = makeContext()
    _ = context.canEvaluate(.deviceOwnerAuthenticationWithBiometrics)
    switch context.biometryType {
    case .touchID:
      return [.touchId]
    case .faceID:
      return [.faceId]
    case .none:
      return []
    default:
      #if os(visionOS)
      if context.biometryType == .opticID { return [.opticId] }
      #endif
      if #available(iOS 17.0, macOS 15.0, *) {
        if context.biometryType == .opticID { return [.opticId] }
      }
      return []
    }
  }

  public func authenticate(options: BiometricPromptOptions) async throws -> BiometricAuthResult {
    let prompt = options.promptMessage.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !prompt.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Biometrics.authenticate: promptMessage must not be empty")
    }
    let context = makeContext()
    if let cancelLabel = options.cancelLabel {
      context.localizedCancelTitle = cancelLabel
    }
    if let fallbackLabel = options.fallbackLabel {
      context.localizedFallbackTitle = fallbackLabel
    } else if options.disableDeviceFallback == true {
      context.localizedFallbackTitle = ""
    }
    let policy: LAPolicy =
      options.disableDeviceFallback == true
      ? .deviceOwnerAuthenticationWithBiometrics
      : .deviceOwnerAuthentication

    let (canEval, canError) = context.canEvaluate(policy)
    guard canEval else {
      return BiometricAuthResult(
        success: false,
        code: Self.errorCode(from: canError) ?? .unavailable,
        error: canError?.localizedDescription ?? "Biometric authentication is not available"
      )
    }

    do {
      let ok = try await context.evaluate(policy, localizedReason: prompt)
      return BiometricAuthResult(
        success: ok,
        code: ok ? nil : .failed,
        error: ok ? nil : "Authentication failed"
      )
    } catch {
      return BiometricAuthResult(
        success: false,
        code: Self.errorCode(from: error) ?? .failed,
        error: error.localizedDescription
      )
    }
  }

  static func errorCode(from error: Error?) -> BiometricErrorCode? {
    guard let laError = error as? LAError else { return nil }
    switch laError.code {
    case .userCancel, .systemCancel, .appCancel:
      return .cancelled
    case .biometryLockout:
      return .lockout
    case .biometryNotEnrolled, .passcodeNotSet:
      return .notEnrolled
    case .biometryNotAvailable:
      return .unavailable
    default:
      return .failed
    }
  }
}
