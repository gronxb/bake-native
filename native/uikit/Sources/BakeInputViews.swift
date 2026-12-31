#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// A text field's content-box insets from set_text's meta.
func bakeTextMetaInsets(_ meta: bake_text_meta) -> UIEdgeInsets {
  BakeTextLayoutLogic.textMetaEdgeInsets(meta).uiEdgeInsets
}

/// A text field's `text-align` (and `direction` for the start side).
func bakeFieldAlignment(_ meta: bake_text_meta) -> NSTextAlignment {
  BakeTextLayoutLogic.fieldAlignment(textAlign: meta.text_align, direction: meta.direction).nsTextAlignment
}

// MARK: - BakeTextInput

extension NSAttributedString.Key {
  /// The `direction` of a field, in its placeholder. It draws nothing itself.
  fileprivate static let bakeFieldDirection = NSAttributedString.Key("bakeFieldDirection")
}

@MainActor
final class BakeTextInput: UITextField, UITextFieldDelegate, BakeFramedView {
  var fonts = BakeRootFonts.unopened
  let textEditing = BakeTextEditing()
  private var onChangeHandler: (@MainActor (String) -> Void)?
  private var onFocusHandler: (@MainActor () -> Void)?
  private var onBlurHandler: (@MainActor () -> Void)?
  private var onSubmitHandler: (@MainActor (String) -> Void)?
  private var valueAtFocus: String = ""
  private var isReadOnly: Bool = false
  private var maxLength: Int?
  private var lastCornerRadius: CGFloat = 0
  private var explicitA11yLabel: String?
  private var suppressTextChange: Bool = false
  private var placeholderTextRaw: String?
  private var placeholderColorArgb: UInt32 = 0
  internal var fontVariantNumeric: UInt8 = 0
  private var lastTextMeta: bake_text_meta?
  private var fieldFont = BakeFieldFont()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    delegate = self
    borderStyle = .none
    backgroundColor = .clear
    returnKeyType = .done
    addAction(UIAction { [weak self] _ in
      guard let self, !self.suppressTextChange else { return }
      self.textEditing.didChange(self, value: self.text ?? "")
    }, for: .editingChanged)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func becomeFirstResponder() -> Bool {
    keyboardAppearance = bakeKeyboardAppearance(for: self)
    return super.becomeFirstResponder()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = lastCornerRadius
    bakeLayoutEffectsHostLayer(of: self)
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if superview == nil {
      bakeDetachOuterRing(of: self)
    } else {
      bakeLayoutEffectsHostLayer(of: self)
    }
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layer.cornerRadius = lastCornerRadius
    bakeLayoutEffectsHostLayer(of: self)
  }

  func applyEffectsBitmap(
    padLeft: CGFloat,
    padTop: CGFloat,
    padRight _: CGFloat,
    padBottom _: CGFloat,
    widthPx: Int,
    heightPx: Int,
    rgba: UnsafePointer<UInt8>,
    rgbaLen: Int,
    scale: CGFloat
  ) {
    _ = bakeApplySuperlayerEffectsBitmap(
      to: self,
      padLeft: padLeft,
      padTop: padTop,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale
    )
  }

  func clearEffectsBitmap() {
    _ = bakeClearSuperlayerEffectsBitmap(of: self)
  }

