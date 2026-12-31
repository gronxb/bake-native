#if canImport(UIKit)
import CBakeNativeRust
import UIKit

@MainActor
final class BakeTextArea: UITextView, UITextViewDelegate, BakeFramedView {
  var fonts = BakeRootFonts.unopened
  let textEditing = BakeTextEditing()
  private var onChangeHandler: (@MainActor (String) -> Void)?
  private var onFocusHandler: (@MainActor () -> Void)?
  private var onBlurHandler: (@MainActor () -> Void)?
  private let placeholderLabel = UILabel()
  private var placeholderColorArgb: UInt32 = 0
  internal var fontVariantNumeric: UInt8 = 0
  private var lastTextMeta: bake_text_meta?
  private var fieldFont = BakeFieldFont()
  /// The CSS line-height of the text; 0 is `normal`, the font's own.
  private var lineHeight: CGFloat = 0
  /// The lines got another style while a syllable was open. They take it when the composition ends.
  private var linesWaitForComposition = false
  /// The same for another font.
  private var waitingFont: UIFont?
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

    placeholderLabel.textColor = .clear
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

  override func becomeFirstResponder() -> Bool {
    keyboardAppearance = bakeKeyboardAppearance(for: self)
    return super.becomeFirstResponder()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = lastCornerRadius
    bakePlaceBoxDecorations(of: self)  // fixed while the text scrolls
    let inset = textContainerInset
    let pad = textContainer.lineFragmentPadding
    let w = max(0, bounds.width - inset.left - inset.right - pad * 2)
    let sz = placeholderLabel.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude))
    placeholderLabel.frame = CGRect(x: inset.left + pad, y: inset.top, width: w, height: sz.height)
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layer.cornerRadius = lastCornerRadius
  }

  func applyVisual(_ visual: bake_applied_visual) {
    bakeApplyLayers(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = lastCornerRadius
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

  /// The core names the color of every placeholder; 0 is transparent.
  func applyPlaceholderColor(_ argb: UInt32) {
    guard placeholderColorArgb != argb else { return }
    placeholderColorArgb = argb
    placeholderLabel.textColor = bakeColor(argb)
  }

  internal func applyFontVariantNumeric(_ bits: UInt8) {
    let numericBits = bits & BakeFontVariantNumeric.supportedMask
    guard fontVariantNumeric != numericBits else { return }
    fontVariantNumeric = numericBits
    applyFont()
    setNeedsLayout()
  }

  /// The `font-family` list of the style, for the value and the placeholder.
  func applyFontFamily(_ families: String, synthesis: UInt8) {
    guard fieldFont.use(families: families, synthesis: synthesis) else { return }
    let font = applyFont()
    placeText(font)
    if lineHeight > 0 { stylePlaceholderLines(lineStyle) }
    setNeedsLayout()
  }

  @discardableResult
  private func applyFont() -> UIFont {
    let next = fieldFont.font(
      fonts: fonts, size: lastTextMeta.map { CGFloat($0.font_size) } ?? font?.pointSize ?? 15,
      weight: lastTextMeta?.weight ?? 400,
      italic: (lastTextMeta?.italic ?? 0) != 0,
      numeric: fontVariantNumeric
    )
    let isComposing = markedTextRange != nil
    waitingFont = isComposing ? next : nil
    if !isComposing { font = next }
    placeholderLabel.font = next
    return next
  }

  /// The field's text style and content-box insets from the core (set_text's meta): the text,
  /// placeholder and caret start at the content box's edge, as Chromium's do.
  func applyTextStyle(_ meta: bake_text_meta) {
    lastTextMeta = meta
    let f = applyFont()
    textColor = bakeColor(meta.argb)
    // Transparent fields can delegate the visible caret to custom input slots.
    tintColor = meta.argb >> 24 == 0 ? .clear : nil
    let alignment = bakeFieldAlignment(meta)
    let newAlignment = alignment != textAlignment
    if newAlignment {
      textAlignment = alignment
      placeholderLabel.textAlignment = alignment
    }
    textContainer.lineFragmentPadding = 0
    let oldLineHeight = lineHeight
    lineHeight = meta.line_height.isFinite ? max(0, CGFloat(meta.line_height)) : 0
    if lineHeight != oldLineHeight || (newAlignment && lineHeight > 0) {
      styleLines()
      stylePlaceholderLines(lineStyle)
      setNeedsLayout()
    }
    placeText(f)
  }

  /// Insets the text to the content box and to the middle of its lines.
  private func placeText(_ font: UIFont) {
    guard let meta = lastTextMeta else { return }
    let shift = BakeTextLayoutLogic.fieldLineShift(
      lineHeight: lineHeight, fontLineHeight: font.lineHeight, scale: traitCollection.displayScale
    )
    var insets = bakeTextMetaInsets(meta)
    insets.top -= shift
    insets.bottom += shift
    if insets != textContainerInset {
      textContainerInset = insets
      setNeedsLayout()
    }
  }

  private var lineStyle: NSParagraphStyle {
    let style = NSMutableParagraphStyle()
    style.alignment = textAlignment
    style.minimumLineHeight = lineHeight
    style.maximumLineHeight = lineHeight
    return style
  }

  /// Gives the value and what the user types next the line height. Not while text is marked: an edit of the
  /// storage can end the composition.
  private func styleLines() {
    linesWaitForComposition = markedTextRange != nil
    if linesWaitForComposition { return }
    let style = lineStyle
    textStorage.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: textStorage.length))
    typingAttributes[.paragraphStyle] = style
  }

  private func styleLinesAfterComposition() {
    if let waitingFont, markedTextRange == nil {
      font = waitingFont
      self.waitingFont = nil
    }
    if linesWaitForComposition { styleLines() }
  }

  private func stylePlaceholderLines(_ style: NSParagraphStyle) {
    guard let placeholder = placeholderLabel.text, let font = placeholderLabel.font,
          let color = placeholderLabel.textColor else { return }
    placeholderLabel.attributedText = NSAttributedString(
      string: placeholder, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style]
    )
  }

  /// UIKit can take the typing attributes back when the field is empty. A new line height that waits for the end
  /// of a composition waits here too.
  private func keepLineHeightWhileTyping() {
    guard lineHeight > 0, !linesWaitForComposition,
          (typingAttributes[.paragraphStyle] as? NSParagraphStyle)?.minimumLineHeight != lineHeight else { return }
    typingAttributes[.paragraphStyle] = lineStyle
  }

  /// The caret is as high as the text, not as its line. TextKit has the text at the bottom of the line.
  override func caretRect(for position: UITextPosition) -> CGRect {
    var rect = super.caretRect(for: position)
    guard lineHeight > 0, let font else { return rect }
    rect.origin.y = rect.maxY - font.lineHeight
    rect.size.height = font.lineHeight
    return rect
  }

  private func syncPlaceholderVisibility() {
    let hasPlaceholder = !(placeholderLabel.text ?? "").isEmpty
    placeholderLabel.isHidden = !hasPlaceholder || !(text ?? "").isEmpty
  }

  private func applyProgrammaticText(_ value: String) {
    guard (text ?? "") != value else { return }
    suppressTextChange = true
    // Ends an open syllable. The app's value does it, not the user: no input and no compositionend (#771).
    if markedTextRange != nil {
      unmarkText()
    }
    text = value
    if lineHeight > 0 {
      let all = NSRange(location: 0, length: textStorage.length)
      textStorage.addAttribute(.paragraphStyle, value: lineStyle, range: all)
      keepLineHeightWhileTyping()
    }
    suppressTextChange = false
    textEditing.reset(value: value)
    syncPlaceholderVisibility()
  }

  /// The core's control patch always has the placeholder, empty when the app has none. It names a field without a label.
  private func applyPlaceholder(_ text: String) {
    guard (placeholderLabel.text ?? "") != text else { return }
    placeholderLabel.text = text.isEmpty ? nil : text
    if lineHeight > 0 { stylePlaceholderLines(lineStyle) }
    if explicitA11yLabel == nil { accessibilityLabel = placeholderLabel.text }
    setNeedsLayout()
  }

  func applyControl(value: String, disabled: Bool, placeholderText: String? = nil) {
    isEditable = !disabled && !isReadOnly
    isSelectable = !disabled
    if let placeholderText { applyPlaceholder(placeholderText) }
    applyProgrammaticText(value)
    syncPlaceholderVisibility()
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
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
    keepLineHeightWhileTyping()
    textEditing.run(text == "\n" ? .lineBreak : .insertText, text, composing: markedTextRange != nil) {
      super.insertText(text)
      styleLinesAfterComposition()
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func deleteBackward() {
    if isReadOnly { return }
    // Safari reports the key, but no beforeinput when there is no text to delete.
    textEditing.run(.deleteBackward, "", composing: markedTextRange != nil, beforeInput: hasText) {
      super.deleteBackward()
      styleLinesAfterComposition()
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    if isReadOnly { return }
    keepLineHeightWhileTyping()
    textEditing.run(.none, markedText ?? "", composing: true) {
      super.setMarkedText(markedText, selectedRange: selectedRange)
      styleLinesAfterComposition()
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func unmarkText() {
    let wasMarked = markedTextRange != nil
    let committed = markedTextRange.flatMap { text(in: $0) }
    super.unmarkText()
    styleLinesAfterComposition()
    if wasMarked, !suppressTextChange {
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
    keepLineHeightWhileTyping()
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
    styleLinesAfterComposition()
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
