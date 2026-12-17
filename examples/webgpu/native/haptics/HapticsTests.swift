// Tests for Haptics.mac.swift / Haptics.ios.swift: the members as JS calls them (invoke),
// with an injected Performer so no real hardware haptic is required.
import Foundation
import XCTest
#if os(macOS)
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

final class HapticsTests: XCTestCase {
  private final class Box<T>: @unchecked Sendable {
    var items: [T] = []
  }

  private func code(_ call: () throws -> Any?) -> String? {
    do {
      _ = try call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  func testImpactNotificationAndSelectionDispatchExpectedFeedback() throws {
    #if os(macOS)
    let seen = Box<NSHapticFeedbackManager.FeedbackPattern>()
    let m = HapticsModule(performer: .init { seen.items.append($0) })
    _ = try m.invoke("impact", [])
    _ = try m.invoke("impact", ["light"])
    _ = try m.invoke("impact", ["medium"])
    _ = try m.invoke("impact", ["heavy"])
    _ = try m.invoke("impact", ["soft"])
    _ = try m.invoke("impact", ["rigid"])
    _ = try m.invoke("notification", [])
    _ = try m.invoke("notification", ["success"])
    _ = try m.invoke("notification", ["warning"])
    _ = try m.invoke("notification", ["error"])
    _ = try m.invoke("selection", [])

    XCTAssertEqual(seen.items, [
      .generic, .generic, .generic, .generic, .generic, .generic,
      .levelChange, .levelChange, .levelChange, .levelChange,
      .alignment,
    ])
    #elseif canImport(UIKit)
    let seen = Box<String>()
    let m = HapticsModule(performer: .init(
      impact: { seen.items.append("impact:\($0.rawValue)") },
      notification: { seen.items.append("notification:\($0.rawValue)") },
      selection: { seen.items.append("selection") }
    ))
    _ = try m.invoke("impact", [])
    _ = try m.invoke("impact", ["light"])
    _ = try m.invoke("impact", ["heavy"])
    _ = try m.invoke("impact", ["soft"])
    _ = try m.invoke("impact", ["rigid"])
    _ = try m.invoke("notification", [])
    _ = try m.invoke("notification", ["warning"])
    _ = try m.invoke("notification", ["error"])
    _ = try m.invoke("selection", [])

    XCTAssertEqual(seen.items, [
      "impact:medium",
      "impact:light",
      "impact:heavy",
      "impact:soft",
      "impact:rigid",
      "notification:success",
      "notification:warning",
      "notification:error",
      "selection",
    ])
    #endif
  }

  func testBadArgumentsFailClosed() {
    #if os(macOS)
    let m = HapticsModule(performer: .init { _ in })
    #elseif canImport(UIKit)
    let m = HapticsModule(performer: .init(impact: { _ in }, notification: { _ in }, selection: {}))
    #endif
    XCTAssertEqual(code { try m.invoke("impact", ["extreme"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try m.invoke("impact", [42]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try m.invoke("impact", ["light", "extra"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try m.invoke("notification", ["info"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try m.invoke("notification", [true]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try m.invoke("selection", ["unexpected"]) }, "E_ARGUMENT")
  }
}
