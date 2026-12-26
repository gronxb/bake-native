#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// A view of the app reports an event, or forces a layout, while the core applies a commit. The core holds the document
/// then, so both wait until the patch has ended. The root is offset and smaller than its window.
@MainActor
final class HostEventInCommitTests: XCTestCase {
  private static let typeId: UInt32 = 4217
  private var window: UIWindow!
  private var root: BakeNativeRootView!

  /// Runs `work` in the setter of its payload, as the `Prop` of an app's view does.
  private final class Echo: UIView, BakeNativeCustomView {
    var onCustomEvent: (@MainActor (String, String?) -> Void)?
    var work: (() -> Void)?
    func applyCustomPayload(_ payload: String) { work?() }
  }

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let controller = UIViewController()
    window.rootViewController = controller
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 120, width: 300, height: 400))
    controller.view.addSubview(root)
    root.loadBundle(
      baked: nil,
      bundle: Data(
        """
        __bn.insert(__bn.root(), __bn.create(0), null); __bn.commit();
        globalThis.__bnHostEvent = function (name) {
          if (name !== "ask") return console.log(name);
          __bn.invokeModule("Slow", "read", []).then(function (value) { console.log("settled " + value); });
        };
        """.utf8
      ),
      initialSize: root.bounds.size,
      deferHermes: false
    )
    window.makeKeyAndVisible()
    controller.view.layoutIfNeeded()
    root.layoutIfNeeded()
    root.host.flushPendingListUpdates()
  }

  override func tearDown() async throws {
    BakeNativeCustomViewRegistry.shared.unregister(typeId: Self.typeId)
    root.destroy()
    window.isHidden = true
    root = nil
    window = nil
  }

  /// As the core does in a commit: the setter of the view runs inside the patch.
  private func setPayload(of handle: UnsafeMutableRawPointer, in table: BakeCHostVTable) {
    Array("{}".utf8).withUnsafeBufferPointer { bytes in
      var payload = BakeCustomPayload()
      payload.custom_type_id = Self.typeId
      payload.utf8_ptr = bytes.baseAddress
      payload.utf8_len = bytes.count
      table.set_custom?(table.ctx, handle, &payload)
    }
  }

  func testAPromiseIsSettledOnceAfterThePatchInOrderWithTheEvents() async throws {
    let root = try XCTUnwrap(root)
    var heard: [String] = []
    root.onJsLog = { _, message in heard.append(message) }
    root.registerAsyncModule("Slow") { _, _, done in done(.success("early")) }
    // The module's own answer only tells which promise it is. The view below settles it.
    let settle = try XCTUnwrap(root.host.onSettlePromise)
    let asked = expectation(description: "JavaScript waits for a promise")
    var promise: UInt32 = 0
    root.host.onSettlePromise = { id, _, _, _ in
      promise = id
      asked.fulfill()
    }
    root.sendEvent("ask")
    await fulfillment(of: [asked], timeout: 3)
    root.host.onSettlePromise = settle
    XCTAssertEqual(heard, [], "SETUP: still open")

    let echo = Echo()
    BakeNativeCustomViewRegistry.shared.register(typeId: Self.typeId) { echo }
    let table = root.host.nativeHost.makeVTable()
    let handle = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_CUSTOM), Self.typeId) ?? nil)
    defer { table.release_view?(table.ctx, handle) }
    var inside: [String]?
    echo.work = { [unowned root] in
      root.sendEvent("one")
      root.host.onSettlePromise?(promise, true, "a", nil)
      root.sendEvent("two")
      inside = heard
    }
    setPayload(of: handle, in: table)
    XCTAssertEqual(inside, [], "JavaScript inside the commit")

    root.host.flushPendingListUpdates()
    XCTAssertEqual(heard, ["one", "settled a", "two"])
    root.host.flushPendingListUpdates()
    XCTAssertEqual(heard, ["one", "settled a", "two"], "once")
  }

  func testAnEventFromTheInitializerOfAViewWaitsForThePatch() throws {
    let root = try XCTUnwrap(root)
    var insidePatch: Bool?
    BakeNativeCustomViewRegistry.shared.register(typeId: Self.typeId) {
      insidePatch = root.host.applyingPatch
      return Echo()
    }
    let table = root.host.nativeHost.makeVTable()
    let handle = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_CUSTOM), Self.typeId) ?? nil)
    defer { table.release_view?(table.ctx, handle) }
    XCTAssertEqual(insidePatch, true, "an event of the new view would reach JavaScript inside the commit")
    XCTAssertFalse(root.host.applyingPatch)
  }

  func testALayoutThatAViewForcesInACommitCommitsOnceAfterThePatch() throws {
    let root = try XCTUnwrap(root)
    let echo = Echo()
    BakeNativeCustomViewRegistry.shared.register(typeId: Self.typeId) { echo }
    let table = root.host.nativeHost.makeVTable()
    let handle = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_CUSTOM), Self.typeId) ?? nil)
    defer { table.release_view?(table.ctx, handle) }
    let before = root.viewportCommitGate.commitCount
    var inside: [Int] = []
    echo.work = { [unowned root] in
      XCTAssertTrue(root.host.applyingPatch, "SETUP")
      for width in [280, 260] as [CGFloat] {
        root.frame.size.width = width
        root.superview?.setNeedsLayout()
        root.superview?.layoutIfNeeded()
        root.layoutIfNeeded()
        inside.append(root.viewportCommitGate.commitCount - before)
      }
    }
    setPayload(of: handle, in: table)
    XCTAssertEqual(inside, [0, 0], "a commit inside a commit")

    root.host.flushPendingListUpdates()
    XCTAssertEqual(root.viewportCommitGate.commitCount - before, 1, "one commit for both layouts")
    XCTAssertEqual(root.viewportSize.width, 260, "with the last size")
    root.host.flushPendingListUpdates()
    XCTAssertEqual(root.viewportCommitGate.commitCount - before, 1)
  }
}
#endif
