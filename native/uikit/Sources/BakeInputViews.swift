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

@MainActor
final class BakeTextInput: UITextField, UITextFieldDelegate, BakeFramedView {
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
  private var placeholderColorArgb: UInt32?
  internal var fontVariantNumeric: UInt8 = 0
  private var lastTextMeta: bake_text_meta?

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

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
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
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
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
    scale: CGFloat,
    suppressChildren _: Bool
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
    applyCommonVisual(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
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
    if let argb = placeholderColorArgb {
      var attrs: [NSAttributedString.Key: Any] = [
        .foregroundColor: bakeColor(argb),
      ]
      if let f = font {
        attrs[.font] = f
      }
      attributedPlaceholder = NSAttributedString(string: text, attributes: attrs)
    } else {
      attributedPlaceholder = nil
      placeholder = text
    }
  }

  func applyPlaceholderColor(_ argb: UInt32?) {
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
    if let meta = lastTextMeta {
      font = bakeFont(
        size: CGFloat(meta.font_size),
        weight: meta.weight,
        italic: meta.italic != 0,
        fontVariantNumeric: numericBits
      )
    } else if let curFont = font {
      font = bakeFont(
        size: curFont.pointSize,
        weight: 400,
        italic: false,
        fontVariantNumeric: numericBits
      )
    }
    if placeholderColorArgb != nil {
      if placeholderTextRaw == nil, let cur = placeholder {
        placeholderTextRaw = cur
      }
      syncPlaceholderAppearance()
    }
  }

