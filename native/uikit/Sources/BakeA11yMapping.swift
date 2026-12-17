import CBakeNativeRust
import Foundation

/// Platform-independent accessibility trait bitmask produced from `bake_a11y_props`.
/// Translated to `UIAccessibilityTraits` by `BakeUIKitHostA11y` on UIKit hosts.
struct BakeA11yTraitFlags: OptionSet, Hashable, Sendable {
  let rawValue: UInt32

  static let button = BakeA11yTraitFlags(rawValue: 1 << 0)
  static let link = BakeA11yTraitFlags(rawValue: 1 << 1)
  static let staticText = BakeA11yTraitFlags(rawValue: 1 << 2)
  static let header = BakeA11yTraitFlags(rawValue: 1 << 3)
  static let image = BakeA11yTraitFlags(rawValue: 1 << 4)
  static let selected = BakeA11yTraitFlags(rawValue: 1 << 5)
  static let adjustable = BakeA11yTraitFlags(rawValue: 1 << 6)
  static let updatesFrequently = BakeA11yTraitFlags(rawValue: 1 << 7)
  static let notEnabled = BakeA11yTraitFlags(rawValue: 1 << 8)
}

/// Platform-independent container semantics for VoiceOver / assistive technologies.
enum BakeA11yContainerKind: Equatable, Sendable {
  case none
  case semanticGroup
}

/// Pure view-hierarchy facts needed to decide whether an element is a leaf accessibility element.
struct BakeA11yViewContext: Equatable, Sendable {
  var isTextView: Bool
  var hasSubviews: Bool
  var hasAccessibleButtonChild: Bool

  init(
    isTextView: Bool = false,
    hasSubviews: Bool = false,
    hasAccessibleButtonChild: Bool = false
  ) {
    self.isTextView = isTextView
    self.hasSubviews = hasSubviews
    self.hasAccessibleButtonChild = hasAccessibleButtonChild
  }
}

/// Decoded, value-typed accessibility input mirrored from `bake_a11y_props`.
struct BakeA11yPropsInput: Equatable, Sendable {
  var role: UInt8
  var headingLevel: UInt8
  var flags: UInt32
  var label: String
  var value: String
  var testId: String

  init(
    role: UInt8 = 0,
    headingLevel: UInt8 = 0,
    flags: UInt32 = 0,
    label: String = "",
    value: String = "",
    testId: String = ""
  ) {
    self.role = role
    self.headingLevel = headingLevel
    self.flags = flags
    self.label = label
    self.value = value
    self.testId = testId
  }

  init(props: bake_a11y_props) {
    self.role = props.role
    self.headingLevel = props.heading_level
    self.flags = props.flags
    self.label = BakeCStringWriter.decodeUTF8(props.label, length: props.label_len)
    self.value = BakeCStringWriter.decodeUTF8(props.value, length: props.value_len)
    self.testId = BakeCStringWriter.decodeUTF8(props.test_id, length: props.test_id_len)
  }
}

/// Platform-independent accessibility mapping derived from `bake_a11y_props`.
struct BakeA11yDescriptor: Equatable, Sendable {
  let role: UInt8
  let headingLevel: UInt8
  let traits: BakeA11yTraitFlags
  let identifier: String?
  let label: String?
  let value: String?
  let accessibilityElementsHidden: Bool
  let accessibilityViewIsModal: Bool
  let containerKind: BakeA11yContainerKind
  let overrideNativeControlTraits: Bool
  let isClickable: Bool
  let isDisabled: Bool
  let isChecked: Bool
  let isSelected: Bool
  let isExpanded: Bool
  let hasExpanded: Bool
  let isHeading: Bool
  let isCheckable: Bool

  init(props: bake_a11y_props) {
    self.init(input: BakeA11yPropsInput(props: props))
  }

