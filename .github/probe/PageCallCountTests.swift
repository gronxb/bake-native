#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// How often each step of a page with 20 views calls Rust, and how many views it reads. Only with `patch.sh`.
@MainActor
final class PageCallCountTests: XCTestCase {
  func testCallsOfEachStep() async throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    let size = CGSize(width: 280, height: 160)
    let root = BakeNativeRootView(frame: CGRect(origin: CGPoint(x: 24, y: 200), size: size))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let js = """
      __bn.stylesheet("body { margin: 0 }", "page");
      let last;
      for (let i = 0; i < 20; i++) {
        last = __bn.create(0);
        __bn.attr(last, "style", "flex-shrink: 0; width: 600px; height: 30px");
        __bn.insert(__bn.root(), last, null);
      }
      globalThis.__bnHostEvent = (name, value) => {
        if (name === "to") __bn.scrollTo(__bn.root(), 100, 50, 0);
        if (name === "size") { __bn.attr(last, "style", "flex-shrink: 0; width: 700px; height: " + value + "px"); __bn.commit(); }
      };
      __bn.commit();
      """
    func settle() async {
      window.layoutIfNeeded()
      for _ in 0..<3 { await drainMainQueue() }
      window.layoutIfNeeded()
      await drainMainQueue()
    }
    func count(_ step: String, _ work: () async -> Void) async {
      (BakeCallCount.calls, BakeCallCount.reads) = (0, 0)
      await work()
      print("COUNT \(step): \(BakeCallCount.calls) calls from Swift to Rust, \(BakeCallCount.reads) views read")
    }
    await count("first screen") {
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: size, deferHermes: false)
      await settle()
    }
    await count("update of the page") { root.updateContentHeightIfNeeded() }
    await count("touch") { _ = root.hitTest(CGPoint(x: 10, y: 100), with: nil) }
    await count("scrollTo") {
      root.sendEvent("to", payload: "")
      await settle()
    }
    XCTAssertEqual(root.pageScrollView.contentOffset.x, 100, accuracy: 0.5)
    await count("commit with another size") {
      root.sendEvent("size", payload: "90")
      await settle()
    }
    root.destroy()
    root.removeFromSuperview()
    window.isHidden = true
  }
}
#endif
