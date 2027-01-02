#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// The UIKit element of each core role (bake-core `AxRole`, the `role` of `BakeResolvedA11y`). A
/// `menuitemcheckbox` (48) or `menuitemradio` (49) is a menu item with its checked state, as a
/// `menuitem` (26) with `aria-checked` is: VoiceOver says "menu item, checked", and XCUITest
/// reads it back as a menu item, not a button.
@MainActor
final class A11yRoleTests: XCTestCase {
  func testInlinePricesKeepIndividualAccessibleFramesWhenParagraphMoves() throws {
    let host = BakeUIKitHost()
    let adapter = BakeNativeUIKitHost(services: host)
    let label = BakeText(frame: CGRect(x: 10, y: 40, width: 180, height: 20))
    let tree = #"{"role":"text","rect":[0,0,180,20],"children":[{"role":"text","testId":"price","name":"$10","rect":[32,1,25,18]}]}"#
    Array(tree.utf8).withUnsafeBufferPointer { bytes in
      var payload = BakeCustomPayload()
      payload.utf8_ptr = bytes.baseAddress
      payload.utf8_len = bytes.count
      adapter.applyPayload(payload, to: label)
    }
    _ = apply(role: 3, flags: 0, label: "Was $10", to: label, host: host)
    XCTAssertFalse(label.isAccessibilityElement)
    label.frame.origin.y += 50
    let price = try XCTUnwrap(label.accessibilityElements?.first as? UIAccessibilityElement)
    XCTAssertEqual(price.accessibilityLabel, "$10")
    XCTAssertEqual(price.accessibilityIdentifier, "price")
    XCTAssertEqual(price.accessibilityFrameInContainerSpace, CGRect(x: 32, y: 1, width: 25, height: 18))
    adapter.applyPayload(BakeCustomPayload(), to: label)
    XCTAssertNil(label.accessibilityElements)
    XCTAssertTrue(label.isAccessibilityElement)
  }

