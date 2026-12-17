// Tests for Notifications.swift: scheduleLocal, cancel/cancelAll, badge counts, push token
// rotation, initial response consume-once, onReceive/onResponse events, and E_ARGUMENT/E_FAILED.
import Foundation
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

final class NotificationsTests: XCTestCase {
  final class FakeCenter: @unchecked Sendable {
    let lock = NSLock()
    var added: [UNNotificationRequest] = []
    var removedIds: [[String]] = []
    var removedAllCount = 0
    var badge: Int?
    var failAdd: Error?

    var center: NotificationsModule.Center {
      .init(
        add: { req in
          let err: Error? = self.lock.withLock {
            if let e = self.failAdd { return e }
            self.added.append(req)
            return nil
          }
          if let err { throw err }
        },
        remove: { ids in
          self.lock.withLock { self.removedIds.append(ids) }
        },
        removeAll: {
          self.lock.withLock { self.removedAllCount += 1 }
        },
        getBadge: {
          self.lock.withLock { self.badge }
        },
        setBadge: { count in
          self.lock.withLock { self.badge = count }
        }
      )
    }
  }

  private func errorCode(_ call: () async throws -> Any?) async -> String? {
    do {
      _ = try await call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testScheduleCancelAndTriggerClamping() async throws {
    let fake = FakeCenter()
    let m = NotificationsModule(hub: .init(), center: fake.center)

    let id = try await m.invokeAsync("scheduleLocal", [[
      "id": "rem-1",
      "title": "  Stand up  ",
      "body": "Stretch",
      "delaySeconds": 0.25,
      "badge": 2,
      "data": ["tab": "home"],
    ]]) as? String
    XCTAssertEqual(id, "rem-1")

    let added = fake.lock.withLock { fake.added }
    XCTAssertEqual(added.count, 1)
    XCTAssertEqual(added[0].identifier, "rem-1")
    XCTAssertEqual(added[0].content.title, "Stand up")
    XCTAssertEqual(added[0].content.body, "Stretch")
    XCTAssertEqual(added[0].content.badge, NSNumber(value: 2))
    let trigger = try XCTUnwrap(added[0].trigger as? UNTimeIntervalNotificationTrigger)
    XCTAssertEqual(trigger.timeInterval, 1.0, accuracy: 0.001, "sub-second delays clamp to 1.0s for UNTimeIntervalNotificationTrigger")

    // Immediate notification generates an id and has nil trigger.
    let genId = try await m.invokeAsync("scheduleLocal", [["title": "Now"]]) as? String
    XCTAssertNotNil(genId)
    XCTAssertFalse(genId?.isEmpty ?? true)
    XCTAssertNil(fake.lock.withLock { fake.added[1].trigger })

    _ = try await m.invokeAsync("cancel", ["rem-1"])
    _ = try await m.invokeAsync("cancelAll", [])
    XCTAssertEqual(fake.lock.withLock { fake.removedIds }, [["rem-1"]])
    XCTAssertEqual(fake.lock.withLock { fake.removedAllCount }, 1)
  }

  func testCenterFailureMapsToEFailed() async {
    let fake = FakeCenter()
    fake.failAdd = NSError(domain: "test", code: 1, userInfo: [NSLocalizedDescriptionKey: "boom"])
    let m = NotificationsModule(hub: .init(), center: fake.center)
    let code = await errorCode { try await m.invokeAsync("scheduleLocal", [["title": "Hi"]]) }
    XCTAssertEqual(code, "E_FAILED")
  }

  func testBadgeCountGetSetAndValidation() async throws {
    let fake = FakeCenter()
    let m = NotificationsModule(hub: .init(), center: fake.center)
    let b0 = try await m.invokeAsync("getBadgeCount", []) as? Double
    XCTAssertEqual(b0, 0)
    _ = try await m.invokeAsync("setBadgeCount", [7])
    let b7 = try await m.invokeAsync("getBadgeCount", []) as? Double
    XCTAssertEqual(b7, 7)
    _ = try await m.invokeAsync("setBadgeCount", [0])
    let bCleared = try await m.invokeAsync("getBadgeCount", []) as? Double
    XCTAssertEqual(bCleared, 0)

    let c = await errorCode { try await m.invokeAsync("setBadgeCount", [-1]) }
    XCTAssertEqual(c, "E_ARGUMENT")
  }

  func testTokensEventsAndInitialResponse() async throws {
    let hub = NotificationsModule.Hub()
    let m = NotificationsModule(hub: hub, center: FakeCenter().center)

    let initialTok = try await m.invokeAsync("getPushToken", [])
    XCTAssertTrue(initialTok is NSNull)
    #if os(macOS)
    let devTok = try await m.invokeAsync("getDevicePushToken", [])
    XCTAssertTrue(devTok is NSNull)
    #endif

    final class Collector: @unchecked Sendable {
      let lock = NSLock()
      var tokens: [String] = []
      var received: [String] = []
      var responses: [String] = []
    }
    let col = Collector()
    let tokSub = try m.subscribe("onTokenChange") { val in
      if let s = val as? String { col.lock.withLock { col.tokens.append(s) } }
    }
    // First token does not fire onTokenChange; rotation to a distinct token does.
    NotificationsModule.setPushToken("tok-1", in: hub)
    let tok1 = try await m.invokeAsync("getPushToken", []) as? String
    XCTAssertEqual(tok1, "tok-1")
    XCTAssertEqual(col.lock.withLock { col.tokens }, [])
    NotificationsModule.setPushToken("tok-1", in: hub)
    XCTAssertEqual(col.lock.withLock { col.tokens }, [])
    NotificationsModule.setPushToken("tok-2", in: hub)
    XCTAssertEqual(col.lock.withLock { col.tokens }, ["tok-2"])
    tokSub.cancel()
    NotificationsModule.setPushToken("tok-3", in: hub)
    XCTAssertEqual(col.lock.withLock { col.tokens }, ["tok-2"])

    // Tap received before any onResponse subscriber is buffered for getInitialResponse (consume-once).
    NotificationsModule.dispatchResponse(NotificationPayload(id: "cold-1", title: "Cold", body: "Tap", data: ["k": "v"]), in: hub)
    let initialRaw = try await m.invokeAsync("getInitialResponse", [])
    let initial = try XCTUnwrap(initialRaw as? [String: Any])
    XCTAssertEqual(initial["id"] as? String, "cold-1")
    XCTAssertEqual(initial["title"] as? String, "Cold")
    let afterConsume = try await m.invokeAsync("getInitialResponse", [])
    XCTAssertTrue(afterConsume is NSNull)

    // Active onReceive and onResponse listeners.
    let rSub = try m.subscribe("onReceive") { val in
      if let d = val as? [String: Any], let id = d["id"] as? String {
        col.lock.withLock { col.received.append(id) }
      }
    }
    let respSub = try m.subscribe("onResponse") { val in
      if let d = val as? [String: Any], let id = d["id"] as? String {
        col.lock.withLock { col.responses.append(id) }
      }
    }
    NotificationsModule.dispatchReceive(NotificationPayload(id: "fg-1", title: "FG"), in: hub)
    NotificationsModule.dispatchResponse(NotificationPayload(id: "tap-2", title: "Tap"), in: hub)
    rSub.cancel()
    respSub.cancel()
    NotificationsModule.dispatchReceive(NotificationPayload(id: "fg-2", title: "After"), in: hub)

    XCTAssertEqual(col.lock.withLock { col.received }, ["fg-1"])
    XCTAssertEqual(col.lock.withLock { col.responses }, ["tap-2"])
    // Because an active listener consumed tap-2, getInitialResponse remains null.
    let finalInitial = try await m.invokeAsync("getInitialResponse", [])
    XCTAssertTrue(finalInitial is NSNull)
  }

  #if os(macOS)
  func testUnbundledScheduleLocalFailsClosedWithEUnavailable() async {
    guard !NotificationsModule.hasAppBundle else { return }
    let live = NotificationsModule()
    let code = await errorCode { try await live.invokeAsync("scheduleLocal", [["title": "Hello"]]) }
    XCTAssertEqual(code, "E_UNAVAILABLE")
  }
  #endif

  func testBadArgumentsFailClosed() async {
    let m = NotificationsModule(hub: .init(), center: FakeCenter().center)
    let c1 = await errorCode { try await m.invokeAsync("scheduleLocal", [["title": "   "]]) }
    XCTAssertEqual(c1, "E_ARGUMENT")
    let c2 = await errorCode { try await m.invokeAsync("scheduleLocal", [["title": "ok", "delaySeconds": -1.0]]) }
    XCTAssertEqual(c2, "E_ARGUMENT")
    let c3 = await errorCode { try await m.invokeAsync("scheduleLocal", [["title": "ok", "delaySeconds": Double.infinity]]) }
    XCTAssertEqual(c3, "E_ARGUMENT")
    let c4 = await errorCode { try await m.invokeAsync("scheduleLocal", [["title": "ok", "badge": -3]]) }
    XCTAssertEqual(c4, "E_ARGUMENT")
    let c5 = await errorCode { try await m.invokeAsync("setBadgeCount", [-5]) }
    XCTAssertEqual(c5, "E_ARGUMENT")
    let c6 = await errorCode { try await m.invokeAsync("cancel", [123]) }
    XCTAssertEqual(c6, "E_ARGUMENT")
  }
}
