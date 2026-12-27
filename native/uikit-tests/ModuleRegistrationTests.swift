#if canImport(UIKit)
import BakeNativeKit
import UIKit
import XCTest

final class ModuleRegistrationTests: XCTestCase {
  private final class Catalog: BakeNativeModule {
    static let name = "Catalog"
    let client: () -> String

    init(client: @escaping () -> String) { self.client = client }

    var bakeNativeMembers: [BakeNativeMember] {
      [
        BakeNativeGenerated.constant("currency", returns: "string") { "USD" },
        BakeNativeGenerated.function("current", [], returns: "string") { _ in self.client() },
        BakeNativeGenerated.asyncFunction("lookup", [.init("id", "string")], returns: "string") { args in
          let id: String = try BakeNativeGenerated.argument(args, 0)
          return { self.client() + "/" + id }
        },
      ]
    }
  }

  @MainActor
  func testRegisteredInstanceHandlesSyncAndAsyncCallsAndRejectsBadArguments() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    root.registerModule(Catalog { "host" })
    let success = expectation(description: "same client handles both methods")
    let rejected = expectation(description: "invalid argument rejects the promise")
    root.onJsLog = { _, message in
      if message == "USD:host:host/monthly" { success.fulfill() }
      if message == "E_ARGUMENT" { rejected.fulfill() }
    }
    let js = """
      var prefix = globalThis.__bnModuleConstants.Catalog.currency + ":" + __bn.invokeModule("Catalog", "current", []);
      __bn.invokeModule("Catalog", "lookup", ["monthly"]).then(function(value) { console.log(prefix + ":" + value); });
      __bn.invokeModule("Catalog", "lookup", [42]).catch(function(error) { console.log(error.code); });
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    wait(for: [success, rejected], timeout: 3)
  }

  /// A package registers its modules before the host's `configure`, so the host's own one must win.
  @MainActor
  func testASecondRegistrationReplacesTheFirst() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    root.registerModule(Catalog { "package" })
    root.registerModule(Catalog { "host" })
    let answered = expectation(description: "both kinds of calls reach the second module")
    root.onJsLog = { _, message in
      XCTAssertEqual(message, "USD:host:host/monthly")
      answered.fulfill()
    }
    let js = """
      var prefix = globalThis.__bnModuleConstants.Catalog.currency + ":" + __bn.invokeModule("Catalog", "current", []);
      __bn.invokeModule("Catalog", "lookup", ["monthly"]).then(function(value) { console.log(prefix + ":" + value); });
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    wait(for: [answered], timeout: 3)
  }
}
#endif
