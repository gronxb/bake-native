#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// The UIKit element of each core role (bake-core `AxRole`, the `role` of `bake_a11y_props`). A
/// `menuitemcheckbox` (48) or `menuitemradio` (49) is a menu item with its checked state, as a
/// `menuitem` (26) with `aria-checked` is: VoiceOver says "menu item, checked", and XCUITest
/// reads it back as a menu item, not a button.
@MainActor
final class A11yRoleTests: XCTestCase {
  private func apply(role: UInt8, flags: UInt32, label: String) -> UIView {
    let host = BakeUIKitHost()
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 80, height: 32))
    var bytes = Array(label.utf8)
    bytes.withUnsafeMutableBufferPointer { buf in
      buf.baseAddress!.withMemoryRebound(to: CChar.self, capacity: buf.count) { ptr in
        var props = bake_a11y_props()
        props.role = role
        props.flags = flags
        props.label = UnsafePointer(ptr)
        props.label_len = buf.count
        host.applyA11y(view: view, props: props)
      }
    }
    return view
  }

  func testCheckableMenuItemsAreMenuItemsWithTheirCheckedState() {
    let clickable = UInt32(BAKE_A11Y_CLICKABLE)
    let checkable = UInt32(BAKE_A11Y_CHECKABLE)
    let checked = UInt32(BAKE_A11Y_CHECKED)
    let cases: [(String, UInt8, UInt32, String)] = [
      ("menuitem", 26, clickable, "menu item"),
      ("menuitem aria-checked", 26, clickable | checkable | checked, "menu item, checked"),
      ("menuitemcheckbox checked", 48, clickable | checkable | checked, "menu item, checked"),
      ("menuitemcheckbox", 48, clickable | checkable, "menu item, unchecked"),
      ("menuitemradio checked", 49, clickable | checkable | checked, "menu item, checked"),
      ("menuitemradio", 49, clickable | checkable, "menu item, unchecked"),
    ]
    for (name, role, flags, value) in cases {
      let view = apply(role: role, flags: flags, label: "Top")
      XCTAssertTrue(view.isAccessibilityElement, "\(name) is one element (its text is not another)")
      XCTAssertEqual(view.accessibilityLabel, "Top", name)
      XCTAssertEqual(view.accessibilityValue, value, name)
      XCTAssertFalse(view.accessibilityTraits.contains(.button), "\(name) is not a button")
      XCTAssertEqual(view.accessibilityTraits.contains(.selected), value.hasSuffix(", checked"), name)
    }
  }

  /// Calibration: a clickable element of a role the switch does not list is a button.
  func testAClickableGenericElementIsAButton() {
    let view = apply(role: 0, flags: UInt32(BAKE_A11Y_CLICKABLE), label: "Open menu")
    XCTAssertTrue(view.accessibilityTraits.contains(.button))
    XCTAssertNil(view.accessibilityValue)
  }

  /// An accessible leaf control (checkbox/radio with an expanded ::after hit box) must return
  /// itself from `hitTest` rather than a decorative descendant, both inside its box and across
  /// the expanded hit area, while still routing to genuinely interactive descendants.
  func testLeafControlOwnsHitsOverExpandedPseudoDescendant() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 120, height: 80))
    let radio = apply(role: 9, flags: UInt32(BAKE_A11Y_CLICKABLE | BAKE_A11Y_CHECKABLE), label: "Compact")
    radio.frame = CGRect(x: 24, y: 32, width: 16, height: 16)
    let afterPseudo = BakeView(frame: CGRect(x: -11, y: -7, width: 38, height: 30))
    radio.addSubview(afterPseudo)
    container.addSubview(radio)

    XCTAssertTrue(container.hitTest(CGPoint(x: 32, y: 40), with: nil) === radio, "center hit resolves to the radio control")
    XCTAssertTrue(container.hitTest(CGPoint(x: 16, y: 40), with: nil) === radio, "expanded ::after ring still hits the radio control")

    // Interactive descendants inside an accessible view still receive their own hits.
    let nestedButton = UIButton(frame: CGRect(x: 0, y: 0, width: 16, height: 16))
    radio.addSubview(nestedButton)
    XCTAssertTrue(container.hitTest(CGPoint(x: 32, y: 40), with: nil) === nestedButton)
  }
}
#endif