  /// The field's text style and content-box insets from the core (set_text's meta).
  func applyTextStyle(_ meta: bake_text_meta) {
    lastTextMeta = meta
    font = bakeFont(
      size: CGFloat(meta.font_size),
      weight: meta.weight,
      italic: meta.italic != 0,
      fontVariantNumeric: fontVariantNumeric
    )
    if placeholderColorArgb != nil {
      if placeholderTextRaw == nil, let cur = placeholder {
        placeholderTextRaw = cur
      }
      syncPlaceholderAppearance()
    }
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

  private func applyProgrammaticText(_ value: String) {
    guard (text ?? "") != value else { return }
    if markedTextRange != nil {
      unmarkText()
    }
    suppressTextChange = true
    text = value
    suppressTextChange = false
    textEditing.reset(value: value)
  }

  func applyControl(value: String, disabled: Bool, placeholderText: String? = nil, secure: Bool? = nil) {
    isEnabled = !disabled
    if let placeholderText {
      placeholderTextRaw = placeholderText
      syncPlaceholderAppearance()
      if explicitA11yLabel == nil { accessibilityLabel = placeholderText }
    }
    if let secure {
      isSecureTextEntry = secure
    }
    applyProgrammaticText(value)
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if let ph = obj["placeholder"] as? String {
      placeholderTextRaw = ph
      syncPlaceholderAppearance()
      if explicitA11yLabel == nil { accessibilityLabel = ph }
    }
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
    if wasMarked {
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

  func textFieldDidBeginEditing(_ textField: UITextField) {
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

// MARK: - BakeTextArea

@MainActor
final class BakeTextArea: UITextView, UITextViewDelegate, BakeFramedView {
  let textEditing = BakeTextEditing()
  private var onChangeHandler: (@MainActor (String) -> Void)?
  private var onFocusHandler: (@MainActor () -> Void)?
  private var onBlurHandler: (@MainActor () -> Void)?
  private let placeholderLabel = UILabel()
  private var placeholderColorArgb: UInt32?
  internal var fontVariantNumeric: UInt8 = 0
  private var lastTextMeta: bake_text_meta?
  private var valueAtFocus: String = ""
  private var isReadOnly: Bool = false
  private var maxLength: Int?
  private var lastCornerRadius: CGFloat = 0
  private var explicitA11yLabel: String?
  private var suppressTextChange: Bool = false

  override init(frame: CGRect, textContainer: NSTextContainer?) {
    super.init(frame: frame, textContainer: textContainer)
    delegate = self
    backgroundColor = .clear
    font = UIFont.systemFont(ofSize: 15)

    placeholderLabel.textColor = .placeholderText
    placeholderLabel.font = font
    placeholderLabel.numberOfLines = 0
    placeholderLabel.isUserInteractionEnabled = false
    placeholderLabel.isHidden = true
    addSubview(placeholderLabel)
  }

  convenience init() {
    self.init(frame: .zero, textContainer: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
    bakePlaceBoxDecorations(of: self)  // fixed while the text scrolls
    let inset = textContainerInset
    let pad = textContainer.lineFragmentPadding
    let w = max(0, bounds.width - inset.left - inset.right - pad * 2)
    let sz = placeholderLabel.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude))
    placeholderLabel.frame = CGRect(x: inset.left + pad, y: inset.top, width: w, height: sz.height)
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyA11yLabel(_ label: String?) {
    explicitA11yLabel = (label?.isEmpty == false) ? label : nil
    accessibilityLabel = explicitA11yLabel ?? placeholderLabel.text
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

  var effectivePlaceholderColor: UIColor { placeholderLabel.textColor }
  var effectivePlaceholderFont: UIFont? { placeholderLabel.font }

  func applyPlaceholderColor(_ argb: UInt32?) {
    guard placeholderColorArgb != argb else { return }
    placeholderColorArgb = argb
    placeholderLabel.textColor = argb.map { bakeColor($0) } ?? .placeholderText
  }

  internal func applyFontVariantNumeric(_ bits: UInt8) {
    let numericBits = bits & BakeFontVariantNumeric.supportedMask
    guard fontVariantNumeric != numericBits else { return }
    fontVariantNumeric = numericBits
    let updatedFont: UIFont
    if let meta = lastTextMeta {
      updatedFont = bakeFont(
        size: CGFloat(meta.font_size),
        weight: meta.weight,
        italic: meta.italic != 0,
        fontVariantNumeric: numericBits
      )
    } else {
      updatedFont = bakeFont(
        size: font?.pointSize ?? 15,
        weight: 400,
        italic: false,
        fontVariantNumeric: numericBits
      )
    }
    font = updatedFont
    placeholderLabel.font = updatedFont
    setNeedsLayout()
  }

  /// The field's text style and content-box insets from the core (set_text's meta): the text,
  /// placeholder and caret start at the content box's edge, as Chromium's do.
  func applyTextStyle(_ meta: bake_text_meta) {
    lastTextMeta = meta
    let f = bakeFont(
      size: CGFloat(meta.font_size),
      weight: meta.weight,
      italic: meta.italic != 0,
      fontVariantNumeric: fontVariantNumeric
    )
    font = f
    placeholderLabel.font = f
    textColor = bakeColor(meta.argb)
    // Transparent fields can delegate the visible caret to custom input slots.
    tintColor = meta.argb >> 24 == 0 ? .clear : nil
    textAlignment = bakeFieldAlignment(meta)
    placeholderLabel.textAlignment = textAlignment
    textContainer.lineFragmentPadding = 0
    let insets = bakeTextMetaInsets(meta)
    if insets != textContainerInset {
      textContainerInset = insets
      setNeedsLayout()
    }
  }

  private func syncPlaceholderVisibility() {
    let hasPlaceholder = !(placeholderLabel.text ?? "").isEmpty
    placeholderLabel.isHidden = !hasPlaceholder || !(text ?? "").isEmpty
  }

  private func applyProgrammaticText(_ value: String) {
    guard (text ?? "") != value else { return }
    if markedTextRange != nil {
      unmarkText()
    }
    suppressTextChange = true
    text = value
    suppressTextChange = false
    textEditing.reset(value: value)
    syncPlaceholderVisibility()
  }

  func applyControl(value: String, disabled: Bool) {
    isEditable = !disabled && !isReadOnly
    isSelectable = !disabled
    applyProgrammaticText(value)
    syncPlaceholderVisibility()
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if let ph = obj["placeholder"] as? String {
      placeholderLabel.text = ph
      if explicitA11yLabel == nil { accessibilityLabel = ph }
      syncPlaceholderVisibility()
      setNeedsLayout()
    }
    if let val = obj["value"] as? String {
      applyProgrammaticText(val)
    }
    if let ro = obj["readOnly"] as? Bool {
      isReadOnly = ro
      if ro { isEditable = false }
    }
    if let ml = obj["maxLength"] as? Int {
      maxLength = ml > 0 ? ml : nil
    } else if let ml = obj["maxLength"] as? Double {
      maxLength = ml > 0 ? Int(ml) : nil
    }
    BakeInputTraits(object: obj).apply(to: self, defaultReturnKey: .default)
  }

  func setHandlers(
    onChange: (@MainActor (String) -> Void)?,
    onFocus: (@MainActor () -> Void)?,
    onBlur: (@MainActor () -> Void)?
  ) {
    onChangeHandler = onChange
    onFocusHandler = onFocus
    onBlurHandler = onBlur
  }

  override func insertText(_ text: String) {
    if isReadOnly { return }
    textEditing.run(text == "\n" ? .lineBreak : .insertText, text, composing: markedTextRange != nil) {
      super.insertText(text)
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func deleteBackward() {
    if isReadOnly { return }
    // Safari reports the key, but no beforeinput when there is no text to delete.
    textEditing.run(.deleteBackward, "", composing: markedTextRange != nil, beforeInput: hasText) {
      super.deleteBackward()
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    if isReadOnly { return }
    textEditing.run(.none, markedText ?? "", composing: true) {
      super.setMarkedText(markedText, selectedRange: selectedRange)
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func unmarkText() {
    let wasMarked = markedTextRange != nil
    let committed = markedTextRange.flatMap { text(in: $0) }
    super.unmarkText()
    if wasMarked {
      textEditing.didUnmark(self, value: self.text ?? "", committed: committed)
    }
  }

  func textView(
    _ textView: UITextView,
    shouldChangeTextIn range: NSRange,
    replacementText replacement: String
  ) -> Bool {
    if isReadOnly { return false }
    if suppressTextChange { return true }
    let currentStr = textView.text ?? ""
    if let maxLength, markedTextRange == nil,
       currentStr.utf16.count - range.length + replacement.utf16.count > maxLength
    {
      return false
    }
    let kind: BakeTextEditKind = replacement.isEmpty ? .deleteBackward : (replacement == "\n" ? .lineBreak : .insertText)
    let nsCurrent = currentStr as NSString
    let safeLoc = min(range.location, nsCurrent.length)
    let safeLen = min(range.length, max(0, nsCurrent.length - safeLoc))
    let removed = nsCurrent.substring(with: NSRange(location: safeLoc, length: safeLen))
    return textEditing.shouldChange(
      kind,
      data: replacement,
      composing: markedTextRange != nil,
      changesText: removed != replacement
    )
  }

  func textViewDidChange(_ textView: UITextView) {
    syncPlaceholderVisibility()
    if !suppressTextChange {
      textEditing.didChange(textView, value: textView.text ?? "")
    }
  }

  func textViewDidBeginEditing(_ textView: UITextView) {
    let current = textView.text ?? ""
    valueAtFocus = current
    textEditing.reset(value: current)
    onFocusHandler?()
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    let val = textView.text ?? ""
    if val != valueAtFocus {
      valueAtFocus = val
      onChangeHandler?(val)
    }
    onBlurHandler?()
  }
}
#endif
