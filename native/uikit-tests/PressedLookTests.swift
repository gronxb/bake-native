#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// UIKit ends the gestures of a view that leaves its window, takes its focus and stops its scroll. A
/// look that changes the paint order, set while the finger is down, must not take the view out.
@MainActor
final class PressedLookTests: XCTestCase {
  /// Sits in a view and hears when that view, or one around it, leaves the window.
  private final class Witness: UIView {
    var left = 0
    override func willMove(toWindow newWindow: UIWindow?) {
      if window != nil, newWindow == nil { left += 1 }
      super.willMove(toWindow: newWindow)
    }
  }

  private let css = """
    .context { position: relative; z-index: 0; width: 300px; height: 300px }
    .box { width: 100px; height: 40px; flex-shrink: 0 }
    .flat { position: relative }
    .transform { transform: translateY(1px) }
    .opacity { opacity: 0.5 }
    .z-index { z-index: 1 }
    .position { position: relative }
    """

  /// Gives the first of three boxes in `parent` the class `look` and takes it away again.
  private func change(_ look: String, in parent: UInt32?, tag: UInt32 = 0) throws {
    let what = "\(look) on \(tag) in \(parent.map(String.init) ?? "the page")"
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func name(_ node: OpaquePointer, _ name: String) {
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    }
    func add(_ tag: UInt32, _ classes: String, to parent: OpaquePointer) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      name(node, classes)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    var top = try XCTUnwrap(bake_native_doc_root(doc))
    if let parent { top = try add(parent, "context", to: top) }
    let plain = look == "z-index" ? "box flat" : "box"
    let nodes = try [tag, 0, 0].map { try add($0, plain, to: top) }
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    let views = try nodes.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    let around = try XCTUnwrap(views[0].superview)
    let order = { around.subviews.compactMap { views.firstIndex(of: $0) } }
    XCTAssertEqual(order(), [0, 1, 2], what)
    let count = (around as? BakeView)?.plainSubviewCount
    let witness = Witness(frame: .zero)
    views[0].addSubview(witness)
    if tag == 5 { XCTAssertTrue(views[0].becomeFirstResponder(), what) }

    name(nodes[0], "\(plain) \(look)")
    bake_native_doc_commit_current(doc, nil)
    XCTAssertEqual(order(), [1, 2, 0], "\(what): the look paints above the others")
    name(nodes[0], plain)
    bake_native_doc_commit_current(doc, nil)
    XCTAssertEqual(order(), [0, 1, 2], what)
    XCTAssertEqual(witness.left, 0, "\(what): the view left the window")
    if tag == 5 { XCTAssertTrue(views[0].isFirstResponder, "\(what): the field lost its focus") }
    XCTAssertEqual((around as? BakeView)?.plainSubviewCount, count, what)
  }

  func testALookThatChangesThePaintOrderKeepsTheViewInItsWindow() throws {
    for look in ["transform", "opacity", "z-index", "position"] {
      for parent: UInt32? in [nil, 0, 3] { try change(look, in: parent) }
    }
  }

  /// A `z-index` in a plain wrapper puts the view into another parent. UIKit takes it over in the same window.
  func testALookThatPutsTheViewIntoAnotherParentKeepsItInItsWindow() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func add(_ tag: UInt32, _ name: String, to parent: OpaquePointer) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let context = try add(0, "context", to: try XCTUnwrap(bake_native_doc_root(doc)))
    let wrapper = try add(0, "box", to: context)
    let field = try add(5, "box", to: wrapper)
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    let views = try [context, wrapper, field].map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    let witness = Witness(frame: .zero)
    views[2].addSubview(witness)
    XCTAssertTrue(views[2].becomeFirstResponder())
    for (name, parent) in [("box flat z-index", 0), ("box", 1), ("box flat z-index", 0), ("box", 1)] {
      bake_native_node_set_attr(field, "class", 5, name, name.utf8.count)
      bake_native_doc_commit_current(doc, nil)
      XCTAssertIdentical(views[2].superview, views[parent], name)
      XCTAssertTrue(views[2].isFirstResponder, "\(name): the field lost its focus")
    }
    XCTAssertEqual(witness.left, 0, "the view left the window")
  }

  func testAFieldKeepsItsFocusWhenItsPlaceInThePaintOrderChanges() throws {
    for parent: UInt32? in [nil, 0, 3] { try change("opacity", in: parent, tag: 5) }
  }
}
#endif
