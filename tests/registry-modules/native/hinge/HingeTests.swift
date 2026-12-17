// Tests for Hinge.mac.swift and Hinge.ios.swift: the members as JS calls them (invoke/subscribe).
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class HingeTests: XCTestCase {
  func testAvailabilityAndInitialState() throws {
    let m = HingeModule()
    let available = try XCTUnwrap(try m.invoke("isAvailable") as? Bool)
    #if os(macOS)
    XCTAssertFalse(available)
    #else
    _ = available
    #endif
    XCTAssertTrue(try m.invoke("getState") is NSNull)
  }

  func testSubscribeAndIdempotentCancel() throws {
    let m = HingeModule()
    let sub = try m.subscribe("onChange") { _ in }
    sub.cancel()
    sub.cancel()
    XCTAssertTrue(try m.invoke("getState") is NSNull)
  }

  func testUnknownAndWrongKindCallsFailClosed() {
    let m = HingeModule()
    XCTAssertThrowsError(try m.invoke("doesNotExist")) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_UNKNOWN_FUNCTION")
    }
    XCTAssertThrowsError(try m.invoke("onChange")) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
    XCTAssertThrowsError(try m.subscribe("getState") { _ in }) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_NATIVE")
    }
    XCTAssertThrowsError(try m.subscribe("doesNotExist") { _ in }) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_UNKNOWN_FUNCTION")
    }
    XCTAssertThrowsError(try m.invoke("isAvailable", [true])) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT")
    }
    XCTAssertThrowsError(try m.invoke("getState", ["unexpected"])) { error in
      XCTAssertEqual((error as? BakeNativeModuleError)?.code, "E_ARGUMENT")
    }
  }
}
