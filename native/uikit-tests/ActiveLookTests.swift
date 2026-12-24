#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The pressed look is drawn while the finger is down. UIKit ends the gestures of a view that leaves
/// its window, so a look that changes the paint order must not take the pressed view out.
@MainActor
final class ActiveLookTests: XCTestCase {
  /// Sits in the pressed view and hears when that view, or one around it, leaves the window.
  private final class Witness: UIView {
    var left = 0
    override func willMove(toWindow newWindow: UIWindow?) {
      if window != nil, newWindow == nil { left += 1 }
      super.willMove(toWindow: newWindow)
    }
  }

  private let css = """
    .box { width: 100px; height: 40px; flex-shrink: 0 }
    .tall { width: 100px; height: 2000px; flex-shrink: 0 }
    .scroll { width: 300px; height: 300px }
    .move:active { transform: translateY(1px) }
    .fade:active { opacity: 0.5 }
    """

  /// Presses the first of three boxes in `parent` for longer than the wait, and lets go.
  private func press(_ look: String, in parent: UInt32?) throws {
    let what = "\(look) in \(parent.map(String.init) ?? "the page")"
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    window.isHidden = false
    defer { root.destroy(); window.isHidden = true }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func add(_ tag: UInt32, _ name: String, to parent: OpaquePointer) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    var top = try XCTUnwrap(bake_native_doc_root(doc))
    if let parent { top = try add(parent, "scroll", to: top) }
    let nodes = try ["box \(look)", "box", "tall"].map { try add(0, $0, to: top) }
    bake_native_node_set_handlers(nodes[0], UInt32(BAKE_HANDLER_PRESS | BAKE_HANDLER_PRESS_STATE))
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    let views = try nodes.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    let around = try XCTUnwrap(views[0].superview)
    let order = { around.subviews.compactMap { views.firstIndex(of: $0) } }
    XCTAssertEqual(order(), [0, 1, 2], what)
    let witness = Witness(frame: .zero)
    views[0].addSubview(witness)
    let count = (around as? BakeView)?.plainSubviewCount

    var now: UInt64 = 1000
    root.touchStream.clock = { now }
    root.touchStream.down(at: CGPoint(x: 20, y: 20), surface: .page, facts: [], place: nil)
    now = 1100
    root.touchStream.wakeUp()
    XCTAssertEqual(order(), [1, 2, 0], "\(what): the look paints above the others")
    now = 1200
    root.touchStream.lift(at: CGPoint(x: 20, y: 20))
    // In scrollable content the look of a tap stays for a while.
    now = 1400
    root.touchStream.wakeUp()
    XCTAssertEqual(order(), [0, 1, 2], what)
    XCTAssertEqual(witness.left, 0, "\(what): the pressed view left the window")
    XCTAssertEqual((around as? BakeView)?.plainSubviewCount, count, what)
  }

  func testALookThatChangesThePaintOrderKeepsThePressedViewInItsWindow() throws {
    for look in ["move", "fade"] {
      for parent: UInt32? in [nil, 0, 3] { try press(look, in: parent) }
    }
  }
}
#endif
