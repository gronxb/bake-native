#if canImport(UIKit)
import BakeNativeKit
import UIKit
import XCTest

final class ModuleDefinitionTests: XCTestCase {
  private final class Greeting: NativeModule {
    let prefix: String
    var visits = 0

    init(_ prefix: String) { self.prefix = prefix }

    func definition() -> ModuleDefinition {
      Name("Greeting")
      Function("visit") { self.visits += 1 }
      Function("hello") { self.prefix + String(self.visits) }
      Function("add") { (a: Int, b: Int) in a + b }
      AsyncFunction("lookup") { [prefix] (id: String, suffix: String?) in
        await Task.yield()
        return prefix + id + (suffix ?? "")
      }
      AsyncFunction("fail") { () async throws -> Void in
        throw BakeNativeModuleError(code: "E_OFFLINE", "offline")
      }
    }
  }

  @MainActor
  func testImmediateCompletionWaitsForThePromiseAndOnlySettlesOnce() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    root.registerModule("Account") { _, _ in
      throw BakeNativeModuleError(code: "E_LOCKED", "locked")
    }
    root.registerAsyncModule("Immediate") { _, _, complete in
      complete(.failure(BakeNativeModuleError(code: "E_LOCKED", "locked")))
      complete(.success("late"))
    }
    let caught = expectation(description: "immediate rejection reaches JS after a sync throw")
    root.onJsLog = { _, message in
      XCTAssertEqual(message, "E_LOCKED:E_LOCKED:locked")
      caught.fulfill()
    }
    let js = """
      var syncCode;
      try { __bn.invokeModule("Account", "read", []) } catch (e) { syncCode = e.code }
      __bn.invokeModule("Immediate", "read", []).catch(e => console.log([syncCode, e.code, e.message].join(':')));
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    wait(for: [caught], timeout: 3)
  }

  @MainActor
  func testInstanceClosuresAndTypedPromisesShareOneRoot() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    root.registerModule(Greeting("Hi "))
    root.registerModule("Legacy") { _, _ in "legacy" }
    let success = expectation(description: "same instance, typed arguments and async result")
    let arity = expectation(description: "sync methods reject missing and extra arguments")
    let invalid = expectation(description: "invalid argument rejects the promise")
    let failed = expectation(description: "user error rejects the promise")
    root.onJsLog = { _, message in
      switch message {
      case "legacy:Hi 1:5:Hi Sam": success.fulfill()
      case "2 arity errors": arity.fulfill()
      case "E_ARGUMENT": invalid.fulfill()
      case "E_OFFLINE": failed.fulfill()
      default: XCTFail(message)
      }
    }
    let js = """
      __bn.invokeModule("Greeting", "visit", []);
      var prefix = [
        __bn.invokeModule("Legacy", "read", []),
        __bn.invokeModule("Greeting", "hello", []),
        __bn.invokeModule("Greeting", "add", [2, 3])
      ].join(":");
      var errors = 0;
      try { __bn.invokeModule("Greeting", "add", [1]); } catch (e) { if (e.message.includes("E_ARGUMENT")) errors++; }
      try { __bn.invokeModule("Greeting", "add", [1, 2, 3]); } catch (e) { if (e.message.includes("E_ARGUMENT")) errors++; }
      console.log(errors + " arity errors");
      __bn.invokeModule("Greeting", "lookup", ["Sam"]).then(function(value) { console.log(prefix + ":" + value); });
      __bn.invokeModule("Greeting", "lookup", [42]).catch(function(error) { console.log(error.code); });
      __bn.invokeModule("Greeting", "fail", []).catch(function(error) { console.log(error.code); });
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    wait(for: [success, arity, invalid, failed], timeout: 3)
  }
}
#endif
