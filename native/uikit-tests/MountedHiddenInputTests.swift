#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A mounted input inside a flex Text parent. Hiding the enclosing panel detaches its
/// subtree. Only a new value from the app should replace the field's text on reveal.
@MainActor
final class MountedHiddenInputTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var doc: OpaquePointer!
  private var panel: OpaquePointer!
  private var input: OpaquePointer!
  private var field: UITextField!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 420))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    doc = try XCTUnwrap(root.core)
    let css = ".gone { display: none }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    panel = try XCTUnwrap(bake_native_node_create(doc, 0))
    let parent = try XCTUnwrap(bake_native_node_create(doc, 1))
    input = try XCTUnwrap(bake_native_node_create(doc, 5))
    bake_native_node_insert(bake_native_doc_root(doc), panel, nil)
    bake_native_node_insert(panel, parent, nil)
    bake_native_node_insert(parent, input, nil)
    let style = "display: flex"
    bake_native_node_set_attr(parent, "style", 5, style, style.utf8.count)
    commit(value: "old")
    field = try currentField()
    try checkVisible("old")
  }

  override func tearDown() async throws {
    root?.destroy()
    window?.isHidden = true
    field = nil
    root = nil
    window = nil
  }

  private func currentField() throws -> UITextField {
    let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(input)))
    return try XCTUnwrap(view as? UITextField)
  }

  private func commit(hidden: Bool? = nil, value: String? = nil, hideFieldItself: Bool = false) {
    if let hidden {
      let name = hidden ? "gone" : ""
      bake_native_node_set_attr(hideFieldItself ? input : panel, "class", 5, name, name.utf8.count)
    }
    if let value {
      bake_native_node_set_attr(input, "value", 5, value, value.utf8.count)
    }
    _ = bake_native_doc_commit(doc, 280, 420)
    window.layoutIfNeeded()
  }

  private func checkVisible(_ expected: String, line: UInt = #line) throws {
    let mounted = try currentField()
    XCTAssertTrue(mounted === field, line: line)
    XCTAssertTrue(mounted.window === window, line: line)
    XCTAssertTrue(mounted.isDescendant(of: root), line: line)
    XCTAssertFalse(mounted.bounds.isEmpty, line: line)
    XCTAssertFalse(mounted.isHidden, line: line)
    XCTAssertEqual(mounted.text, expected, line: line)
  }

  func testValueChangesAsTheFieldItselfIsHidden() throws {
    commit(hidden: true, value: "new", hideFieldItself: true)
    XCTAssertNil(field.window)
    commit(hidden: false, hideFieldItself: true)
    try checkVisible("new")
  }

  func testValueChangesWhileTheFieldItselfIsHidden() throws {
    commit(hidden: true, hideFieldItself: true)
    XCTAssertNil(field.window)
    commit(value: "new")
    XCTAssertNil(field.window)
    commit(hidden: false, hideFieldItself: true)
    try checkVisible("new")
  }

  func testValueChangesInTheCommitThatHidesThePanel() throws {
    commit(hidden: true, value: "new")
    XCTAssertNil(field.window)
    commit(hidden: false)
    try checkVisible("new")
  }

  func testValueChangesWhileThePanelIsAlreadyHidden() throws {
    commit(hidden: true)
    XCTAssertNil(field.window)
    commit(value: "new")
    XCTAssertNil(field.window)
    commit(hidden: false)
    try checkVisible("new")
  }

  func testValueChangesInTheCommitThatRevealsThePanel() throws {
    commit(hidden: true)
    XCTAssertNil(field.window)
    commit(hidden: false, value: "new")
    try checkVisible("new")
  }

  func testUnchangedRevealKeepsUnsentLocalText() throws {
    // Edit only UIKit. The app still holds "old".
    field.text = "local draft"
    field.sendActions(for: .editingChanged)
    XCTAssertEqual(field.text, "local draft")
    commit(hidden: true)
    XCTAssertNil(field.window)
    commit(hidden: false)
    try checkVisible("local draft")
  }
}
#endif
