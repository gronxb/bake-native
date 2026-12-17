// Tests for Biometrics.swift: isAvailable, isEnrolled, supportedTypes, authenticate (policies,
// labels, LAError code mapping), and fail-closed E_ARGUMENT checks without OS prompts.
import Foundation
import LocalAuthentication
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class BiometricsTests: XCTestCase {
  final class FakeAuthContext: BiometricsModule.AuthContext, @unchecked Sendable {
    var biometryType: LABiometryType = .touchID
    var localizedCancelTitle: String?
    var localizedFallbackTitle: String?
    var canEvalResult: (Bool, Error?) = (true, nil)
    var evalResult: Result<Bool, Error> = .success(true)
    var lastPolicy: LAPolicy?
    var lastReason: String?

    func canEvaluate(_ policy: LAPolicy) -> (Bool, Error?) {
      lastPolicy = policy
      return canEvalResult
    }

    func evaluate(_ policy: LAPolicy, localizedReason: String) async throws -> Bool {
      lastPolicy = policy
      lastReason = localizedReason
      return try evalResult.get()
    }
  }

  private func laError(_ code: LAError.Code) -> NSError {
    NSError(domain: LAError.errorDomain, code: code.rawValue, userInfo: [NSLocalizedDescriptionKey: "la-\(code.rawValue)"])
  }

  private func errorCode(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testAvailabilityEnrollmentAndSupportedTypes() async throws {
    let ctx = FakeAuthContext()
    let m = BiometricsModule { ctx }

    // Available + enrolled Touch ID
    ctx.biometryType = .touchID
    ctx.canEvalResult = (true, nil)
    let avail1 = try await m.invokeAsync("isAvailable", []) as? Bool
    let enr1 = try await m.invokeAsync("isEnrolled", []) as? Bool
    let types1 = try await m.invokeAsync("supportedTypes", []) as? [String]
    XCTAssertEqual(avail1, true)
    XCTAssertEqual(enr1, true)
    XCTAssertEqual(types1, ["touchId"])

    // Face ID hardware present, not enrolled -> available = true, enrolled = false
    ctx.biometryType = .faceID
    ctx.canEvalResult = (false, laError(.biometryNotEnrolled))
    let avail2 = try await m.invokeAsync("isAvailable", []) as? Bool
    let enr2 = try await m.invokeAsync("isEnrolled", []) as? Bool
    let types2 = try await m.invokeAsync("supportedTypes", []) as? [String]
    XCTAssertEqual(avail2, true)
    XCTAssertEqual(enr2, false)
    XCTAssertEqual(types2, ["faceId"])

    // Locked out -> still available AND enrolled
    ctx.canEvalResult = (false, laError(.biometryLockout))
    let avail3 = try await m.invokeAsync("isAvailable", []) as? Bool
    let enr3 = try await m.invokeAsync("isEnrolled", []) as? Bool
    XCTAssertEqual(avail3, true)
    XCTAssertEqual(enr3, true)

    // No hardware -> neither available nor enrolled, empty supportedTypes
    ctx.biometryType = .none
    ctx.canEvalResult = (false, laError(.biometryNotAvailable))
    let avail4 = try await m.invokeAsync("isAvailable", []) as? Bool
    let enr4 = try await m.invokeAsync("isEnrolled", []) as? Bool
    let types4 = try await m.invokeAsync("supportedTypes", []) as? [String]
    XCTAssertEqual(avail4, false)
    XCTAssertEqual(enr4, false)
    XCTAssertEqual(types4, [])
  }

  func testAuthenticateSuccessPoliciesLabelsAndErrors() async throws {
    let ctx = FakeAuthContext()
    let m = BiometricsModule { ctx }

    // Default policy allows device fallback
    let okRaw = try await m.invokeAsync("authenticate", [[
      "promptMessage": "  Unlock vault  ",
      "cancelLabel": "Abort",
      "fallbackLabel": "Use Passcode",
    ]])
    let ok = try XCTUnwrap(okRaw as? [String: Any])
    XCTAssertEqual(ok["success"] as? Bool, true)
    XCTAssertNil(ok["code"])
    XCTAssertEqual(ctx.lastPolicy, .deviceOwnerAuthentication)
    XCTAssertEqual(ctx.lastReason, "Unlock vault")
    XCTAssertEqual(ctx.localizedCancelTitle, "Abort")
    XCTAssertEqual(ctx.localizedFallbackTitle, "Use Passcode")

    // disableDeviceFallback uses biometrics-only policy and hides fallback button
    ctx.localizedFallbackTitle = nil
    _ = try await m.invokeAsync("authenticate", [[
      "promptMessage": "Biometrics only",
      "disableDeviceFallback": true,
    ]])
    XCTAssertEqual(ctx.lastPolicy, .deviceOwnerAuthenticationWithBiometrics)
    XCTAssertEqual(ctx.localizedFallbackTitle, "")

    // canEvaluatePolicy failure returns structured error code without throwing
    ctx.canEvalResult = (false, laError(.biometryNotEnrolled))
    let notEnrolledRaw = try await m.invokeAsync("authenticate", [["promptMessage": "Go"]])
    let notEnrolled = try XCTUnwrap(notEnrolledRaw as? [String: Any])
    XCTAssertEqual(notEnrolled["success"] as? Bool, false)
    XCTAssertEqual(notEnrolled["code"] as? String, "notEnrolled")

    // evaluatePolicy errors map cleanly
    ctx.canEvalResult = (true, nil)
    for (la, expected): (LAError.Code, String) in [
      (.userCancel, "cancelled"),
      (.systemCancel, "cancelled"),
      (.appCancel, "cancelled"),
      (.biometryLockout, "lockout"),
      (.passcodeNotSet, "notEnrolled"),
      (.biometryNotAvailable, "unavailable"),
      (.authenticationFailed, "failed"),
    ] {
      ctx.evalResult = .failure(laError(la))
      let resRaw = try await m.invokeAsync("authenticate", [["promptMessage": "Verify"]])
      let res = try XCTUnwrap(resRaw as? [String: Any])
      XCTAssertEqual(res["success"] as? Bool, false)
      XCTAssertEqual(res["code"] as? String, expected)
    }
  }

  func testBadArgumentsFailClosed() async {
    let m = BiometricsModule { FakeAuthContext() }
    let c1 = await errorCode { try await m.invokeAsync("authenticate", [["promptMessage": ""]]) }
    XCTAssertEqual(c1, "E_ARGUMENT")
    let c2 = await errorCode { try await m.invokeAsync("authenticate", [["promptMessage": "   \n\t "]]) }
    XCTAssertEqual(c2, "E_ARGUMENT")
    let c3 = await errorCode { try await m.invokeAsync("authenticate", []) }
    XCTAssertEqual(c3, "E_ARGUMENT")
    let c4 = await errorCode { try await m.invokeAsync("isAvailable", ["extra"]) }
    XCTAssertEqual(c4, "E_ARGUMENT")
  }
}