  func applyVisual(_ visual: bake_applied_visual) {
    bakeApplyLayers(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = lastCornerRadius
  }

  func applyA11yLabel(_ label: String?) {
    explicitA11yLabel = (label?.isEmpty == false) ? label : nil
    accessibilityLabel = explicitA11yLabel ?? placeholder
  }

  /// The core's error message while the field is invalid (BakeFieldError).
  var a11yError: String?
  override var accessibilityValue: String? {
    get { BakeFieldError.exposed(text: text ?? "", error: a11yError, value: super.accessibilityValue).value }
    set { super.accessibilityValue = newValue }
  }
  override var accessibilityHint: String? {
    get { BakeFieldError.exposed(text: text ?? "", error: a11yError, value: nil).hint ?? super.accessibilityHint }
    set { super.accessibilityHint = newValue }
  }

  /// The field's content box: its text, placeholder and caret are laid out there, after the
  /// border and the padding, as Chromium draws them.
  private var contentInsets = UIEdgeInsets.zero

  private func syncPlaceholderAppearance() {
    guard let text = placeholderTextRaw else {
      attributedPlaceholder = nil
      placeholder = nil
      return
    }
    // `drawPlaceholder(in:)` reads the direction, and UIKit calls it again only for another string.
    var attrs: [NSAttributedString.Key: Any] = [
      .foregroundColor: bakeColor(placeholderColorArgb),
      .bakeFieldDirection: lastTextMeta?.direction ?? 0,
    ]
    if let f = font {
      attrs[.font] = f
    }
    attributedPlaceholder = NSAttributedString(string: text, attributes: attrs)
  }

  /// The core names the color of every placeholder; 0 is transparent.
  func applyPlaceholderColor(_ argb: UInt32) {
    if placeholderTextRaw == nil, let cur = placeholder {
      placeholderTextRaw = cur
    }
    guard placeholderColorArgb != argb else { return }
    placeholderColorArgb = argb
    syncPlaceholderAppearance()
  }

  internal func applyFontVariantNumeric(_ bits: UInt8) {
    let numericBits = bits & BakeFontVariantNumeric.supportedMask
    guard fontVariantNumeric != numericBits else { return }
    fontVariantNumeric = numericBits
    syncFont()
  }

  /// The `font-family` list of the style, for the value and the placeholder.
  func applyFontFamily(_ families: String, synthesis: UInt8) {
    if fieldFont.use(families: families, synthesis: synthesis) { syncFont() }
  }

  private func syncFont() {
    if let size = lastTextMeta.map({ CGFloat($0.font_size) }) ?? font?.pointSize {
      font = fieldFont.font(
        fonts: fonts, size: size, weight: lastTextMeta?.weight ?? 400, italic: (lastTextMeta?.italic ?? 0) != 0,
        numeric: fontVariantNumeric
      )
    }
    if placeholderTextRaw == nil, let cur = placeholder {
      placeholderTextRaw = cur
    }
    syncPlaceholderAppearance()
  }

  /// The field's text style and content-box insets from the core (set_text's meta).
  func applyTextStyle(_ meta: bake_text_meta) {
    lastTextMeta = meta
    syncFont()
    textColor = bakeColor(meta.argb)
    // Transparent fields can delegate the visible caret to custom input slots.
    tintColor = meta.argb >> 24 == 0 ? .clear : nil
    textAlignment = bakeFieldAlignment(meta)
    let insets = bakeTextMetaInsets(meta)
    if insets != contentInsets {
      contentInsets = insets
      setNeedsLayout()
    }
  }

  override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }
  override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }
  override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }

  /// UIKit ends a placeholder that is too wide with "…". When the system has an accessibility text size, it draws one
  /// that is too wide or too high smaller. CSS keeps its size: the label that draws here ends at the content box.
  override func drawPlaceholder(in rect: CGRect) {
    guard let text = attributedPlaceholder,
          let origin = BakeTextLayoutLogic.tooLargePlaceholderOrigin(
            text.size(), in: rect, textAlign: lastTextMeta?.text_align ?? 0, direction: lastTextMeta?.direction ?? 0,
            scale: traitCollection.displayScale
          )
    else { return super.drawPlaceholder(in: rect) }
    text.draw(at: origin)
  }

  private func applyProgrammaticText(_ value: String) {
    guard (text ?? "") != value else { return }
    suppressTextChange = true
    // Ends an open syllable. The app's value does it, not the user: no input and no compositionend (#771).
    if markedTextRange != nil {
      unmarkText()
    }
    text = value
    suppressTextChange = false
    textEditing.reset(value: value)
  }

  /// The core's control patch always has the placeholder, empty when the app has none. It names a field without a label.
  private func applyPlaceholder(_ text: String) {
    guard (placeholderTextRaw ?? "") != text else { return }
    placeholderTextRaw = text.isEmpty ? nil : text
    syncPlaceholderAppearance()
    if explicitA11yLabel == nil { accessibilityLabel = placeholderTextRaw }
  }

  func applyControl(value: String, disabled: Bool, placeholderText: String? = nil, secure: Bool? = nil) {
    isEnabled = !disabled
    if let placeholderText { applyPlaceholder(placeholderText) }
    if let secure {
      isSecureTextEntry = secure
    }
    applyProgrammaticText(value)
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if let val = obj["value"] as? String {
      applyProgrammaticText(val)
    }
    if let ro = obj["readOnly"] as? Bool {
      isReadOnly = ro
    }
    if let ml = obj["maxLength"] as? Int {
      maxLength = ml > 0 ? ml : nil
    } else if let ml = obj["maxLength"] as? Double {
      maxLength = ml > 0 ? Int(ml) : nil
    }
    BakeInputTraits(object: obj).apply(to: self, defaultReturnKey: .done)
  }

  func setHandlers(
    onChange: (@MainActor (String) -> Void)?,
    onFocus: (@MainActor () -> Void)?,
    onBlur: (@MainActor () -> Void)?,
    onSubmit: (@MainActor (String) -> Void)?
  ) {
    onChangeHandler = onChange
    onFocusHandler = onFocus
    onBlurHandler = onBlur
    onSubmitHandler = onSubmit
  }

  override func insertText(_ text: String) {
    if isReadOnly { return }
    if text == "\n" {
      _ = handleReturnKey()
      return
    }
    textEditing.run(.insertText, text, composing: markedTextRange != nil) {
      super.insertText(text)
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func deleteBackward() {
    if isReadOnly { return }
    // Safari reports the key, but no beforeinput when there is no text to delete.
    textEditing.run(.deleteBackward, "", composing: markedTextRange != nil, beforeInput: hasText) {
      super.deleteBackward()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    if isReadOnly { return }
    textEditing.run(.none, markedText ?? "", composing: true) {
      super.setMarkedText(markedText, selectedRange: selectedRange)
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func unmarkText() {
    let wasMarked = markedTextRange != nil
    let committed = markedTextRange.flatMap { text(in: $0) }
    super.unmarkText()
    if wasMarked, !suppressTextChange {
      textEditing.didUnmark(self, value: self.text ?? "", committed: committed)
    }
  }

  func textField(
    _ textField: UITextField,
    shouldChangeCharactersIn range: NSRange,
    replacementString string: String
  ) -> Bool {
    if isReadOnly { return false }
    if suppressTextChange { return true }
    let currentStr = textField.text ?? ""
    if let maxLength, markedTextRange == nil,
       currentStr.utf16.count - range.length + string.utf16.count > maxLength
    {
      return false
    }
    let nsCurrent = currentStr as NSString
    let safeLoc = min(range.location, nsCurrent.length)
    let safeLen = min(range.length, max(0, nsCurrent.length - safeLoc))
    let removed = nsCurrent.substring(with: NSRange(location: safeLoc, length: safeLen))
    return textEditing.shouldChange(
      string.isEmpty ? .deleteBackward : .insertText,
      data: string,
      composing: markedTextRange != nil,
      changesText: removed != string
    )
  }

  /// The field whose focus event runs. UIKit is still inside `becomeFirstResponder` then.
  private static weak var inFocusEvent: BakeTextInput?

  /// Call before `view` leaves the window. When the focus event of a field takes the field out, UIKit ends
  /// its focus without `textFieldDidEndEditing`, and the app never hears the blur (#784). A resign while the
  /// field is still in the window does tell. At any other time UIKit tells by itself, also for a text area.
  static func endFocusEvent(in view: UIView) {
    guard let field = inFocusEvent, field.isFirstResponder, field.isDescendant(of: view) else { return }
    field.resignFirstResponder()
  }

  func textFieldDidBeginEditing(_ textField: UITextField) {
    let outer = Self.inFocusEvent
    Self.inFocusEvent = self
    defer { Self.inFocusEvent = outer }
    let current = textField.text ?? ""
    valueAtFocus = current
    textEditing.reset(value: current)
    onFocusHandler?()
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    let current = textField.text ?? ""
    if current != valueAtFocus {
      valueAtFocus = current
      onChangeHandler?(current)
    }
    onBlurHandler?()
  }

  private var lastReturnTime: CFTimeInterval = 0

  private func handleReturnKey() -> Bool {
    let now = CACurrentMediaTime()
    guard now - lastReturnTime > 0.05 else { return false }
    lastReturnTime = now
    var allowed = false
    textEditing.run(.submit, "", composing: markedTextRange != nil, beforeInput: false) {
      allowed = true
      let current = text ?? ""
      onSubmitHandler?(current)
      if current != valueAtFocus {
        valueAtFocus = current
        onChangeHandler?(current)
      }
      resignFirstResponder()
    }
    return allowed
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if markedTextRange == nil {
      for press in presses {
        if let key = press.key,
           key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter {
          _ = handleReturnKey()
          return
        }
      }
    }
    super.pressesBegan(presses, with: event)
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    handleReturnKey()
  }
}
#endif
