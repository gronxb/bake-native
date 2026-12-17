// Tests for Lifecycle (.mac.swift / .ios.swift): state transitions, deduplication,
// multiple subscribers, unsubscribe, and argument validation via invoke / subscribe.
import Foundation
import XCTest
#if canImport(AppKit)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class LifecycleTests: XCTestCase {
  func testDefaultInitGetStateAndExcessArgumentFailsClosed() throws {
    let m = LifecycleModule()
    let state = try m.invoke("getState", []) as? String
    XCTAssertTrue(["active", "inactive", "background"].contains(state ?? ""))

    XCTAssertThrowsError(try m.invoke("getState", ["extra"])) { err in
      XCTAssertEqual((err as? BakeNativeModuleError)?.code, "E_ARGUMENT")
    }
  }

  func testTransitionsDeduplicationAndUnsubscribe() throws {
    let center = NotificationCenter()
    let m = LifecycleModule(center: center)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "active")

    final class Log: @unchecked Sendable {
      let lock = NSLock()
      var items: [String] = []
      func append(_ s: String) { lock.lock(); items.append(s); lock.unlock() }
    }
    let logA = Log()
    let logB = Log()
    let subA = try m.subscribe("onStateChange") { if let s = $0 as? String { logA.append(s) } }
    let subB = try m.subscribe("onStateChange") { if let s = $0 as? String { logB.append(s) } }

    #if os(macOS)
    center.post(name: NSApplication.didResignActiveNotification, object: nil)
    center.post(name: NSApplication.didResignActiveNotification, object: nil) // duplicate suppressed
    XCTAssertEqual(try m.invoke("getState", []) as? String, "inactive")

    center.post(name: NSApplication.didHideNotification, object: nil)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "background")

    subA.cancel()
    center.post(name: NSApplication.didUnhideNotification, object: nil)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "inactive")

    center.post(name: NSApplication.didBecomeActiveNotification, object: nil)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "active")

    subB.cancel()
    center.post(name: NSApplication.didHideNotification, object: nil)

    XCTAssertEqual(logA.items, ["inactive", "background"])
    XCTAssertEqual(logB.items, ["inactive", "background", "inactive", "active"])
    #elseif os(iOS)
    center.post(name: UIApplication.willResignActiveNotification, object: nil)
    center.post(name: UIApplication.willResignActiveNotification, object: nil) // duplicate suppressed
    XCTAssertEqual(try m.invoke("getState", []) as? String, "inactive")

    center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "background")

    subA.cancel()
    center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
    XCTAssertEqual(try m.invoke("getState", []) as? String, "active")

    subB.cancel()
    center.post(name: UIApplication.willResignActiveNotification, object: nil)

    XCTAssertEqual(logA.items, ["inactive", "background"])
    XCTAssertEqual(logB.items, ["inactive", "background", "active"])
    #endif
  }
}
