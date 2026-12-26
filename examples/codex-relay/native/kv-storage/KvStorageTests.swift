// Tests for KvStorage.swift: the members as JS calls them (invoke), over real UserDefaults suites
// under a prefix of the test's own (removed after each test).
import Foundation
import XCTest
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
@testable import BakeNativeAppModules

final class KvStorageTests: XCTestCase {
  private var prefix = ""
  private var m: KvStorageModule!

  override func setUp() {
    prefix = "bakenative.tests.kv.\(UUID().uuidString)."
    m = KvStorageModule(suitePrefix: prefix)
  }

  override func tearDown() {
    for id in ["default", "cache", "other", "a.b_c-1"] { UserDefaults.standard.removePersistentDomain(forName: prefix + id) }
  }

  private func code(_ call: () throws -> Any?) -> String? {
    do {
      _ = try call()
      return nil
    } catch {
      return (error as? BakeNativeModuleError)?.code ?? "\(error)"
    }
  }

  #if os(macOS)
  /// Only the name is compared: no store of a real app is opened.
  func testAMacAppGetsStoresOfItsOwn() throws {
    let id = try XCTUnwrap(AppDirectories.appID)
    XCTAssertEqual(KvStorageModule().suitePrefix, "\(id).bakenative.kv.")
  }
  #endif

  func testSetGetDeleteContains() throws {
    XCTAssertTrue(try m.invoke("getString", ["theme"]) is NSNull)
    XCTAssertEqual(try m.invoke("contains", ["theme"]) as? Bool, false)
    _ = try m.invoke("set", ["theme", "dark ✓"])
    XCTAssertEqual(try m.invoke("getString", ["theme"]) as? String, "dark ✓")
    XCTAssertEqual(try m.invoke("contains", ["theme"]) as? Bool, true)
    _ = try m.invoke("set", ["theme", ""])
    XCTAssertEqual(try m.invoke("getString", ["theme"]) as? String, "")
    _ = try m.invoke("delete", ["theme"])
    XCTAssertTrue(try m.invoke("getString", ["theme"]) is NSNull)
    _ = try m.invoke("delete", ["theme"])  // absent: not an error
  }

  func testKeysAndClearAllPerStore() throws {
    _ = try m.invoke("set", ["b", "2"])
    _ = try m.invoke("set", ["a", "1"])
    _ = try m.invoke("set", ["a", "c1", ["id": "cache"]])
    XCTAssertEqual(try m.invoke("getAllKeys", []) as? [String], ["a", "b"])
    XCTAssertEqual(try m.invoke("getAllKeys", [["id": "cache"]]) as? [String], ["a"])
    XCTAssertEqual(try m.invoke("getString", ["a", ["id": "cache"]]) as? String, "c1")
    _ = try m.invoke("clearAll", [])
    XCTAssertEqual(try m.invoke("getAllKeys", []) as? [String], [])
    XCTAssertEqual(try m.invoke("getString", ["a", ["id": "cache"]]) as? String, "c1")
  }

  /// A new module (the app launched again) reads what the last one wrote.
  func testValuesOutliveTheModule() throws {
    _ = try m.invoke("set", ["token", "v1", ["id": "other"]])
    let again = KvStorageModule(suitePrefix: prefix)
    XCTAssertEqual(try again.invoke("getString", ["token", ["id": "other"]]) as? String, "v1")
  }

  /// Global-domain keys (AppleLanguages) and values of other types are not the store's strings.
  func testOnlyTheSuitesOwnStrings() throws {
    XCTAssertEqual(try m.invoke("contains", ["AppleLanguages"]) as? Bool, false)
    UserDefaults(suiteName: prefix + "default")!.set(42, forKey: "number")
    XCTAssertTrue(try m.invoke("getString", ["number"]) is NSNull)
    XCTAssertEqual(try m.invoke("contains", ["number"]) as? Bool, false)
    XCTAssertEqual(try m.invoke("getAllKeys", []) as? [String], [])
  }

  func testBadArgumentsFailClosed() {
    XCTAssertEqual(code { try self.m.invoke("getString", [""]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("set", ["", "v"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("delete", [""]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("contains", [""]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getString", []) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("set", ["k"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": "default"], "extra"]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getString", [1]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("set", ["k", 1]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("set", ["k", NSNull()]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": ""]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": "a/b"]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("set", ["k", "v", ["id": "a/b"]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("delete", ["k", ["id": "a/b"]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("contains", ["k", ["id": "a/b"]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("clearAll", [["id": "a/b"]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": String(repeating: "x", count: 65)]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": 3]]) }, "E_ARGUMENT")
    XCTAssertEqual(code { try self.m.invoke("getAllKeys", [["id": String(repeating: "x", count: 64)]]) }, nil)
    XCTAssertEqual(code { try self.m.invoke("set", ["k", "v", ["id": "a.b_c-1"]]) }, nil)
    XCTAssertEqual(code { try self.m.invoke("noSuchMember", []) }, "E_UNKNOWN_FUNCTION")
  }
}
