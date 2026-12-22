#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class DocumentTeardownTests: XCTestCase {
  func testReloadUnsubscribesAndDropsLateRecorderResult() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var subscriptions: [Bool] = []
    var stops: [@MainActor (Result<Any?, Error>) -> Void] = []
    var messages: [String] = []
    let fresh = expectation(description: "replacement recorder completed")
    root.registerModule("Recorder") { method, args in
      guard method == "onLevel" else { return nil }
      subscriptions.append(try XCTUnwrap(args.first as? Bool))
      return true
    }
    root.registerAsyncModule("Recorder") { method, _, complete in
      XCTAssertEqual(method, "stop")
      stops.append(complete)
    }
    root.onJsLog = { _, message in
      messages.append(message)
      if message == "fresh" { fresh.fulfill() }
    }
    let js = """
      __bn.invokeModule('Recorder', 'onLevel', [true]);
      globalThis.__bakeUnmount = function () {
        __bn.invokeModule('Recorder', 'onLevel', [false]);
        __bn.invokeModule('Recorder', 'stop', []).catch(function () {});
        console.log('stopped');
      };
      """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.resetDocument()
    XCTAssertEqual(subscriptions, [true, false])
    XCTAssertEqual(messages, ["stopped"])
    let next = "__bn.invokeModule('Recorder', 'stop', []).then(function (v) { console.log(v); });"
    root.loadBundle(baked: nil, bundle: Data(next.utf8), initialSize: root.bounds.size, deferHermes: false)
    guard stops.count == 2 else { return XCTFail("expected two recorder calls") }
    stops[0](.success("stale"))
    stops[1](.success("fresh"))
    wait(for: [fresh], timeout: 3)
    XCTAssertEqual(messages, ["stopped", "fresh"])
  }

  func testDeinitWithOpenModalAndCleanupUsingAViewRef() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { window.isHidden = true }

    weak var released: BakeNativeRootView?
    var cleanups = 0
    var moduleCalls = 0
    let host = autoreleasepool {
      let root = BakeNativeRootView(frame: window.bounds)
      released = root
      owner.view.addSubview(root)
      root.host.registerModule("TeardownProbe") { _, _ in
        moduleCalls += 1
        return true
      }
      let js = """
        const modal = __bn.create(9);
        __bn.attr(modal, 'data-bake-level', '0');
        __bn.attr(modal, 'aria-modal', 'true');
        __bn.attr(modal, 'open', 'true');
        const ref = __bn.create(0);
        __bn.insert(modal, ref, null);
        __bn.insert(__bn.root(), modal, null);
        __bn.showModal(modal);
        __bn.commit();
        function effect(view) {
          return function () {
            __bn.invokeViewCommand(view, 'View', 'focus', []);
            if (__bn.invokeModule('TeardownProbe', 'stop', []) !== true) throw Error('missing result');
            setInterval(function () {}, 1000);
            requestAnimationFrame(function () {});
            __bn.commit();
            console.log('cleanup');
          };
        }
        globalThis.__bakeUnmount = effect(ref);
        """
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
      root.syncOverlayBackdrop()
      XCTAssertNotNil(root.presentedModalVC)
      root.host.onLog = { _, text in
        if text == "cleanup" { cleanups += 1 }
      }
      // Do not call destroy(). The last strong reference must go away with the modal open.
      root.removeFromSuperview()
      return root.host
    }
    XCTAssertNil(released)
    XCTAssertEqual(cleanups, 1)
    XCTAssertEqual(moduleCalls, 1)
    XCTAssertTrue(host.timers.isEmpty)
    XCTAssertTrue(host.pendingRafs.isEmpty)
  }
}
#endif
