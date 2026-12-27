#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `<Pressable accessible={false}><Text>Name</Text><TextInput aria-label="Display name" /></Pressable>`: the box
/// has the role `none`. VoiceOver must reach the field in it, and a finger must still press the box.
@MainActor
final class RoleNoneTests: XCTestCase {
  func testABoxWithTheRoleNoneHidesNothingInIt() throws {
    let page = try Page(role: "none")
    defer { page.root.destroy() }
    XCTAssertFalse(try page.view(page.box).isAccessibilityElement)
    XCTAssertEqual(try page.stops(), ["Name", "Display name"])
  }

  /// The label stays on the box, as in Chromium, and makes it no stop.
  func testALabelOnTheBoxHidesNothingInIt() throws {
    let page = try Page(role: "none", label: "Box")
    defer { page.root.destroy() }
    XCTAssertFalse(try page.view(page.box).isAccessibilityElement)
    XCTAssertEqual(try page.stops(), ["Name", "Display name"])
  }

  /// The host sets no element flag on a text field: UIKit answers for it. So a bare `UITextField` of this process
  /// is the control, and what the host does own is checked here: the field is in the box, has a size, is not
  /// hidden and has its name.
  func testTheFieldInTheBoxIsAsReachableAsAnyFieldOfUIKit() throws {
    let page = try Page(role: "none")
    defer { page.root.destroy() }
    let field = try page.view(page.field)
    let bare = UITextField()
    print("bare UITextField: element \(bare.isAccessibilityElement); field in the box: element "
      + "\(field.isAccessibilityElement), hidden \(field.accessibilityElementsHidden), bounds \(field.bounds), "
      + "label \(field.accessibilityLabel ?? "none")")
    XCTAssertTrue(field is UITextField)
    XCTAssertTrue(field.isDescendant(of: try page.view(page.box)))
    XCTAssertFalse(field.bounds.isEmpty)
    XCTAssertFalse(field.isHidden)
    XCTAssertFalse(field.accessibilityElementsHidden)
    XCTAssertEqual(field.accessibilityLabel, "Display name")
    XCTAssertEqual(field.isAccessibilityElement, bare.isAccessibilityElement)
  }

  func testAFingerStillPressesTheBox() throws {
    let page = try Page(role: "none")
    defer { page.root.destroy() }
    let box = try page.view(page.box)
    let corner = box.convert(CGPoint(x: 190, y: 90), to: page.root)
    XCTAssertTrue(page.root.hitTest(corner, with: nil) === box)
  }

  /// The control: a button is one stop, named by what is in it, as in Chromium 159.0.8154.6.
  func testAButtonIsOneStop() throws {
    let page = try Page(role: "button")
    defer { page.root.destroy() }
    XCTAssertEqual(try page.stops(), ["Name Display name"])
  }

  @MainActor
  private struct Page {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    let doc: OpaquePointer
    let box: OpaquePointer
    let field: OpaquePointer

    init(role: String, label: String? = nil) throws {
      doc = try XCTUnwrap(root.core)
      let css = "body { margin: 0 } .box { width: 200px; height: 100px } .field { width: 100px; height: 20px }"
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      box = try XCTUnwrap(bake_native_node_create(doc, 0))
      let text = try XCTUnwrap(bake_native_node_create(doc, 1))
      field = try XCTUnwrap(bake_native_node_create(doc, 5))
      set(box, "class", "box")
      set(box, "role", role)
      set(box, "data-testid", "name-row")
      if let label { set(box, "aria-label", label) }
      bake_native_node_set_handlers(box, UInt32(BAKE_HANDLER_PRESS))
      bake_native_node_set_text(text, "Name", 4)
      set(field, "class", "field")
      set(field, "aria-label", "Display name")
      bake_native_node_insert(box, text, nil)
      bake_native_node_insert(box, field, nil)
      bake_native_node_insert(bake_native_doc_root(doc), box, nil)
      _ = bake_native_doc_commit(doc, 393, 852)
      root.layoutIfNeeded()
    }

    private func set(_ node: OpaquePointer, _ key: String, _ value: String) {
      bake_native_node_set_attr(node, key, key.utf8.count, value, value.utf8.count)
    }

    func view(_ node: OpaquePointer) throws -> UIView {
      bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    }

    /// The names VoiceOver stops at, in the order of the tree. A stop hides what is in it. A text field counts
    /// by its class, because UIKit and not the host says that it is an element.
    func stops() throws -> [String] {
      func walk(_ view: UIView) -> [String] {
        if view.accessibilityElementsHidden { return [] }
        if view.isAccessibilityElement || view is UITextField { return [view.accessibilityLabel ?? ""] }
        return view.subviews.flatMap(walk)
      }
      return walk(try view(box))
    }
  }
}
#endif
