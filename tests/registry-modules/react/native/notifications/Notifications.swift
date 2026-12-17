// Notifications on iOS and macOS: UserNotifications (UNUserNotificationCenter) async APIs.
// Spec: Notifications.native.ts next to this file; bake build generates NotificationsSpec.
// Copied into the app by `bake add notifications` (registry/modules/notifications); the app owns it.
//
// Host AppDelegate hooks can forward remote push tokens and notification callbacks via
// `NotificationsModule.setPushToken(_:)`, `NotificationsModule.dispatchReceive(_:)`, and
// `NotificationsModule.dispatchResponse(_:)`.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import UserNotifications
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// `native.Notifications`: local scheduling, badge counts, push token, and notification events.
public final class NotificationsModule: NotificationsSpec {
  final class Hub: @unchecked Sendable {
    let lock = NSLock()
    var pushToken: String?
    var pendingResponse: NotificationPayload?
    var tokenListeners: [UUID: @Sendable (String) -> Void] = [:]
    var badgeCount: Int = 0
    var receiveListeners: [UUID: @Sendable (NotificationPayload) -> Void] = [:]
    var responseListeners: [UUID: @Sendable (NotificationPayload) -> Void] = [:]
  }

  struct Center: Sendable {
    var add: @Sendable (UNNotificationRequest) async throws -> Void
    var remove: @Sendable ([String]) -> Void
    var removeAll: @Sendable () -> Void
    var getBadge: @Sendable () async -> Int?
    var setBadge: @Sendable (Int) async -> Void
  }

  private static let hub = Hub()
  private let instanceHub: Hub
  private let center: Center

  public convenience init() {
    self.init(hub: Self.hub, center: Self.liveCenter())
  }

  init(hub: Hub, center: Center) {
    self.instanceHub = hub
    self.center = center
  }

  #if os(macOS)
  static var hasAppBundle: Bool {
    Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
  }
  #endif

