// Tests for Permissions.mac.swift / Permissions.ios.swift: the members as JS calls them
// (invokeAsync), OS status mappings, canAskAgain rules, and fail-closed E_ARGUMENT checks.
import AVFoundation
import Contacts
import CoreBluetooth
import CoreLocation
import EventKit
import Foundation
import LocalAuthentication
import Photos
import UserNotifications
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class PermissionsTests: XCTestCase {
  private func errorCode(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testStatusRequestAndCanAskAgainAcrossAllPermissions() async throws {
    final class StateStore: @unchecked Sendable {
      let lock = NSLock()
      var states: [PermissionName: PermissionState] = [
        .camera: .undetermined,
        .photos: .limited,
        .microphone: .denied,
        .location: .granted,
        .locationAlways: .limited,
        .notifications: .undetermined,
        .biometrics: .undetermined,
        .contacts: .restricted,
        .calendars: .undetermined,
        .bluetooth: .undetermined,
      ]
    }
    let store = StateStore()
    let m = PermissionsModule(backend: .init(
      status: { name in
        store.lock.withLock { store.states[name] ?? .restricted }
      },
      request: { name in
        store.lock.withLock {
          let next: PermissionState = name == .microphone ? .denied : .granted
          store.states[name] = next
          return next
        }
      }
    ))

    let stCamera = try await m.invokeAsync("status", ["camera"]) as? String
    let stPhotos = try await m.invokeAsync("status", ["photos"]) as? String
    let stMic = try await m.invokeAsync("status", ["microphone"]) as? String
    let stLoc = try await m.invokeAsync("status", ["location"]) as? String
    let stContacts = try await m.invokeAsync("status", ["contacts"]) as? String
    XCTAssertEqual(stCamera, "undetermined")
    XCTAssertEqual(stPhotos, "limited")
    XCTAssertEqual(stMic, "denied")
    XCTAssertEqual(stLoc, "granted")
    XCTAssertEqual(stContacts, "restricted")

    // canAskAgain rules
    let askCamera = try await m.invokeAsync("canAskAgain", ["camera"]) as? Bool
    let askMic = try await m.invokeAsync("canAskAgain", ["microphone"]) as? Bool
    let askLoc = try await m.invokeAsync("canAskAgain", ["location"]) as? Bool
    let askContacts = try await m.invokeAsync("canAskAgain", ["contacts"]) as? Bool
    let askPhotos = try await m.invokeAsync("canAskAgain", ["photos"]) as? Bool
    let askBio = try await m.invokeAsync("canAskAgain", ["biometrics"]) as? Bool
    XCTAssertEqual(askCamera, true)
    XCTAssertEqual(askMic, false)
    XCTAssertEqual(askLoc, false)
    XCTAssertEqual(askContacts, false)
    XCTAssertEqual(askPhotos, false)
    // Biometrics never prompts via Permissions.request
    XCTAssertEqual(askBio, false)

    let askAlways = try await m.invokeAsync("canAskAgain", ["locationAlways"]) as? Bool
    #if canImport(UIKit)
    XCTAssertEqual(askAlways, true)
    #else
    XCTAssertEqual(askAlways, false)
    #endif

    // Request updates state and flips canAskAgain to false
    let reqCamera = try await m.invokeAsync("request", ["camera"]) as? String
    let stCameraAfter = try await m.invokeAsync("status", ["camera"]) as? String
    let askCameraAfter = try await m.invokeAsync("canAskAgain", ["camera"]) as? Bool
    let reqMic = try await m.invokeAsync("request", ["microphone"]) as? String
    XCTAssertEqual(reqCamera, "granted")
    XCTAssertEqual(stCameraAfter, "granted")
    XCTAssertEqual(askCameraAfter, false)
    XCTAssertEqual(reqMic, "denied")
  }

  func testNativeStatusMappers() {
    XCTAssertEqual(PermissionsModule.mapAV(.authorized), .granted)
    XCTAssertEqual(PermissionsModule.mapAV(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapAV(.restricted), .restricted)
    XCTAssertEqual(PermissionsModule.mapAV(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapPhotos(.authorized), .granted)
    XCTAssertEqual(PermissionsModule.mapPhotos(.limited), .limited)
    XCTAssertEqual(PermissionsModule.mapPhotos(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapPhotos(.restricted), .restricted)
    XCTAssertEqual(PermissionsModule.mapPhotos(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapNotifications(.authorized), .granted)
    XCTAssertEqual(PermissionsModule.mapNotifications(.provisional), .limited)
    XCTAssertEqual(PermissionsModule.mapNotifications(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapNotifications(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapContacts(.authorized), .granted)
    XCTAssertEqual(PermissionsModule.mapContacts(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapContacts(.restricted), .restricted)
    XCTAssertEqual(PermissionsModule.mapContacts(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapCalendars(.fullAccess), .granted)
    XCTAssertEqual(PermissionsModule.mapCalendars(.writeOnly), .limited)
    XCTAssertEqual(PermissionsModule.mapCalendars(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapCalendars(.restricted), .restricted)
    XCTAssertEqual(PermissionsModule.mapCalendars(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapLocation(.authorizedAlways, always: true), .granted)
    XCTAssertEqual(PermissionsModule.mapLocation(.denied, always: false), .denied)
    XCTAssertEqual(PermissionsModule.mapLocation(.restricted, always: false), .restricted)
    XCTAssertEqual(PermissionsModule.mapLocation(.notDetermined, always: false), .undetermined)
    #if canImport(UIKit)
    XCTAssertEqual(PermissionsModule.mapLocation(.authorizedWhenInUse, always: false), .granted)
    XCTAssertEqual(PermissionsModule.mapLocation(.authorizedWhenInUse, always: true), .limited)
    #endif

    XCTAssertEqual(PermissionsModule.mapBluetooth(.allowedAlways), .granted)
    XCTAssertEqual(PermissionsModule.mapBluetooth(.denied), .denied)
    XCTAssertEqual(PermissionsModule.mapBluetooth(.restricted), .restricted)
    XCTAssertEqual(PermissionsModule.mapBluetooth(.notDetermined), .undetermined)

    XCTAssertEqual(PermissionsModule.mapBiometrics(canEvaluate: true, error: nil), .granted)
    XCTAssertEqual(PermissionsModule.mapBiometrics(canEvaluate: false, error: nil), .restricted)
    XCTAssertEqual(
      PermissionsModule.mapBiometrics(canEvaluate: false, error: NSError(domain: LAError.errorDomain, code: LAError.biometryNotAvailable.rawValue)),
      .restricted
    )
    XCTAssertEqual(
      PermissionsModule.mapBiometrics(canEvaluate: false, error: NSError(domain: LAError.errorDomain, code: LAError.passcodeNotSet.rawValue)),
      .restricted
    )
    XCTAssertEqual(
      PermissionsModule.mapBiometrics(canEvaluate: false, error: NSError(domain: LAError.errorDomain, code: LAError.biometryNotEnrolled.rawValue)),
      .undetermined
    )
    XCTAssertEqual(
      PermissionsModule.mapBiometrics(canEvaluate: false, error: NSError(domain: LAError.errorDomain, code: LAError.biometryLockout.rawValue)),
      .denied
    )
  }

  #if os(macOS)
  func testUnbundledNotificationsDoesNotCrashAndFailsClosed() async throws {
    let live = PermissionsModule()
    let state = try await live.invokeAsync("status", ["notifications"]) as? String
    if !PermissionsModule.hasAppBundle {
      XCTAssertEqual(state, "restricted")
    } else {
      XCTAssertNotNil(state)
    }
  }
  #endif

  func testBadArgumentsFailClosed() async {
    let m = PermissionsModule(backend: .init(status: { _ in .denied }, request: { _ in .denied }))
    let c1 = await errorCode { try await m.invokeAsync("status", ["notAPermission"]) }
    XCTAssertEqual(c1, "E_ARGUMENT")
    let c2 = await errorCode { try await m.invokeAsync("status", []) }
    XCTAssertEqual(c2, "E_ARGUMENT")
    let c3 = await errorCode { try await m.invokeAsync("request", [42]) }
    XCTAssertEqual(c3, "E_ARGUMENT")
    let c4 = await errorCode { try await m.invokeAsync("canAskAgain", ["camera", "extra"]) }
    XCTAssertEqual(c4, "E_ARGUMENT")
  }
}
