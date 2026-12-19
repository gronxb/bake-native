#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// A patch can turn a single-line field into a multiline editor without replacing the host handle.
@MainActor
final class BakeHostInput: BakeView, UITextFieldDelegate, UITextViewDelegate {
  private(set) var editor: UIView = UITextField()
  private let placeholder = UILabel()
  private var readOnly = false
  var emit: ((String, String?) -> Void)?
  var font: UIFont? { didSet { styleEditor() } }
  var color: UIColor? { didSet { styleEditor() } }
  var alignment: NSTextAlignment = .natural { didSet { styleEditor() } }
  var insets = UIEdgeInsets.zero { didSet { setNeedsLayout() } }

  override init(frame: CGRect) {
    super.init(frame: frame)
    install(editor)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  private func install(_ next: UIView) {
    let focused = editor.isFirstResponder
    editor.removeFromSuperview()
    editor = next
    editor.backgroundColor = .clear
    addSubview(editor)
    if let field = editor as? UITextField {
      field.delegate = self
      field.addAction(UIAction { [weak self, weak field] _ in
        self?.emit?("change", field?.text)
      }, for: .editingChanged)
    } else if let area = editor as? UITextView {
      area.delegate = self
      area.textContainerInset = .zero
      area.textContainer.lineFragmentPadding = 0
      area.addSubview(placeholder)
    }
    styleEditor()
    setNeedsLayout()
    if focused { editor.becomeFirstResponder() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    editor.frame = bounds.inset(by: insets)
    placeholder.frame = CGRect(origin: .zero, size: placeholder.sizeThatFits(editor.bounds.size))
  }

  private func styleEditor() {
    if let field = editor as? UITextField {
      field.font = font
      field.textColor = color
      field.textAlignment = alignment
    } else if let area = editor as? UITextView {
      area.font = font
      area.textColor = color
      area.textAlignment = alignment
      placeholder.font = font
    }
  }

  func update(_ patch: BakeControlPatch) {
    let multiline = patch.multiline != 0
    if multiline != (editor is UITextView) {
      if multiline { install(UITextView()) } else { install(UITextField()) }
    }
    let value = BakeHostPayloads.string(patch.value_ptr, patch.value_len)
    let hint = BakeHostPayloads.string(patch.placeholder_ptr, patch.placeholder_len)
    let tint = patch.placeholder_argb == 0 ? UIColor.placeholderText : bakeColor(patch.placeholder_argb)
    readOnly = patch.read_only != 0
    if let field = editor as? UITextField {
      field.isEnabled = patch.disabled == 0
      field.isSecureTextEntry = patch.secure != 0
      field.attributedPlaceholder = NSAttributedString(string: hint, attributes: [.foregroundColor: tint])
      if field.text != value { field.text = value }
    } else if let area = editor as? UITextView {
      area.isEditable = patch.disabled == 0 && !readOnly
      area.isSelectable = patch.disabled == 0
      area.isSecureTextEntry = patch.secure != 0
      if area.text != value { area.text = value }
      placeholder.text = hint
      placeholder.textColor = tint
      placeholder.isHidden = !value.isEmpty
      setNeedsLayout()
    }
  }

  func textField(_ field: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
    !readOnly
  }
  func textFieldDidBeginEditing(_ field: UITextField) { emit?("focus", nil) }
  func textFieldDidEndEditing(_ field: UITextField) { emit?("blur", nil) }
  func textFieldShouldReturn(_ field: UITextField) -> Bool {
    emit?("submit", field.text)
    return true
  }
  func textViewDidChange(_ area: UITextView) {
    placeholder.isHidden = !area.text.isEmpty
    emit?("change", area.text)
  }
  func textViewDidBeginEditing(_ area: UITextView) { emit?("focus", nil) }
  func textViewDidEndEditing(_ area: UITextView) { emit?("blur", nil) }
}

@MainActor
final class BakeHostSlider: UISlider {
  var step: Float = 0

  func snap() {
    guard step > 0 else { return }
    value = minimumValue + ((value - minimumValue) / step).rounded() * step
  }
}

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
    if let control = view as? BakeControlContainer, let services {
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
    } else if let leaf = view as? BakeHostLeaf, let services {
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
      field.applyControl(value: BakeHostPayloads.string(patch.value_ptr, patch.value_len),
                         disabled: patch.disabled != 0,
                         placeholderText: BakeHostPayloads.string(patch.placeholder_ptr, patch.placeholder_len),
                         secure: patch.secure != 0)
    case let area as BakeTextArea:
      area.applyControl(value: BakeHostPayloads.string(patch.value_ptr, patch.value_len), disabled: patch.disabled != 0)
    case let input as BakeHostInput: input.update(patch)
    case let container as BakeControlContainer:
      if UInt32(patch.kind) == BAKE_HOST_CONTROL_ACTIVITY_INDICATOR {
        container.applyControl(kind: 6, value: "", checked: false, disabled: patch.disabled != 0, numericValue: 0)
      }
    case let toggle as UISwitch: toggle.setOn(patch.checked != 0, animated: false)
    case let slider as BakeHostSlider:
      slider.minimumValue = Float(patch.min)
      slider.maximumValue = Float(max(patch.min, patch.max))
      slider.step = Float(patch.step)
      slider.value = Float(patch.numeric_value)
      slider.snap()
    case let activity as UIActivityIndicatorView:
      if patch.disabled == 0 { activity.startAnimating() } else { activity.stopAnimating() }
    case let modal as BakeModalView: modal.isHidden = patch.checked == 0
    default: break
    }
  }

