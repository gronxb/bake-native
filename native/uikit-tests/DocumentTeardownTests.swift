#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class DocumentTeardownTests: XCTestCase {
  private final class Source: BakeNativeModule {
    static let name = "Source"
    let cancelled: XCTestExpectation

    init(_ cancelled: XCTestExpectation) { self.cancelled = cancelled }

    var bakeNativeMembers: [BakeNativeMember] {
      [BakeNativeGenerated.event("onTick", returns: "number") { [cancelled] _ in
        BakeNativeSubscription { cancelled.fulfill() }
      }]
    }
  }

  func testReloadUnsubscribesAndDropsLateRecorderResult() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var subscriptions: [Bool] = []
    var stops: [@MainActor (Result<Any?, Error>) -> Void] = []
    var messages: [String] = []
    let cancelled = expectation(description: "cleanup-created source cancelled")
    root.registerModule(Source(cancelled))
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
        __bn.invokeModule('Source', 'onTick', [true]);
        __bn.invokeModule('HttpStream', 'open', ['https://127.0.0.1:1/']);
        const opened = __bn.invokeModule('WebSocket', 'open', [42, 'wss://127.0.0.1:1/', []]);
        if (opened === true) console.log('stopped');
      };
      """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.host.startFetch(reqId: 99, urlString: "https://127.0.0.1:1/", method: "GET", body: "")
    XCTAssertNotNil(root.host.fetchTasks[99])
    root.resetDocument()
    XCTAssertTrue(root.host.fetchTasks.isEmpty)
    XCTAssertTrue(root.host.httpStreams.isEmpty)
    XCTAssertEqual(subscriptions, [true, false])
    XCTAssertTrue(root.moduleSubscriptions.isEmpty)
    guard case .sync(let present) = root.host.webSockets.invoke("cancel", [42]) else {
      return XCTFail("socket probe failed")
    }
    XCTAssertEqual(present as? Bool, false)
    XCTAssertEqual(messages, ["stopped"])
    let next = "__bn.invokeModule('Recorder', 'stop', []).then(function (v) { console.log(v); });"
    root.loadBundle(baked: nil, bundle: Data(next.utf8), initialSize: root.bounds.size, deferHermes: false)
    guard stops.count == 2 else { return XCTFail("expected two recorder calls") }
    stops[0](.success("stale"))
    stops[1](.success("fresh"))
    wait(for: [cancelled, fresh], timeout: 3)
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
