#if canImport(UIKit)
import BakeNativeKit
import UIKit
import XCTest

/// `__bnAllowedMethods`: the members that a root names, so that `hasNative("Linking.openURL")` is the truth.
final class ModuleMemberListTests: XCTestCase {
  private final class Shop: BakeNativeModule {
    static let name = "Shop"
    var bakeNativeMembers: [BakeNativeMember] {
      [
        BakeNativeGenerated.constant("currency", returns: "string") { "USD" },
        BakeNativeGenerated.function("open", [], returns: "string") { _ in "open" },
      ]
    }
  }

  /// The app's own copy of a built-in module.
  private final class OwnLinking: BakeNativeModule {
    static let name = "Linking"
    var bakeNativeMembers: [BakeNativeMember] {
      [BakeNativeGenerated.function("openShop", [], returns: "string") { _ in "shop" }]
    }
  }

  /// What `js` logs in a new root that `setUp` prepared.
  @MainActor
  private func log(_ js: String, setUp: (BakeNativeRootView) -> Void = { _ in }) -> String {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    defer { root.destroy() }
    setUp(root)
    return load(js, in: root)
  }

  @MainActor
  private func load(_ js: String, in root: BakeNativeRootView) -> String {
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    return logs.joined(separator: "|")
  }

  private func members(_ module: String) -> String {
    "var all = globalThis.__bnAllowedMethods || {}; console.log(all.\(module) ? all.\(module).slice().sort().join() : 'no list');"
  }

  @MainActor
  func testARootWithoutModulesOfTheAppNamesTheBuiltinOnes() {
    XCTAssertEqual(log(members("Haptics")), "impact,notification,selection")
    // Core asks these itself. They are no modules for an app.
    XCTAssertEqual(log(members("BakeViews")), "no list")
  }

  @MainActor
  func testAModuleOfTheAppNamesItsMembers() {
    XCTAssertEqual(log(members("Shop")) { $0.registerModule(Shop()) }, "currency,open")
  }

  @MainActor
  func testACopyOfABuiltinModuleReplacesItsListWhole() {
    XCTAssertEqual(log(members("Linking")) { $0.registerModule(OwnLinking()) }, "openShop")
  }

  @MainActor
  func testAModuleThatIsOnlyAHandlerHasNoList() {
    XCTAssertEqual(log(members("Shop")) { $0.registerModule("Shop") { _, _ in nil } }, "no list")
    XCTAssertEqual(log(members("Linking")) { $0.registerModule("Linking") { _, _ in nil } }, "no list")
    XCTAssertEqual(log(members("Shop")) { root in
      root.registerModule(Shop())
      root.registerModule("Shop") { _, _ in nil }
    }, "no list")
  }

  @MainActor
  func testConstantsAloneKeepTheListOfTheBuiltinModule() {
    let builtin = log(members("Linking")) { _ in }
    XCTAssertTrue(builtin.contains("openURL"), builtin)
    XCTAssertEqual(
      log(members("Linking")) { $0.registerModuleConstants("Linking", constants: ["shop": 1]) }, builtin)
  }

  @MainActor
  func testEachRootNamesItsOwnModules() {
    let first = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    let second = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { first.destroy(); second.destroy() }
    first.registerModule(Shop())
    second.registerModule(OwnLinking())
    let js = members("Shop") + members("Linking")
    XCTAssertEqual(load(js, in: first), "currency,open|canOpenURL,getInitialURL,openSettings,openURL")
    XCTAssertEqual(load(js, in: second), "no list|openShop")
  }

  /// A root reads its modules when the bundle starts. One that comes later is not there until the next load.
  @MainActor
  func testAModuleRegisteredAfterTheStartIsNotThereBeforeTheNextLoad() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    defer { root.destroy() }
    let js = members("Shop") + "console.log(globalThis.__bnAllowedModules.includes('Shop'));"
    XCTAssertEqual(load(js, in: root), "no list|false")
    root.registerModule(Shop())
    XCTAssertEqual(load(js, in: root), "currency,open|true")
  }
}
#endif
