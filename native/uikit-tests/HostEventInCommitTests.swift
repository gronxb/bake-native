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
      bundle: Data("__bn.insert(__bn.root(), __bn.create(0), null); __bn.commit();".utf8),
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
    Array("{}".utf8).withUnsafeBufferPointer { bytes in
      var payload = BakeCustomPayload()
      payload.custom_type_id = Self.typeId
      payload.utf8_ptr = bytes.baseAddress
      payload.utf8_len = bytes.count
      table.set_custom?(table.ctx, handle, &payload)
    }
    XCTAssertEqual(inside, [0, 0], "a commit inside a commit")

    root.host.flushPendingListUpdates()
    XCTAssertEqual(root.viewportCommitGate.commitCount - before, 1, "one commit for both layouts")
    XCTAssertEqual(root.viewportSize.width, 260, "with the last size")
    root.host.flushPendingListUpdates()
    XCTAssertEqual(root.viewportCommitGate.commitCount - before, 1)
  }
}
#endif
