@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest

final class BakeA11yMappingTests: XCTestCase {
  func testButtonLikeRolesMapToButtonTraitAndLeafElement() {
    let buttonRoles: [UInt8] = [1, 11, 22, 57, 58, 59, 60]
    for role in buttonRoles {
      let desc = BakeA11yDescriptor(input: BakeA11yPropsInput(role: role, label: "Action"))
      XCTAssertEqual(desc.traits, [.button], "role \(role) should map to .button")
      XCTAssertEqual(desc.label, "Action")
      XCTAssertNil(desc.value)
      if role == 1 || role == 11 || role == 22 {
        XCTAssertTrue(desc.isAccessibilityElement(in: BakeA11yViewContext()), "role \(role) should be a leaf element")
      } else {
        XCTAssertFalse(desc.isAccessibilityElement(in: BakeA11yViewContext()), "picker role \(role) preserves non-leaf default")
      }
    }
  }

  func testCoreNonButtonRolesMapToExpectedTraitsAndValues() {
    let link = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 2, label: "Docs"))
    XCTAssertEqual(link.traits, [.link])
    XCTAssertTrue(link.isAccessibilityElement(in: BakeA11yViewContext()))

    let text = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 3, label: "Hello"))
    XCTAssertEqual(text.traits, [.staticText])
    XCTAssertTrue(text.isAccessibilityElement(in: BakeA11yViewContext(isTextView: true, hasSubviews: true)))
    XCTAssertTrue(text.isAccessibilityElement(in: BakeA11yViewContext(isTextView: false, hasSubviews: false)))
    XCTAssertFalse(text.isAccessibilityElement(in: BakeA11yViewContext(isTextView: false, hasSubviews: true)))

    let image = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 5, label: "Avatar"))
    XCTAssertEqual(image.traits, [.image])
    XCTAssertTrue(image.isAccessibilityElement(in: BakeA11yViewContext()))

    let textField = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 6, label: "Email", value: "a@b.com"))
    XCTAssertEqual(textField.traits, [])
    XCTAssertEqual(textField.value, "a@b.com")
    XCTAssertTrue(textField.isAccessibilityElement(in: BakeA11yViewContext()))

    let slider = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 10, label: "Volume", value: "50%"))
    XCTAssertEqual(slider.traits, [.adjustable])
    XCTAssertEqual(slider.value, "50%")
    XCTAssertTrue(slider.isAccessibilityElement(in: BakeA11yViewContext()))

    let progress = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 12, label: "Loading", value: "40%"))
    XCTAssertEqual(progress.traits, [.updatesFrequently])
    XCTAssertEqual(progress.value, "40%")
    XCTAssertTrue(progress.isAccessibilityElement(in: BakeA11yViewContext()))
  }

  func testCheckBoxSwitchAndRadioRoles() {
    let uncheckedBox = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 7, flags: UInt32(BAKE_A11Y_CLICKABLE | BAKE_A11Y_CHECKABLE), label: "Agree")
    )
    XCTAssertEqual(uncheckedBox.traits, [])
    XCTAssertFalse(uncheckedBox.traits.contains(.button))
    XCTAssertEqual(uncheckedBox.value, "checkbox, unchecked")
    XCTAssertTrue(uncheckedBox.overrideNativeControlTraits)

    let checkedBox = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 7, flags: UInt32(BAKE_A11Y_CHECKED), label: "Agree")
    )
    XCTAssertEqual(checkedBox.traits, [.selected])
    XCTAssertEqual(checkedBox.value, "checkbox, checked")

    let offSwitch = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 8, flags: 0, label: "Dark mode"))
    XCTAssertEqual(offSwitch.traits, [.button])
    XCTAssertEqual(offSwitch.value, "0")
    XCTAssertFalse(offSwitch.overrideNativeControlTraits)

    let onSwitch = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 8, flags: UInt32(BAKE_A11Y_CHECKED), label: "Dark mode"))
    XCTAssertEqual(onSwitch.traits, [.button])
    XCTAssertEqual(onSwitch.value, "1")

    let uncheckedRadio = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 9, flags: 0, label: "Compact"))
    XCTAssertEqual(uncheckedRadio.traits, [])
    XCTAssertEqual(uncheckedRadio.value, "radio button, unchecked")
    XCTAssertTrue(uncheckedRadio.overrideNativeControlTraits)

    let checkedRadio = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 9, flags: UInt32(BAKE_A11Y_CHECKED), label: "Compact"))
    XCTAssertEqual(checkedRadio.traits, [.selected])
    XCTAssertEqual(checkedRadio.value, "radio button, checked")
  }

  func testMenuItemRolesAndCheckableStates() {
    let plainItem = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 26, flags: UInt32(BAKE_A11Y_CLICKABLE), label: "Open"))
    XCTAssertEqual(plainItem.traits, [])
    XCTAssertEqual(plainItem.value, "menu item")

    let checkableMenuItem = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 26, flags: UInt32(BAKE_A11Y_CHECKABLE | BAKE_A11Y_CHECKED), label: "Bold")
    )
    XCTAssertEqual(checkableMenuItem.traits, [.selected])
    XCTAssertEqual(checkableMenuItem.value, "menu item, checked")

    let menuCheckBoxUnchecked = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 48, flags: 0, label: "Wrap"))
    XCTAssertEqual(menuCheckBoxUnchecked.traits, [])
    XCTAssertEqual(menuCheckBoxUnchecked.value, "menu item, unchecked")

    let menuRadioChecked = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 49, flags: UInt32(BAKE_A11Y_CHECKED), label: "Top"))
    XCTAssertEqual(menuRadioChecked.traits, [.selected])
    XCTAssertEqual(menuRadioChecked.value, "menu item, checked")
  }

  func testExpandedDisabledSelectedHeadingHiddenAndModalFlags() {
    let collapsedTrigger = BakeA11yDescriptor(
      input: BakeA11yPropsInput(
        role: 1,
        flags: UInt32(BAKE_A11Y_HAS_EXPANDED | BAKE_A11Y_DISABLED | BAKE_A11Y_SELECTED),
        label: "Details"
      )
    )
    XCTAssertEqual(collapsedTrigger.traits, [.button, .selected, .notEnabled])
    XCTAssertEqual(collapsedTrigger.value, "collapsed")
    XCTAssertTrue(collapsedTrigger.isDisabled)
    XCTAssertTrue(collapsedTrigger.isSelected)
    XCTAssertTrue(collapsedTrigger.hasExpanded)
    XCTAssertFalse(collapsedTrigger.isExpanded)

    let expandedTrigger = BakeA11yDescriptor(
      input: BakeA11yPropsInput(
        role: 1,
        flags: UInt32(BAKE_A11Y_HAS_EXPANDED | BAKE_A11Y_EXPANDED),
        label: "Details"
      )
    )
    XCTAssertEqual(expandedTrigger.value, "expanded")

    // Computed role value (e.g. checkbox) takes precedence over expanded state value.
    let expandedCheckbox = BakeA11yDescriptor(
      input: BakeA11yPropsInput(
        role: 7,
        flags: UInt32(BAKE_A11Y_CHECKED | BAKE_A11Y_HAS_EXPANDED | BAKE_A11Y_EXPANDED),
        label: "Group"
      )
    )
    XCTAssertEqual(expandedCheckbox.value, "checkbox, checked")

    // BAKE_A11Y_HEADING adds .header on non-heading roles, and dialog roles set semanticGroup.
    let modalDialog = BakeA11yDescriptor(
      input: BakeA11yPropsInput(
        role: 15,
        flags: UInt32(BAKE_A11Y_MODAL | BAKE_A11Y_HIDDEN | BAKE_A11Y_HEADING),
        label: "Confirm",
        testId: "confirm-dialog"
      )
    )
    XCTAssertEqual(modalDialog.containerKind, .semanticGroup)
    XCTAssertTrue(modalDialog.accessibilityElementsHidden)
    XCTAssertTrue(modalDialog.accessibilityViewIsModal)
    XCTAssertTrue(modalDialog.traits.contains(.header))
    XCTAssertEqual(modalDialog.hostViewIdentifier(isControlContainer: false), "confirm-dialog")
    XCTAssertNil(modalDialog.hostViewIdentifier(isControlContainer: true))

    let alertDialog = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 16))
    XCTAssertEqual(alertDialog.containerKind, .semanticGroup)
  }

  func testHeadingLevelLeafAndOpenHeadingRules() {
    let heading = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 4, headingLevel: 3, label: "FAQ"))
    XCTAssertEqual(heading.headingLevel, 3)
    XCTAssertEqual(heading.traits, [.header])

    let leafHeading = heading.isAccessibilityElement(in: BakeA11yViewContext(hasAccessibleButtonChild: false))
    XCTAssertTrue(leafHeading)
    XCTAssertEqual(heading.resolvedLabel(isAccessibilityElement: leafHeading), "FAQ")

    let containerHeading = heading.isAccessibilityElement(in: BakeA11yViewContext(hasAccessibleButtonChild: true))
    XCTAssertFalse(containerHeading)
    XCTAssertNil(heading.resolvedLabel(isAccessibilityElement: containerHeading))

    let button = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 1, label: "FAQ"))
    XCTAssertTrue(button.shouldOpenParentHeading(isAccessibilityElement: true))
    XCTAssertFalse(button.shouldOpenParentHeading(isAccessibilityElement: false))

    XCTAssertTrue(BakeA11yDescriptor.shouldOpenHeading(isTextView: false, isAccessibilityElement: true, isHeader: true))
    XCTAssertFalse(BakeA11yDescriptor.shouldOpenHeading(isTextView: true, isAccessibilityElement: true, isHeader: true))
    XCTAssertFalse(BakeA11yDescriptor.shouldOpenHeading(isTextView: false, isAccessibilityElement: false, isHeader: true))
    XCTAssertFalse(BakeA11yDescriptor.shouldOpenHeading(isTextView: false, isAccessibilityElement: true, isHeader: false))
  }

  func testGenericRoleClickableAndFallbackLeafRules() {
    let clickableLabeled = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 0, flags: UInt32(BAKE_A11Y_CLICKABLE), label: "Card")
    )
    XCTAssertEqual(clickableLabeled.traits, [.button])
    XCTAssertTrue(clickableLabeled.isAccessibilityElement(in: BakeA11yViewContext()))

    let clickableTestIdOnly = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 0, flags: UInt32(BAKE_A11Y_CLICKABLE), testId: "card-hit")
    )
    XCTAssertTrue(clickableTestIdOnly.isAccessibilityElement(in: BakeA11yViewContext()))

    let clickableNameless = BakeA11yDescriptor(
      input: BakeA11yPropsInput(role: 0, flags: UInt32(BAKE_A11Y_CLICKABLE))
    )
    XCTAssertFalse(clickableNameless.isAccessibilityElement(in: BakeA11yViewContext(isTextView: false)))
    XCTAssertTrue(clickableNameless.isAccessibilityElement(in: BakeA11yViewContext(isTextView: true)))

    let plainContainer = BakeA11yDescriptor(input: BakeA11yPropsInput(role: 0, label: "Box"))
    XCTAssertEqual(plainContainer.traits, [])
    XCTAssertFalse(plainContainer.isAccessibilityElement(in: BakeA11yViewContext()))
  }

  func testCPropsStructDecodingRoundTrip() {
    let labelBytes = Array("저장하기".utf8)
    let valueBytes = Array("50%".utf8)
    let idBytes = Array("save-btn".utf8)

    labelBytes.withUnsafeBufferPointer { lBuf in
      valueBytes.withUnsafeBufferPointer { vBuf in
        idBytes.withUnsafeBufferPointer { iBuf in
          lBuf.baseAddress!.withMemoryRebound(to: CChar.self, capacity: lBuf.count) { lPtr in
            vBuf.baseAddress!.withMemoryRebound(to: CChar.self, capacity: vBuf.count) { vPtr in
              iBuf.baseAddress!.withMemoryRebound(to: CChar.self, capacity: iBuf.count) { iPtr in
                var props = bake_a11y_props()
                props.role = 1
                props.heading_level = 2
                props.flags = UInt32(BAKE_A11Y_CLICKABLE | BAKE_A11Y_DISABLED)
                props.label = lPtr
                props.label_len = lBuf.count
                props.value = vPtr
                props.value_len = vBuf.count
                props.test_id = iPtr
                props.test_id_len = iBuf.count

                let desc = BakeA11yDescriptor(props: props)
                XCTAssertEqual(desc.label, "저장하기")
                XCTAssertEqual(desc.value, "50%")
                XCTAssertEqual(desc.identifier, "save-btn")
                XCTAssertEqual(desc.headingLevel, 2)
                XCTAssertEqual(desc.traits, [.button, .notEnabled])
              }
            }
          }
        }
      }
    }

    let empty = BakeA11yDescriptor(props: bake_a11y_props())
    XCTAssertNil(empty.label)
    XCTAssertNil(empty.value)
    XCTAssertNil(empty.identifier)
    XCTAssertEqual(empty.traits, [])
  }
}