  init(input: BakeA11yPropsInput) {
    let flags = input.flags
    let isHidden = (flags & UInt32(BAKE_A11Y_HIDDEN)) != 0
    let isDisabled = (flags & UInt32(BAKE_A11Y_DISABLED)) != 0
    let isChecked = (flags & UInt32(BAKE_A11Y_CHECKED)) != 0
    let isSelected = (flags & UInt32(BAKE_A11Y_SELECTED)) != 0
    let isExpanded = (flags & UInt32(BAKE_A11Y_EXPANDED)) != 0
    let isModal = (flags & UInt32(BAKE_A11Y_MODAL)) != 0
    let isClickable = (flags & UInt32(BAKE_A11Y_CLICKABLE)) != 0
    let isHeading = (flags & UInt32(BAKE_A11Y_HEADING)) != 0
    let isCheckable = (flags & UInt32(BAKE_A11Y_CHECKABLE)) != 0
    let hasExpanded = (flags & UInt32(BAKE_A11Y_HAS_EXPANDED)) != 0

    var traits: BakeA11yTraitFlags = []
    var computedValue: String?

    switch input.role {
    case 1, 11, 22, 57, 58, 59, 60: // Button, ComboBox, Tab, Date, Time, DateTime, Color
      traits.insert(.button)
    case 2: // Link
      traits.insert(.link)
    case 3: // Text
      traits.insert(.staticText)
    case 4: // Heading
      traits.insert(.header)
    case 5: // Image
      traits.insert(.image)
    case 6: // TextField
      break
    case 7: // CheckBox: no .button trait; UIKit has none for a checkbox, so the value names it
      if isChecked { traits.insert(.selected) }
      computedValue = isChecked ? "checkbox, checked" : "checkbox, unchecked"
    case 8: // Switch
      traits.insert(.button)
      computedValue = isChecked ? "1" : "0"
    case 9: // Radio: no .button trait
      if isChecked { traits.insert(.selected) }
      computedValue = isChecked ? "radio button, checked" : "radio button, unchecked"
    case 10: // Slider
      traits.insert(.adjustable)
    case 12: // ProgressIndicator
      traits.insert(.updatesFrequently)
    case 26, 48, 49: // MenuItem, MenuItemCheckBox, MenuItemRadio: a menu item, checked or not
      if isCheckable || input.role != 26 {
        if isChecked { traits.insert(.selected) }
        computedValue = isChecked ? "menu item, checked" : "menu item, unchecked"
      } else {
        computedValue = "menu item"
      }
    default:
      if isClickable {
        traits.insert(.button)
      }
    }

    if isHeading && input.role != 4 {
      traits.insert(.header)
    }
    if isSelected {
      traits.insert(.selected)
    }
    if isDisabled {
      traits.insert(.notEnabled)
    }
    if hasExpanded && computedValue == nil {
      computedValue = isExpanded ? "expanded" : "collapsed"
    }

    self.role = input.role
    self.headingLevel = input.headingLevel
    self.traits = traits
    self.identifier = input.testId.isEmpty ? nil : input.testId
    self.label = input.label.isEmpty ? nil : input.label
    self.value = computedValue ?? (input.value.isEmpty ? nil : input.value)
    self.accessibilityElementsHidden = isHidden
    self.accessibilityViewIsModal = isModal
    // A dialog is a group VoiceOver names as it enters it (the dialog's accessible name).
    self.containerKind = (input.role == 15 || input.role == 16) ? .semanticGroup : .none
    self.overrideNativeControlTraits = (input.role == 7 || input.role == 9)
    self.isClickable = isClickable
    self.isDisabled = isDisabled
    self.isChecked = isChecked
    self.isSelected = isSelected
    self.isExpanded = isExpanded
    self.hasExpanded = hasExpanded
    self.isHeading = isHeading
    self.isCheckable = isCheckable
  }

  /// Resolves the `accessibilityIdentifier` for the host view itself (`BakeControlContainer`
  /// delegates identifier ownership to its internal control applicator).
  func hostViewIdentifier(isControlContainer: Bool) -> String? {
    isControlContainer ? nil : identifier
  }

  /// Resolves whether the view should be exposed as a leaf accessibility element.
  func isAccessibilityElement(in context: BakeA11yViewContext) -> Bool {
    switch role {
    case 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 22, 26, 48, 49:
      return true
    case 3: // Text / Label: leaf only for text views or empty containers (never hide child controls inside <label>)
      return context.isTextView || !context.hasSubviews
    case 4: // Heading: leaf unless it wraps an interactive button (e.g. Accordion trigger)
      return !context.hasAccessibleButtonChild
    case 0: // Generic: leaf if clickable with a label/testId, or plain text view
      return (isClickable && (label != nil || identifier != nil)) || context.isTextView
    default:
      return false
    }
  }

  /// A heading around a button is a container: its name belongs to the button, not the heading.
  func resolvedLabel(isAccessibilityElement: Bool) -> String? {
    if role == 4 && !isAccessibilityElement {
      return nil
    }
    return label
  }

  /// Whether promoting this view to a leaf button requires opening a parent heading container.
  func shouldOpenParentHeading(isAccessibilityElement: Bool) -> Bool {
    isAccessibilityElement && traits.contains(.button)
  }

  /// Whether a parent view currently acting as a leaf heading should be opened into a container.
  static func shouldOpenHeading(
    isTextView: Bool,
    isAccessibilityElement: Bool,
    isHeader: Bool
  ) -> Bool {
    !isTextView && isAccessibilityElement && isHeader
  }
}