  private static func liveCenter() -> Center {
    Center(
      add: { unRequest in
        #if os(macOS)
        guard Self.hasAppBundle else {
          throw BakeNativeModuleError(
            code: "E_UNAVAILABLE",
            "Notifications.scheduleLocal requires a bundled macOS application"
          )
        }
        #endif
        try await UNUserNotificationCenter.current().add(unRequest)
      },
      remove: { ids in
        #if os(macOS)
        guard Self.hasAppBundle else { return }
        #endif
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
      },
      removeAll: {
        #if os(macOS)
        guard Self.hasAppBundle else { return }
        #endif
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
      },
      getBadge: { @MainActor in
        #if canImport(UIKit)
        return UIApplication.shared.applicationIconBadgeNumber
        #elseif canImport(AppKit)
        if let label = NSApplication.shared.dockTile.badgeLabel, let n = Int(label) {
          return n
        }
        return nil
        #else
        return nil
        #endif
      },
      setBadge: { @MainActor count in
        #if os(macOS)
        let hasBundle = Self.hasAppBundle
        #else
        let hasBundle = true
        #endif
        if hasBundle, #available(iOS 16.0, macOS 13.0, *) {
          do {
            try await UNUserNotificationCenter.current().setBadgeCount(count)
            return
          } catch {
            // Fall through to platform badge setter if authorization has not been granted yet.
          }
        }
        #if canImport(UIKit)
        UIApplication.shared.applicationIconBadgeNumber = count
        #elseif canImport(AppKit)
        NSApplication.shared.dockTile.badgeLabel = count > 0 ? "\(count)" : nil
        #endif
      }
    )
  }

  /// Records the APNs device token string supplied by the host application.
  public static func setPushToken(_ token: String?) {
    setPushToken(token, in: hub)
  }

  static func setPushToken(_ token: String?, in hub: Hub) {
    hub.lock.lock()
    let previous = hub.pushToken
    hub.pushToken = token
    let listeners = Array(hub.tokenListeners.values)
    hub.lock.unlock()
    if let token, previous != nil, previous != token {
      for emit in listeners { emit(token) }
    }
  }

  /// Forwards a foreground notification payload to active JS `onReceive` subscribers.
  public static func dispatchReceive(_ payload: NotificationPayload) {
    dispatchReceive(payload, in: hub)
  }

  static func dispatchReceive(_ payload: NotificationPayload, in hub: Hub) {
    hub.lock.lock()
    let listeners = Array(hub.receiveListeners.values)
    hub.lock.unlock()
    for emit in listeners { emit(payload) }
  }

  /// Forwards a notification tap/action payload to active JS `onResponse` subscribers.
  public static func dispatchResponse(_ payload: NotificationPayload) {
    dispatchResponse(payload, in: hub)
  }

  static func dispatchResponse(_ payload: NotificationPayload, in hub: Hub) {
    hub.lock.lock()
    let listeners = Array(hub.responseListeners.values)
    if listeners.isEmpty { hub.pendingResponse = payload }
    hub.lock.unlock()
    for emit in listeners { emit(payload) }
  }

  public func scheduleLocal(request: LocalNotificationRequest) async throws -> String {
    let title = request.title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Notifications.scheduleLocal: title must not be empty")
    }
    if let delay = request.delaySeconds {
      guard delay.isFinite && delay >= 0 else {
        throw BakeNativeModuleError(
          code: "E_ARGUMENT",
          "Notifications.scheduleLocal: delaySeconds must be finite and >= 0"
        )
      }
    }
    if let badge = request.badge, badge < 0 {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Notifications.scheduleLocal: badge must be >= 0")
    }

    let id = (request.id?.isEmpty == false) ? request.id! : UUID().uuidString
    let content = UNMutableNotificationContent()
    content.title = title
    if let body = request.body {
      content.body = body
    }
    if let badge = request.badge {
      content.badge = NSNumber(value: badge)
    }
    if let data = request.data {
      content.userInfo = data
    }
    content.sound = .default

    let trigger: UNNotificationTrigger?
    if let delay = request.delaySeconds, delay > 0 {
      trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1.0, delay), repeats: false)
    } else {
      trigger = nil
    }

    let unRequest = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
    do {
      try await center.add(unRequest)
    } catch let error as BakeNativeModuleError {
      throw error
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "Notifications.scheduleLocal failed: \(error.localizedDescription)")
    }
    return id
  }

  public func cancel(id: String) async throws {
    center.remove([id])
  }

  public func cancelAll() async throws {
    center.removeAll()
  }

  public func getBadgeCount() async throws -> Int {
    if let platformCount = await center.getBadge() {
      return platformCount
    }
    return instanceHub.lock.withLock { instanceHub.badgeCount }
  }

  public func setBadgeCount(count: Int) async throws {
    guard count >= 0 else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Notifications.setBadgeCount: count must be >= 0")
    }
    instanceHub.lock.withLock { instanceHub.badgeCount = count }
    await center.setBadge(count)
  }

  public func getPushToken() async throws -> String? {
    instanceHub.lock.withLock { instanceHub.pushToken }
  }

  public func getDevicePushToken() async throws -> DevicePushToken? {
    #if os(iOS)
    return try await APNsRegistration.device()
    #else
    return nil
    #endif
  }

  public func onTokenChange(emit: @escaping @Sendable (String) -> Void) throws -> BakeNativeSubscription {
    let key = UUID()
    let hub = instanceHub
    hub.lock.withLock { hub.tokenListeners[key] = emit }
    return BakeNativeSubscription {
      hub.lock.withLock { hub.tokenListeners[key] = nil }
    }
  }

  public func getInitialResponse() async throws -> NotificationPayload? {
    instanceHub.lock.withLock {
      defer { instanceHub.pendingResponse = nil }
      return instanceHub.pendingResponse
    }
  }

  public func onReceive(emit: @escaping @Sendable (NotificationPayload) -> Void) throws -> BakeNativeSubscription {
    let token = UUID()
    let hub = instanceHub
    hub.lock.withLock { hub.receiveListeners[token] = emit }
    return BakeNativeSubscription {
      hub.lock.withLock { _ = hub.receiveListeners.removeValue(forKey: token) }
    }
  }

  public func onResponse(emit: @escaping @Sendable (NotificationPayload) -> Void) throws -> BakeNativeSubscription {
    let token = UUID()
    let hub = instanceHub
    hub.lock.withLock { hub.responseListeners[token] = emit }
    return BakeNativeSubscription {
      hub.lock.withLock { _ = hub.responseListeners.removeValue(forKey: token) }
    }
  }
}
