#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// The date and time inputs carry local calendar components, with no UTC offset.
/// Use the same fixed zone on both sides to avoid daylight-saving gaps.
@MainActor
enum BakeHostPicker {
  static func create(_ type: UInt32) -> UIControl {
    if type == BAKE_CUSTOM_TYPE_COLOR {
      let well = UIColorWell()
      well.supportsAlpha = false
      return well
    }
    let date = UIDatePicker()
    date.datePickerMode = type == BAKE_CUSTOM_TYPE_DATE ? .date : type == BAKE_CUSTOM_TYPE_TIME ? .time : .dateAndTime
    date.preferredDatePickerStyle = .compact
    date.timeZone = TimeZone(secondsFromGMT: 0)
    return date
  }

  private static func formatter(_ picker: UIDatePicker) -> DateFormatter {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.calendar = Calendar(identifier: .gregorian)
    format.timeZone = TimeZone(secondsFromGMT: 0)
    switch picker.datePickerMode {
    case .date: format.dateFormat = "yyyy-MM-dd"
    case .time: format.dateFormat = "HH:mm"
    default: format.dateFormat = "yyyy-MM-dd'T'HH:mm"
    }
    return format
  }

  static func apply(_ value: String, to control: UIView) {
    if let well = control as? UIColorWell {
      well.selectedColor = BakeResourceLoader.parseCssColor(value) ?? .black
    } else if let picker = control as? UIDatePicker {
      let format = formatter(picker)
      if value.filter({ $0 == ":" }).count == 2 {
        format.dateFormat = (format.dateFormat ?? "") + (value.contains(".") ? ":ss.SSS" : ":ss")
      }
      if let date = format.date(from: value) { picker.setDate(date, animated: false) }
    }
  }

  static func value(_ control: UIControl) -> String? {
    if let picker = control as? UIDatePicker {
      return formatter(picker).string(from: picker.date)
    }
    guard let color = (control as? UIColorWell)?.selectedColor else { return nil }
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    guard color.getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
    return "#" + [r, g, b].map { String(format: "%02x", Int((min(1, max(0, $0)) * 255).rounded())) }.joined()
  }
}

extension BakeNativeUIKitHost {
  func applyControl(_ patch: BakeControlPatch, to view: UIView) {
    if let control = view as? BakeControlContainer {
      let kind: UInt8
      if let subtype = controlSubtypes.object(forKey: control) {
        kind = subtype.uint8Value
      } else {
        switch UInt32(patch.kind) {
        case BAKE_HOST_CONTROL_SWITCH: kind = 1
        case BAKE_HOST_CONTROL_SLIDER: kind = 3
        case BAKE_HOST_CONTROL_ACTIVITY_INDICATOR: kind = 6
        default:
          services.queueControl(control, patch: patch)
          return
        }
      }
      control.applyControl(kind: kind, value: BakeHostPayloads.string(patch.value_ptr, patch.value_len),
                           checked: patch.checked != 0, disabled: patch.disabled != 0, numericValue: patch.numeric_value)
    } else if let leaf = view as? BakeHostLeaf {
      let kind = patch.multiline != 0 ? BAKE_VIEW_KIND_TEXTAREA : BAKE_VIEW_KIND_INPUT
      Self.control(leaf.mount(kind, using: services), patch)
    } else {
      Self.control(view, patch)
    }
  }

  static func control(_ v: UIView, _ patch: BakeControlPatch) {
    (v as? UIControl)?.isEnabled = patch.disabled == 0 && patch.read_only == 0
    switch v {
    case is UIDatePicker, is UIColorWell:
      BakeHostPicker.apply(BakeHostPayloads.string(patch.value_ptr, patch.value_len), to: v)
    case let field as BakeTextInput:
      field.applyPlaceholderColor(patch.placeholder_argb)
      field.applyControl(value: BakeHostPayloads.string(patch.value_ptr, patch.value_len),
                         disabled: patch.disabled != 0,
                         placeholderText: BakeHostPayloads.string(patch.placeholder_ptr, patch.placeholder_len),
                         secure: patch.secure != 0)
    case let area as BakeTextArea:
      area.applyPlaceholderColor(patch.placeholder_argb)
      area.applyControl(value: BakeHostPayloads.string(patch.value_ptr, patch.value_len),
                        disabled: patch.disabled != 0,
                        placeholderText: BakeHostPayloads.string(patch.placeholder_ptr, patch.placeholder_len))
    case let toggle as UISwitch: toggle.setOn(patch.checked != 0, animated: false)
    case let activity as UIActivityIndicatorView:
      if patch.disabled == 0 { activity.startAnimating() } else { activity.stopAnimating() }
    case let modal as BakeModalView: modal.isHidden = patch.checked == 0
    default: break
    }
  }

  func bind(_ v: UIView, id: UInt64, mask: UInt32) {
    let flags = BakeEventFlagDecoder.decodeHandlerMask(mask)
    v.bakeTouchActionMask = flags.touchActionMask
    let send: @MainActor (String, Double, Any?) -> Void = { [weak self] name, value, payload in
      self?.onEvent?(id, name, value, payload)
    }
    if let control = v as? UIControl {
      let actionID = UIAction.Identifier("BakeHost.value")
      control.removeAction(identifiedBy: actionID, for: .valueChanged)
      if flags.wantsChange || flags.wantsSliderInput || flags.wantsPress {
        control.addAction(UIAction(identifier: actionID) { [weak control] _ in
          if let toggle = control as? UISwitch {
            let checked = toggle.isOn
            let value: Double = checked ? 1 : 0
            if flags.wantsPress { send("press", value, ["checked": checked]) }
            if flags.wantsInput { send("input", value, String(checked)) }
            if flags.wantsChange { send("change", value, String(checked)) }
          } else if let control, let value = BakeHostPicker.value(control) {
            if flags.wantsInput { send("input", 0, value) }
            if flags.wantsChange { send("change", 0, value) }
          }
        }, for: .valueChanged)
      }
    }
    if let custom = v as? BakeNativeCustomView {
      custom.onCustomEvent = { name, json in send(name, 0, json) }
    }
  }
}
#endif