  func bind(_ v: UIView, id: UInt, mask: UInt32) {
    let flags = BakeEventFlagDecoder.decodeHandlerMask(mask)
    v.bakeTouchActionMask = flags.touchActionMask
    let send: @MainActor (String, Double, Any?) -> Void = { [weak self] name, value, payload in
      self?.onEvent?(id, name, value, payload)
    }
    if let pressable = v as? BakePressableView {
      if flags.wantsPress { pressable.setPressHandler { send("press", 0, nil) } }
      else { pressable.setPressHandler(nil) }
    }
    if flags.wantsPointer {
      v.bakeSetPointerHandler { name, payload in send(name, 0, payload) }
    } else {
      v.bakeSetPointerHandler(nil)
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
          } else if let slider = control as? BakeHostSlider {
            slider.snap()
            let value = Double(slider.value)
            if flags.wantsSliderInput { send("input", value, String(value)) }
          }
        }, for: .valueChanged)
      }
      if let slider = control as? BakeHostSlider {
        let commitID = UIAction.Identifier("BakeHost.commit")
        let end: UIControl.Event = [.touchUpInside, .touchUpOutside, .touchCancel]
        slider.removeAction(identifiedBy: commitID, for: end)
        if flags.wantsChange {
          slider.addAction(UIAction(identifier: commitID) { [weak slider] _ in
            guard let slider else { return }
            slider.snap()
            let value = Double(slider.value)
            send("change", value, String(value))
          }, for: end)
        }
      }
    }
    switch v {
    case let list as BakeCollectionList:
      list.onScrollOffset = { [weak self] _, offset in self?.onScrollOffset?(id, offset) }
      list.onContentSize = { [weak self] _, size in self?.onListContentSize?(id, size) }
      list.onSlotLayout = { [weak self] slot, row, point in self?.onSlotLayout?(id, slot, row, point) }
      guard flags.wantsScroll else {
        list.setBindHandlers(onBind: nil, onUnbind: nil)
        return
      }
      let unbind: @MainActor (Int) -> Void = { send("unbind", Double($0), nil) }
      let scroll: @MainActor (BakeListScrollEvent) -> Void = { e in
        send("scroll", Double(e.y), ["x": e.x, "y": e.y, "contentWidth": e.contentWidth,
                                     "contentHeight": e.contentHeight, "viewportWidth": e.viewportWidth,
                                     "viewportHeight": e.viewportHeight, "isAtEnd": e.isAtEnd] as [String: Any])
      }
      list.setBindHandlers(onBind: { index, row in
        send("bind", BakeEventFlagDecoder.packListBindPayload(slotIdx: index, position: row), nil)
      }, onUnbind: flags.isListBindOnly ? nil : unbind, onScroll: flags.isListBindOnly ? nil : scroll)
    case let scroll as BakeScrollView:
      scroll.setScrollHandler { [weak self] point, _ in
        self?.onScrollOffset?(id, point)
        if flags.wantsScroll { send("scroll", Double(point.y), ["x": point.x, "y": point.y]) }
      }
    case let input as BakeHostInput:
      input.emit = { name, text in send(name, 0, text) }
    case let image as BakeImageView:
      if flags.wantsLoad {
        image.setLoadHandlers(onLoad: { send("load", 0, nil) }, onError: { send("error", 0, $0) })
      } else { image.setLoadHandlers(onLoad: nil, onError: nil) }
    case let custom as BakeNativeCustomView:
      custom.onCustomEvent = { name, json in send(name, 0, json) }
    case let modal as BakeModalView:
      if flags.wantsDismiss { modal.onDismiss = { send("dismiss", 0, nil) } }
      else { modal.onDismiss = nil }
    default: break
    }
  }
}
#endif
