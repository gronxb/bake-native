// Permissions on iOS: native OS authorization checks and prompts across AVFoundation, Photos,
// UserNotifications, LocalAuthentication, Contacts, EventKit, CoreLocation and CoreBluetooth.
// Spec: Permissions.native.ts next to this file; bake build generates PermissionsSpec.
// Copied into the app by `bake add permissions` (registry/modules/permissions); the app owns it.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AVFoundation
import Contacts
import CoreBluetooth
import CoreLocation
import EventKit
import Foundation
import LocalAuthentication
import Photos
import UserNotifications

/// `native.Permissions`: query and request iOS runtime permissions.
public final class PermissionsModule: PermissionsSpec, @unchecked Sendable {
  struct Backend: Sendable {
    var status: @Sendable (PermissionName) async -> PermissionState
    var request: @Sendable (PermissionName) async -> PermissionState
  }

  private let backend: Backend

  public convenience init() {
    self.init(backend: Self.liveBackend())
  }

  init(backend: Backend) {
    self.backend = backend
  }

  public func status(name: PermissionName) async throws -> PermissionState {
    await backend.status(name)
  }

  public func request(name: PermissionName) async throws -> PermissionState {
    await backend.request(name)
  }

  public func canAskAgain(name: PermissionName) async throws -> Bool {
    if name == .biometrics { return false }
    let current = try await status(name: name)
    if name == .locationAlways {
      return current == .undetermined || current == .limited
    }
    return current == .undetermined
  }

  private static func liveBackend() -> Backend {
    Backend(
      status: { name in
        switch name {
        case .camera:
          return Self.mapAV(AVCaptureDevice.authorizationStatus(for: .video))
        case .microphone:
          return Self.mapAV(AVCaptureDevice.authorizationStatus(for: .audio))
        case .photos:
          return Self.mapPhotos(PHPhotoLibrary.authorizationStatus(for: .readWrite))
        case .notifications:
          let settings = await UNUserNotificationCenter.current().notificationSettings()
          return Self.mapNotifications(settings.authorizationStatus)
        case .biometrics:
          return Self.biometricsStatus()
        case .contacts:
          return Self.mapContacts(CNContactStore.authorizationStatus(for: .contacts))
        case .calendars:
          return Self.mapCalendars(EKEventStore.authorizationStatus(for: .event))
        case .location:
          return await Self.locationStatus(always: false)
        case .locationAlways:
          return await Self.locationStatus(always: true)
        case .bluetooth:
          return Self.mapBluetooth(CBManager.authorization)
        }
      },
      request: { name in
        switch name {
        case .camera:
          let granted = await AVCaptureDevice.requestAccess(for: .video)
          return granted ? .granted : Self.mapAV(AVCaptureDevice.authorizationStatus(for: .video))
        case .microphone:
          let granted = await AVCaptureDevice.requestAccess(for: .audio)
          return granted ? .granted : Self.mapAV(AVCaptureDevice.authorizationStatus(for: .audio))
        case .photos:
          let result = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
          return Self.mapPhotos(result)
        case .notifications:
          let center = UNUserNotificationCenter.current()
          let granted = (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
          if granted { return .granted }
          let settings = await center.notificationSettings()
          return Self.mapNotifications(settings.authorizationStatus)
        case .biometrics:
          return Self.biometricsStatus()
        case .contacts:
          let store = CNContactStore()
          let granted = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            store.requestAccess(for: .contacts) { ok, _ in done.resume(returning: ok) }
          }
          return granted ? .granted : Self.mapContacts(CNContactStore.authorizationStatus(for: .contacts))
        case .calendars:
          let store = EKEventStore()
          let granted: Bool
          if #available(iOS 17.0, *) {
            granted = (try? await store.requestFullAccessToEvents()) ?? false
          } else {
            granted = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
              store.requestAccess(to: .event) { ok, _ in done.resume(returning: ok) }
            }
          }
          return granted ? .granted : Self.mapCalendars(EKEventStore.authorizationStatus(for: .event))
        case .location:
          return await Self.requestLocation(always: false)
        case .locationAlways:
          return await Self.requestLocation(always: true)
        case .bluetooth:
          return Self.mapBluetooth(CBManager.authorization)
        }
      }
    )
  }

  static func mapAV(_ s: AVAuthorizationStatus) -> PermissionState {
    switch s {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }

  static func mapPhotos(_ s: PHAuthorizationStatus) -> PermissionState {
    switch s {
    case .authorized: return .granted
    case .limited: return .limited
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }

  static func mapNotifications(_ s: UNAuthorizationStatus) -> PermissionState {
    switch s {
    case .authorized, .ephemeral: return .granted
    case .provisional: return .limited
    case .denied: return .denied
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }

  static func mapBiometrics(canEvaluate: Bool, error: Error?) -> PermissionState {
    if canEvaluate { return .granted }
    guard let code = (error as? LAError)?.code else { return .restricted }
    switch code {
    case .biometryNotAvailable, .passcodeNotSet:
      return .restricted
    case .biometryNotEnrolled:
      return .undetermined
    case .biometryLockout:
      return .denied
    default:
      return .denied
    }
  }

  private static func biometricsStatus() -> PermissionState {
    let context = LAContext()
    var error: NSError?
    let ok = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    return mapBiometrics(canEvaluate: ok, error: error)
  }

  static func mapContacts(_ s: CNAuthorizationStatus) -> PermissionState {
    switch s {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    default:
      if #available(iOS 18.0, *), s == .limited { return .limited }
      return .denied
    }
  }

  static func mapCalendars(_ s: EKAuthorizationStatus) -> PermissionState {
    if #available(iOS 17.0, *) {
      switch s {
      case .fullAccess: return .granted
      case .writeOnly: return .limited
      case .denied: return .denied
      case .restricted: return .restricted
      case .notDetermined: return .undetermined
      @unknown default: return .denied
      }
    }
    switch s {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }

  @MainActor
  private static func locationStatus(always: Bool) -> PermissionState {
    let manager = CLLocationManager()
    return mapLocation(manager.authorizationStatus, always: always)
  }

  @MainActor
  private static func requestLocation(always: Bool) async -> PermissionState {
    let manager = CLLocationManager()
    let before = manager.authorizationStatus
    if before == .notDetermined || (always && before == .authorizedWhenInUse) {
      if always {
        manager.requestAlwaysAuthorization()
      } else {
        manager.requestWhenInUseAuthorization()
      }
      // Poll authorizationStatus briefly without an NSObject delegate.
      for _ in 0..<60 {
        try? await Task.sleep(nanoseconds: 100_000_000)
        let now = manager.authorizationStatus
        if now != before {
          return mapLocation(now, always: always)
        }
      }
    }
    return mapLocation(manager.authorizationStatus, always: always)
  }

  static func mapLocation(_ s: CLAuthorizationStatus, always: Bool) -> PermissionState {
    switch s {
    case .authorizedAlways: return .granted
    case .authorizedWhenInUse: return always ? .limited : .granted
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }

  static func mapBluetooth(_ s: CBManagerAuthorization) -> PermissionState {
    switch s {
    case .allowedAlways: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    case .notDetermined: return .undetermined
    @unknown default: return .denied
    }
  }
}
#endif