  private func apply(
    role: UInt8, flags: UInt32, label: String, to view: UIView = BakeView(frame: CGRect(x: 0, y: 0, width: 80, height: 32)),
    host: BakeUIKitHost = BakeUIKitHost()
  ) -> UIView {
    Array(label.utf8).withUnsafeBufferPointer { buf in
      var props = BakeResolvedA11y()
      props.role = role
      props.flags = flags
      props.label_ptr = buf.baseAddress
      props.label_len = buf.count
      host.applyA11y(view: view, descriptor: BakeHostPayloads.accessibility(props), hint: nil)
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

  /// A checkbox says what it is and whether it is checked, as a radio does: UIKit has no checkbox
  /// trait, so the role and state are its value ("checkbox, checked"), never a bare "1" or "0" on
  /// a button.
  func testACheckboxIsACheckboxWithItsCheckedState() {
    let clickable = UInt32(BAKE_A11Y_CLICKABLE)
    let checkable = UInt32(BAKE_A11Y_CHECKABLE)
    let checked = UInt32(BAKE_A11Y_CHECKED)
    for (name, flags, value) in [
      ("checked", clickable | checkable | checked, "checkbox, checked"),
      ("unchecked", clickable | checkable, "checkbox, unchecked"),
    ] {
      let view = apply(role: 7, flags: flags, label: "Share usage data")
      XCTAssertTrue(view.isAccessibilityElement, name)
      XCTAssertEqual(view.accessibilityLabel, "Share usage data", name)
      XCTAssertEqual(view.accessibilityValue, value, name)
      XCTAssertFalse(view.accessibilityTraits.contains(.button), "a \(name) checkbox is not a button")
      XCTAssertEqual(view.accessibilityTraits.contains(.selected), flags & checked != 0, name)
    }
    // An <input type="checkbox"> draws a UIButton, which XCTest always types as a button: the
    // container is the one element, so the checkbox is read by its value.
    for (name, flags, value) in [
      ("input checked", clickable | checkable | checked, "checkbox, checked"),
      ("input unchecked", clickable | checkable, "checkbox, unchecked"),
    ] {
      let control = BakeControlContainer(frame: CGRect(x: 0, y: 0, width: 13, height: 13))
      control.applyControl(kind: 2, value: "", checked: flags & checked != 0, disabled: false, numericValue: 0)
      _ = apply(role: 7, flags: flags, label: "Share usage data", to: control)
      XCTAssertTrue(control.isAccessibilityElement, "\(name): the control is the element")
      XCTAssertEqual(control.accessibilityLabel, "Share usage data", name)
      XCTAssertEqual(control.accessibilityValue, value, name)
      XCTAssertFalse(control.accessibilityTraits.contains(.button), "\(name) is not a button")
      XCTAssertFalse(control.subviews.contains { $0.isAccessibilityElement }, "\(name): its UIButton is not another element")
    }
  }

  /// A control is read by the UIKit control in it. When its name goes, that control loses it too, as one that never had a name.
  func testAControlThatLosesItsNameKeepsNoOldOne() throws {
    // The core's control kind and role: switch, slider, select, progress bar, spinner.
    for (name, kind, role) in [("switch", 1, 8), ("slider", 3, 10), ("select", 4, 11), ("progress", 5, 12), ("spinner", 6, 12)] {
      func make(_ label: String) throws -> (BakeControlContainer, UIView) {
        let control = BakeControlContainer(frame: CGRect(x: 0, y: 0, width: 80, height: 32))
        control.applyControl(kind: UInt8(kind), value: "", checked: false, disabled: false, numericValue: 0)
        _ = apply(role: UInt8(role), flags: 0, label: label, to: control)
        return (control, try XCTUnwrap(control.subviews.first { $0.isAccessibilityElement }, name))
      }
      let never = try make("").1
      XCTAssertNotEqual(never.accessibilityLabel, "Volume", name)
      let (control, inner) = try make("Volume")
      for round in 1...2 {
        XCTAssertEqual(inner.accessibilityLabel, "Volume", "\(name), round \(round)")
        _ = apply(role: UInt8(role), flags: 0, label: "", to: control)
        XCTAssertEqual(inner.accessibilityLabel, never.accessibilityLabel, "\(name), round \(round), without a name")
        control.applyControl(kind: UInt8(kind), value: "", checked: true, disabled: false, numericValue: 1)
        XCTAssertEqual(inner.accessibilityLabel, never.accessibilityLabel, "\(name), round \(round), after a new value")
        _ = apply(role: UInt8(role), flags: 0, label: "Volume", to: control)
      }
      XCTAssertTrue(control.subviews.contains { $0 === inner }, "\(name): still the same control")
    }
  }

  /// A button inside a heading (an accordion trigger in an <h3>) stays an element of its own,
  /// whichever comes first: the heading's props, the button's insertion, or the button's props.
  func testAHeadingWrappingAButtonIsNotALeaf() {
    let clickable = UInt32(BAKE_A11Y_CLICKABLE)
    for order in ["heading, insert, button", "heading, button, insert", "button, insert, heading"] {
      let host = BakeUIKitHost()
      let heading = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
      let button = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
      for step in order.components(separatedBy: ", ") {
        switch step {
        case "heading": _ = apply(role: 4, flags: 0, label: "What is your return policy?", to: heading, host: host)
        case "button": _ = apply(role: 1, flags: clickable, label: "What is your return policy?", to: button, host: host)
        default: host.insertChild(parent: heading, child: button, index: 0)
        }
      }
      XCTAssertTrue(button.isAccessibilityElement, "\(order): the button is an element")
      XCTAssertFalse(heading.isAccessibilityElement, "\(order): the heading does not take the button in")
      XCTAssertNil(heading.accessibilityLabel, "\(order): the name is the button's alone")
      XCTAssertEqual(button.accessibilityLabel, "What is your return policy?", order)
    }
  }

  func testListIsAContainerUntilItsRoleChanges() {
    let view = apply(role: 13, flags: 0, label: "Options")
    XCTAssertFalse(view.isAccessibilityElement)
    XCTAssertEqual(view.accessibilityContainerType, .list)
    _ = apply(role: 0, flags: 0, label: "", to: view)
    XCTAssertEqual(view.accessibilityContainerType, .none)
  }

  func testHeadingLevelFollowsTheLabelAndClearsWhenTextIsReused() throws {
    let host = BakeUIKitHost()
    let text = BakeText(frame: .zero)
    let heading = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 4, headingLevel: 1, label: "Shipping"))
    host.applyA11y(view: text, descriptor: heading)
    XCTAssertTrue(text.isAccessibilityElement)
    XCTAssertTrue(text.accessibilityTraits.contains(.header))
    let label = try XCTUnwrap(text.accessibilityAttributedLabel)
    XCTAssertEqual(label.string, "Shipping")
    XCTAssertEqual(label.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil) as? Int, 1)

    _ = apply(role: 3, flags: 0, label: "Plain", to: text, host: host)
    XCTAssertFalse(text.accessibilityTraits.contains(.header))
    XCTAssertEqual(text.accessibilityLabel, "Plain")
    XCTAssertNil(text.accessibilityAttributedLabel?.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil))
  }

  /// The text keeps the label itself, so its level does not depend on what UIKit gives back.
  func testATextGivesBackTheAttributedLabelItWasGiven() {
    let text = BakeText(frame: .zero)
    let given = NSAttributedString(string: "Shipping", attributes: [.accessibilityTextHeadingLevel: NSNumber(value: 2)])
    text.accessibilityAttributedLabel = given
    XCTAssertTrue(text.accessibilityAttributedLabel === given)
    XCTAssertEqual(text.accessibilityLabel, "Shipping")
    text.accessibilityLabel = "Plain"
    XCTAssertEqual(text.accessibilityAttributedLabel, NSAttributedString(string: "Plain"))
    text.accessibilityAttributedLabel = nil
    XCTAssertNil(text.accessibilityLabel)
    XCTAssertNil(text.accessibilityAttributedLabel)
  }

  /// Calibration: a heading of text alone is one element.
  func testAHeadingOfTextIsALeaf() {
    let host = BakeUIKitHost()
    let heading = apply(role: 4, flags: 0, label: "Shipping", host: host)
    host.insertChild(parent: heading, child: BakeView(frame: .zero), index: 0)
    XCTAssertTrue(heading.isAccessibilityElement)
    XCTAssertTrue(heading.accessibilityTraits.contains(.header))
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
