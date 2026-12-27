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

  private final class Linking: BakeNativeModule {
    static let name = "Linking"
    let bakeNativeMembers: [BakeNativeMember]
    init(function: String) {
      bakeNativeMembers = [BakeNativeGenerated.function(function, [], returns: "string") { _ in "" }]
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
  func testConstantsAloneNameTheirKeysAndKeepTheListOfABuiltinModule() {
    XCTAssertEqual(
      log(members("Shop")) { $0.registerModuleConstants("Shop", constants: ["currency": "USD", "limit": 3]) },
      "currency,limit")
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

  /// A page that answers the event `name` with the list of that module.
  private func asked(_ modules: [String]) -> String {
    "globalThis.__bnHostEvent = function (name) { "
      + modules.map { "if (name === '\($0)') { \(members($0)) }" }.joined(separator: " ") + " };"
  }

  @MainActor
  func testAModuleRegisteredAfterTheStartChangesTheListOfItsRootAtOnce() {
    let first = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    let second = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { first.destroy(); second.destroy() }
    var logs: [String] = []
    for root in [first, second] {
      XCTAssertEqual(load(asked(["Linking", "Share"]), in: root), "")
      root.onJsLog = { _, message in logs.append(message) }
    }
    first.registerModule(OwnLinking())
    first.sendEvent("Linking")
    first.registerModule(Linking(function: "openCart"))
    first.sendEvent("Linking")
    first.registerModule("Linking") { _, _ in nil }
    first.sendEvent("Linking")
    first.registerAsyncModule("Share") { _, _, settle in settle(.success(nil)) }
    first.sendEvent("Share")
    XCTAssertEqual(logs, ["openShop", "openCart", "no list", "no list"])
    logs = []
    second.sendEvent("Linking")
    XCTAssertEqual(logs, ["canOpenURL,getInitialURL,openSettings,openURL"])
  }

  private final class Typed: BakeNativeModule {
    static let name = "Shop"
    let bakeNativeMembers: [BakeNativeMember]
    init(_ members: BakeNativeMember...) { bakeNativeMembers = members }
  }

  /// Core's own registry, as `@bake-native/core` has it. `tell(member)` logs what an app gets for a member of Shop.
  private static let registry: String = {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().appendingPathComponent("packages/core/src/native.js")
    let lines = (try? String(contentsOf: file, encoding: .utf8))?.components(separatedBy: "\n") ?? []
    let source = lines.filter { !$0.hasPrefix("import ") && !$0.hasPrefix("export {") }
      .map { $0.hasPrefix("export ") ? String($0.dropFirst(7)) : $0 }.joined(separator: "\n")
    return """
      (function () {
      var recordRead = function () { return false; };
      \(source)
      globalThis.tell = function (member) {
        var shop = NativeModuleRegistry.get("Shop"), got;
        try { got = shop[member]; got = typeof got === "function" ? "calls " + got() : "is " + got; } catch (e) { got = e.code; }
        console.log(member + " " + hasNative("Shop." + member) + " " + got);
      };
      globalThis.__bnHostEvent = globalThis.tell;
      })();
      """
  }()

  /// Asks for `currency` and `open` at the start, then again after each later registration.
  @MainActor
  private func answers(_ first: Typed, then changes: ((BakeNativeRootView) -> Void)...) -> [[String]] {
    let root = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { root.destroy() }
    root.registerModule(first)
    var logs: [String] = []
    var all = [load(Self.registry + "tell('currency'); tell('open');", in: root).components(separatedBy: "|")]
    root.onJsLog = { _, message in logs.append(message) }
    for change in changes {
      logs = []
      change(root)
      for member in ["currency", "open"] { root.sendEvent(member) }
      all.append(logs)
    }
    return all
  }

  private func constant(_ name: String, _ value: String) -> BakeNativeMember {
    BakeNativeGenerated.constant(name, returns: "string") { value }
  }

  private func function(_ name: String) -> BakeNativeMember {
    BakeNativeGenerated.function(name, [], returns: "string") { _ in name }
  }

  @MainActor
  func testAModuleRegisteredAgainReplacesConstantsAndMethodsForTheRegistry() {
    let got = answers(
      Typed(constant("currency", "USD")),
      then: { $0.registerModule(Typed(self.function("open"))) },
      { $0.registerModule(Typed(self.function("currency"), self.constant("open", "always"))) },
      { $0.registerModule(Typed(self.constant("currency", "EUR"))) })
    XCTAssertEqual(got, [
      ["currency true is USD", "open false E_UNKNOWN_FUNCTION"],
      ["currency false E_UNKNOWN_FUNCTION", "open true calls open"],
      ["currency true calls currency", "open true is always"],
      ["currency true is EUR", "open false E_UNKNOWN_FUNCTION"],
    ])
  }

  @MainActor
  func testConstantsRegisteredAgainReplaceTheOldOnesForTheRegistry() {
    let root = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { root.destroy() }
    root.registerModuleConstants("Shop", constants: ["currency": "USD"])
    let js = Self.registry + "tell('currency'); tell('open');"
    XCTAssertEqual(load(js, in: root), "currency true is USD|open false E_UNKNOWN_FUNCTION")
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.registerModuleConstants("Shop", constants: ["open": "always"])
    for member in ["currency", "open"] { root.sendEvent(member) }
    XCTAssertEqual(logs, ["currency false E_UNKNOWN_FUNCTION", "open true is always"])
  }

  /// An object of the app that runs code each time it is read. The bound ends a loop that this could start.
  private final class Reading: CustomStringConvertible {
    var reads = 0
    let onRead: () -> Void
    init(_ onRead: @escaping () -> Void) { self.onRead = onRead }
    var description: String {
      reads += 1
      if reads < 50 { onRead() }
      return "s"
    }
  }

  @MainActor
  func testAConstantThatRegistersAModuleIsReadOnlyWhenItIsRegistered() {
    let root = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { root.destroy() }
    let value = Reading { [unowned root] in root.registerModuleConstants("Shop", constants: ["open": "always"]) }
    root.registerModuleConstants("Sizes", constants: ["deep": [["sizes": [value]]]])
    let read = value.reads
    XCTAssertGreaterThan(read, 0)
    // Counts how often the page gets constants after its start.
    let count = """
      (function () {
      var now = globalThis.__bnModuleConstants, writes = 0;
      Object.defineProperty(globalThis, "__bnModuleConstants", { get: function () { return now; }, set: function (value) { now = value; writes++; } });
      globalThis.__bnHostEvent = function (name) { if (name === "writes") console.log("writes " + writes); else globalThis.tell(name); };
      })();
      """
    XCTAssertEqual(load(Self.registry + count + "tell('open'); console.log(globalThis.__bnModuleConstants.Sizes.deep[0].sizes[0]);", in: root), "open true is always|s")
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.registerModule("Linking") { _, _ in nil }
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    for name in ["open", "writes"] { root.sendEvent(name) }
    XCTAssertEqual(logs, ["open true is always", "writes 1"])
    XCTAssertEqual(value.reads, read, "reads after the registration")
  }

  @MainActor
  func testAConstantChangedAfterItsRegistrationKeepsItsValue() {
    let root = BakeNativeRootView(frame: CGRect(x: 10, y: 40, width: 100, height: 100))
    defer { root.destroy() }
    let open = NSMutableArray(array: ["Monday"])
    root.registerModuleConstants("Shop", constants: ["open": open])
    open.add("Tuesday")
    XCTAssertEqual(load(Self.registry + "tell('open');", in: root), "open true is Monday")
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.registerModule("Linking") { _, _ in nil }
    root.sendEvent("open")
    XCTAssertEqual(logs, ["open true is Monday"])
  }

  /// JavaScript sees the values of the copy as it saw those of the app.
  @MainActor
  func testACopiedConstantKeepsItsKindAndValue() {
    let js = """
      var it = globalThis.__bnModuleConstants.Shop;
      console.log([it.yes === true, it.one === 1, it.big === 9007199254740993, it.half === 0.5, it.none === null,
        it.text === "", it.list.length === 2 && it.list[1] === null, it.map.no === false, it.bytes.byteLength === 2].join());
      """
    let constants: [String: Any] = [
      "yes": true, "one": 1, "big": 9_007_199_254_740_993, "half": 0.5, "none": NSNull(), "text": "",
      "list": [1, NSNull()], "map": ["no": false], "bytes": Data([1, 2]),
    ]
    XCTAssertEqual(
      log(js) { $0.registerModuleConstants("Shop", constants: constants) },
      Array(repeating: "true", count: 9).joined(separator: ","))
  }

  /// A root runs one page. A name that is new after its start stays unknown there: JavaScript asks
  /// `__bnAllowedModules` first, and that is read once.
  @MainActor
  func testANewNameAfterTheStartStaysUnknown() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    defer { root.destroy() }
    let known = "console.log(globalThis.__bnAllowedModules.includes('Shop'));"
    XCTAssertEqual(load("globalThis.__bnHostEvent = function () { \(known) }; \(known)", in: root), "false")
    var logs: [String] = []
    root.onJsLog = { _, message in logs.append(message) }
    root.registerModule(Shop())
    root.sendEvent("ask")
    XCTAssertEqual(logs, ["false"])
  }

  @MainActor
  func testAModuleRegisteredByACallOfTheStartingPageIsInItsListWhenTheCallReturns() {
    let js = "__bn.invokeModule('Late', 'register', []);" + members("Linking")
    XCTAssertEqual(
      log(js) { root in
        root.registerModule("Late") { [weak root] _, _ in
          root?.registerModule(OwnLinking())
          return nil
        }
      }, "openShop")
  }
}
#endif
