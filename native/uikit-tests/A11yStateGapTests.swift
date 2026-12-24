#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The accessibility states that a screen sets with ARIA attributes, read back from the UIKit
/// elements of a mounted root. The nodes go through the core, not only through the host's mapping.
@MainActor
final class A11yStateGapTests: XCTestCase {
  private struct Element { let id: String; let reachable: Bool; let value: String?; let traits: UIAccessibilityTraits }

  private func mount(_ cases: [(id: String, attributes: [(String, String)])]) throws -> [String: Element] {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let doc = try XCTUnwrap(root.doc)
    let parent = try XCTUnwrap(bake_native_doc_root(doc))
    var nodes: [(String, OpaquePointer)] = []
    for item in cases {
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      let text = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_text(text, item.id, item.id.utf8.count)
      bake_native_node_insert(node, text, nil)
      for (name, value) in item.attributes + [("aria-label", item.id), ("id", item.id)] {
        bake_native_node_set_attr(node, name, name.utf8.count, value, value.utf8.count)
      }
      bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS))
      bake_native_node_insert(parent, node, nil)
      nodes.append((item.id, node))
    }
    _ = bake_native_doc_commit(doc, 390, 844)
    root.host.flushPendingListUpdates()
    var found: [String: Element] = [:]
    for (id, node) in nodes {
      let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
      let element = Element(id: id, reachable: view.isAccessibilityElement, value: view.accessibilityValue, traits: view.accessibilityTraits)
      let traits = [("button", UIAccessibilityTraits.button), ("selected", .selected), ("adjustable", .adjustable)]
        .filter { element.traits.contains($0.1) }.map(\.0).joined(separator: "+")
      let children = view.subviews.filter(\.isAccessibilityElement).count
      print("A11Y-GAP \(id): element=\(element.reachable) value=\(element.value ?? "nil") traits=[\(traits)] childElements=\(children)")
      found[id] = element
    }
    return found
  }

  /// Controls that must be right today: a failure here means the setup is wrong, not that a gap exists.
  func testSetupReadsStatesThatWork() throws {
    let found = try mount([
      ("checkbox-true", [("role", "checkbox"), ("aria-checked", "true")]),
      ("checkbox-false", [("role", "checkbox"), ("aria-checked", "false")]),
      ("tab-selected", [("role", "tab"), ("aria-selected", "true")]),
    ])
    XCTAssertEqual(found["checkbox-true"]?.value, "checkbox, checked")
    XCTAssertEqual(found["checkbox-false"]?.value, "checkbox, unchecked")
    XCTAssertEqual(found["tab-selected"]?.traits.contains(.selected), true)
  }

  func testAnOptionIsReachableAndSaysThatItIsSelected() throws {
    let found = try mount([
      ("option-selected", [("role", "option"), ("aria-selected", "true")]),
      ("option", [("role", "option"), ("aria-selected", "false")]),
    ])
    for id in ["option-selected", "option"] { XCTAssertEqual(found[id]?.reachable, true, id) }
    XCTAssertEqual(found["option-selected"]?.traits.contains(.selected), true)
    XCTAssertEqual(found["option"]?.traits.contains(.selected), false)
  }

  func testAToggleButtonSaysWhetherItIsPressed() throws {
    let found = try mount([
      ("pressed-true", [("role", "button"), ("aria-pressed", "true")]),
      ("pressed-false", [("role", "button"), ("aria-pressed", "false")]),
      ("plain", [("role", "button")]),
    ])
    XCTAssertEqual(found["pressed-true"]?.value, "1")
    XCTAssertEqual(found["pressed-false"]?.value, "0")
    XCTAssertNil(found["plain"]?.value)
  }

  func testAMixedStateIsNotReportedAsCheckedOrLost() throws {
    let found = try mount([
      ("checkbox-mixed", [("role", "checkbox"), ("aria-checked", "mixed")]),
      ("checkbox-true", [("role", "checkbox"), ("aria-checked", "true")]),
      ("pressed-mixed", [("role", "button"), ("aria-pressed", "mixed")]),
      ("plain", [("role", "button")]),
    ])
    XCTAssertNotEqual(found["checkbox-mixed"]?.value, found["checkbox-true"]?.value)
    XCTAssertNotEqual(found["pressed-mixed"]?.value, found["plain"]?.value)
  }

  func testAMeterFromAriaIsReachableWithItsValue() throws {
    let found = try mount([
      ("meter", [("role", "meter"), ("aria-valuenow", "40"), ("aria-valuemin", "0"), ("aria-valuemax", "100")]),
    ])
    XCTAssertEqual(found["meter"]?.reachable, true)
    XCTAssertNotNil(found["meter"]?.value)
  }
}
#endif
