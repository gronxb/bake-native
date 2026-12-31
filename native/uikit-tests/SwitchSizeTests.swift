#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The layout reserves the room that this iOS draws its switch in. iOS 26 draws a wider one than before.
@MainActor
final class SwitchSizeTests: XCTestCase {
  func testTheSwitchStaysInItsBoxAndOffTheLabelBesideIt() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let controls = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("packages/core/src/controls.css")
    let css = try String(contentsOf: controls, encoding: .utf8) + """
      body { margin: 0 } .label { flex: 1; height: 20px }
      .row { display: flex; flex-direction: row; align-items: center; width: 340px; height: 50px }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let row = try XCTUnwrap(bake_native_node_create(doc, 0))
    let label = try XCTUnwrap(bake_native_node_create(doc, 0))
    let toggle = try XCTUnwrap(bake_native_node_create(doc, 6))
    bake_native_node_set_attr(row, "class", 5, "row", 3)
    bake_native_node_set_attr(label, "class", 5, "label", 5)
    bake_native_node_insert(bake_native_doc_root(doc), row, nil)
    bake_native_node_insert(row, label, nil)
    bake_native_node_insert(row, toggle, nil)
    _ = bake_native_doc_commit(doc, 390, 844)
    root.layoutIfNeeded()

    let box = bakeMountedView(try XCTUnwrap(bake_native_node_view(toggle)))
    let drawn = try XCTUnwrap(Self.find(UISwitch.self, in: box))
    let frame = drawn.convert(drawn.bounds, to: box)
    XCTAssertEqual(frame.width, box.bounds.width, accuracy: 0.5, "reserved and drawn width")
    XCTAssertEqual(frame.height, box.bounds.height, accuracy: 0.5, "reserved and drawn height")
    let text = bakeMountedView(try XCTUnwrap(bake_native_node_view(label)))
    XCTAssertLessThanOrEqual(text.convert(text.bounds, to: root).maxX, drawn.convert(drawn.bounds, to: root).minX + 0.5)
  }

  private static func find<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
    (view as? T) ?? view.subviews.lazy.compactMap { find(type, in: $0) }.first
  }
}
#endif
