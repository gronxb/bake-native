#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A root that closes runs the cleanups of its page first, and what they give to a module arrives (#715).
/// The root is smaller than the window and not at its corner.
@MainActor
final class CloseSavesTests: XCTestCase {
  private final class Store: BakeNativeModule, @unchecked Sendable {
    static let name = "Store"
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    var saved: [String] = []
    var releases = 0
    var active = 0

    var bakeNativeMembers: [BakeNativeMember] {
      [
        BakeNativeGenerated.function("save", [.init("text", "string")], returns: "void") { args in
          self.saved.append(args[0] as! String)
          return nil
        },
        // A write that takes longer than the close. It ends early when somebody cancels its task.
        BakeNativeGenerated.asyncFunction("write", [.init("text", "string")], returns: "void") { args in
          let text = args[0] as! String
          return {
            try await Task.sleep(nanoseconds: 400_000_000)
            try Data(text.utf8).write(to: self.file)
            return nil
          }
        },
        BakeNativeGenerated.event("onChange", returns: "string") { _ in
          self.active += 1
          return BakeNativeSubscription { self.active -= 1 }
        },
      ]
    }

    func releaseResources() { releases += 1 }
    var written: String? { try? String(contentsOf: file, encoding: .utf8) }
  }

  /// `host-runtime.js` sets `__bakeEnd` in an app. Here the page has one cleanup.
  private static func page(_ cleanup: String) -> String {
    """
    var call = function (method, value) { return __bn.invokeModule("Store", method, [value]); };
    globalThis.__bakeEnd = function () { \(cleanup) };
    __bn.commit();
    """
  }

  private var window: UIWindow!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
  }

  private func openRoot(_ store: Store, _ cleanup: String) throws -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 140, width: 300, height: 260))
    root.registerModule(store)
    root.registerModule("Screen") { [weak root] _, _ in
      root?.destroy()
      return nil
    }
    window.rootViewController!.view.addSubview(root)
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    try Data(Self.page(cleanup).utf8).write(to: dir.appendingPathComponent("app.js"))
    try Data().write(to: dir.appendingPathComponent("app.css"))
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    return root
  }

  private func spin(_ seconds: TimeInterval) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  private static let saves = """
    call("save", "draft");
    Promise.resolve().then(function () { return null; }).then(function () { call("save", "after two"); });
    """

  func testACleanupSavesWhenTheAppClosesTheRoot() throws {
    let store = Store()
    let root = try openRoot(store, Self.saves)
    XCTAssertEqual(store.saved, [])
    root.destroy()
    XCTAssertEqual(store.saved, ["draft", "after two"], "before destroy() returns")
    root.destroy()
    XCTAssertEqual(store.saved, ["draft", "after two"], "once")
  }

  func testACleanupSavesWhenTheAppOnlyLetsGoOfTheRoot() throws {
    let store = Store()
    weak var gone: BakeNativeRootView?
    try autoreleasepool {
      let root = try openRoot(store, Self.saves)
      gone = root
      root.removeFromSuperview()
    }
    spin(0.2)
    XCTAssertNil(gone)
    XCTAssertEqual(store.saved, ["draft", "after two"])
  }

  func testACleanupSavesWhenAModuleOfThePageClosesTheRoot() throws {
    let store = Store()
    let root = try openRoot(store, Self.saves)
    try XCTUnwrap(root.runtime).use { runtime in
      let js = Array(#"__bn.invokeModule("Screen", "close", []); call("save", "still running");"#.utf8)
      _ = bake_jsi_eval_bundle(runtime, js, js.count, "close.js", nil, 0)
    }
    XCTAssertEqual(store.saved, ["still running", "draft", "after two"])
  }

  func testASlowWriteInFlightIsFinished() throws {
    let store = Store()
    let root = try openRoot(store, #"call("write", "whole draft");"#)
    root.destroy()
    XCTAssertNil(store.written, "the close does not wait for it")
    XCTAssertGreaterThan(store.releases, 0, "released while the write runs")
    let deadline = Date().addingTimeInterval(5)
    while store.written == nil, Date() < deadline { spin(0.05) }
    XCTAssertEqual(store.written, "whole draft")
    try? FileManager.default.removeItem(at: store.file)
  }

  func testASubscriptionThatACleanupStartsEndsWithTheRoot() throws {
    let store = Store()
    let root = try openRoot(store, #"call("onChange", true); call("save", "subscribed");"#)
    root.destroy()
    XCTAssertEqual(store.saved, ["subscribed"])
    XCTAssertEqual(store.active, 0)
  }
}
#endif
