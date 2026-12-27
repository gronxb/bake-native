#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

// MARK: - BakeText

/// Core text view (`p`, `span`, `h1`..`h6`, `label`, etc.).
@MainActor
final class BakeText: UILabel, BakeFramedView, BakePressableView {
  private var tapGesture: BakeNativeTapGesture?
  var cornerMaskLayer: CAShapeLayer?
  var borderOverlayLayer: CAShapeLayer?
  var lastVisual: bake_applied_visual?
  var lastMeta: bake_text_meta?
  private var fontGeneration = 0
  private(set) var hasStyledRuns = false
  var rawText: String = ""
  var clampedPrefix: String?
  private var lastClampedWidth: CGFloat = -1
  var lastAttributedAttrs: [NSAttributedString.Key: Any]?
  var lastWasPlainText: Bool = true
  var lastOverflowClip: Bool = false
  var lastMaxLines: UInt8 = 0
  #if BAKE_DRAWN_LINES
  var drawnLinesRecord: BakeDrawnLines?
  #endif
  var lastEllipsis: Bool = false
  var contentInsets = UIEdgeInsets.zero
  private var isDrawingText: Bool = false
  private var hasAppliedLineHeight: Bool = false
  var gradientLayer: CAGradientLayer?
  var backgroundImage: BakeBackgroundImage?
  private var lastLayoutSize: CGSize = CGSize(width: -1, height: -1)
  /// `background-clip: padding-box` with a border: the padding box's insets.
  var paddingBoxInsets: UIEdgeInsets?
  let gradientMask = CAShapeLayer()
  var overflowTextView: BakeOverflowTextView?
  var overflowOrigin: CGPoint = .zero
  var resolvedTextColor: UIColor = .label
  var effectsOverlay: BakeEffectsOverlayView?
  var hasEffectsOverlay: Bool { effectsOverlay != nil || bakeAuxState(for: self, create: false)?.effectsHostLayer != nil }
  var customFontFamilyCSV: String = ""
  var fontSynthesis: UInt8 = bakeFontSynthesisAll
  var textShadows: [BakeTextShadow] = []
  var fontVariantNumeric: UInt8 = BakeFontVariantNumeric.normal
  var underlineOffset: CGFloat?
  var resolvedFontFamily: String?
  /// Nil for a label without inline paint. `applyInlinePaint` alone creates and drops it.
  var inlinePaint: BakeInlinePaintState?
  var hasInlinePaint: Bool { inlinePaint != nil }
  /// Whether it ever held the view of an image in one of its lines. Every other label skips the search for one.
  private(set) var hasHeldImage = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    isMultipleTouchEnabled = true
    lineBreakMode = .byWordWrapping
    lineBreakStrategy = []
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  /// The name the core gave. Without one a text answers with all of its text, also when it is clamped.
  private var givenLabel: String?
  /// The same name with its attributes (the level of a heading), nil for a plain one. It is kept here because
  /// UIKit does not promise to give it back: it may answer from the plain label, which has no level.
  private var givenAttributedLabel: NSAttributedString?

  override var accessibilityLabel: String? {
    get { givenLabel ?? (rawText.isEmpty ? nil : rawText) }
    set {
      givenLabel = newValue
      givenAttributedLabel = nil
      super.accessibilityLabel = newValue
    }
  }

  override var accessibilityAttributedLabel: NSAttributedString? {
    get { givenAttributedLabel ?? accessibilityLabel.map { NSAttributedString(string: $0) } }
    set {
      super.accessibilityAttributedLabel = newValue
      // Last: UIKit may set the plain label on the way.
      givenLabel = newValue?.string
      givenAttributedLabel = newValue
    }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let passesThrough = ((lastVisual?.border_curve ?? 0) & 0x08) != 0
    guard hasHeldImage else { return passesThrough ? nil : super.hitTest(point, with: event) }
    // An image takes its touches also when the label itself takes none.
    if isHidden || alpha <= 0.01 { return nil }
    return BakeHitTestLogic.hitTest(
      container: self, inside: self.point(inside: point, with: event), clips: clipsToBounds,
      showsChildren: bounds.inset(by: bakeClipInsets(of: self)).contains(point),
      passesPointerThrough: passesThrough || !isUserInteractionEnabled, subviews: subviews
    ) { bakeHitChild($0, of: self, at: point, with: event) }
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if !hasHeldImage, !subview.bakeIsDecoration { hasHeldImage = true }
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      bakeDetachOuterRing(of: self)
    }
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if superview != nil {
      bakeLayoutOuterRing(of: self)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if lastLayoutSize != bounds.size {
      lastLayoutSize = bounds.size
      updateCornerGeometry()
      updateDecorationLayers()
      refreshLineHeightModeIfNeeded()
      refreshClampedTextIfNeeded()
      updateOverflowTextLayer()
    } else if lastClampedWidth < 0, lastEllipsis {
      refreshClampedTextIfNeeded()
      updateOverflowTextLayer()
    }
    bakeLayoutOuterRing(of: self)
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged || lastLayoutSize != bounds.size {
      lastLayoutSize = bounds.size
      updateCornerGeometry()
      updateDecorationLayers()
      refreshLineHeightModeIfNeeded()
      refreshClampedTextIfNeeded()
      updateOverflowTextLayer()
    }
  }

  private func shouldApplyLineHeight(meta: bake_text_meta, font: UIFont, str: String) -> Bool {
    BakeTextLayoutLogic.shouldApplyLineHeight(
      lineHeight: meta.line_height,
      maxLines: meta.max_lines,
      contentHeight: bounds.height - contentInsets.top - contentInsets.bottom,
      fontLineHeight: font.lineHeight,
      hasNewline: str.utf8.contains(0x0A)
    )
  }

  private func refreshLineHeightModeIfNeeded() {
    guard !hasStyledRuns, let meta = lastMeta, let f = font else { return }
    let want = shouldApplyLineHeight(meta: meta, font: f, str: rawText)
    guard want != hasAppliedLineHeight else { return }
    lastMeta = nil
    applyText(rawText, meta: meta)
  }

  func applyTextExtras(
    fontFamilyCSV: String,
    fontSynthesis: UInt8,
    textShadowSpec: String,
    fontVariantNumeric: UInt8 = 0,
    underlineOffset: CGFloat? = nil
  ) {
    let newShadows = parseBakeTextShadows(textShadowSpec)
    let numericBits = fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    let normalizedUnderlineOffset = underlineOffset.flatMap { $0.isFinite ? $0 : nil }
    if customFontFamilyCSV == fontFamilyCSV
      && self.fontSynthesis == fontSynthesis
      && textShadows == newShadows
      && self.fontVariantNumeric == numericBits
      && self.underlineOffset == normalizedUnderlineOffset
    {
      return
    }
    let numericChanged = self.fontVariantNumeric != numericBits
    let fontChanged = customFontFamilyCSV != fontFamilyCSV || self.fontSynthesis != fontSynthesis || numericChanged
    customFontFamilyCSV = fontFamilyCSV
    self.fontSynthesis = fontSynthesis
    textShadows = newShadows
    self.fontVariantNumeric = numericBits
    self.underlineOffset = normalizedUnderlineOffset
    if numericChanged, let meta = lastMeta {
      let updatedFont = bakeFont(
        size: CGFloat(meta.font_size),
        weight: meta.weight,
        italic: meta.italic != 0,
        fontVariantNumeric: numericBits
      )
      font = updatedFont
      if var attrs = lastAttributedAttrs {
        attrs[.font] = updatedFont
        lastAttributedAttrs = attrs
        if overflowTextView == nil, !lastWasPlainText, let cur = attributedText?.string {
          attributedText = NSAttributedString(string: cur, attributes: attrs)
        }
      }
    }
    if !customFontFamilyCSV.isEmpty,
       let meta = lastMeta,
       let f = font,
       BakeBundleFonts.current.hasCustomMatch(
         familiesCSV: customFontFamilyCSV,
         defaultFamily: BakeFontRegistry.defaultFamily,
         text: rawText.isEmpty ? nil : rawText
       ),
       let first = BakeBundleFonts.current.firstAvailableFont(
         familiesCSV: customFontFamilyCSV,
         size: CGFloat(meta.font_size),
         weight: meta.weight,
         italic: meta.italic != 0,
         synthesis: fontSynthesis,
         fallbackFont: f as CTFont,
         fontVariantNumeric: numericBits
       )
    {
      resolvedFontFamily = first.familyName
    } else {
      resolvedFontFamily = nil
    }
    if fontChanged {
      lastClampedWidth = -1
      refreshClampedTextIfNeeded()
    }
    inlinePaint?.textDirty = true
    updateOverflowTextLayer()
    setNeedsDisplay()
  }

  override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines numberOfLines: Int) -> CGRect {
    if isDrawingText {
      return super.textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines)
    }
    let insetBounds = bounds.inset(by: contentInsets)
    guard insetBounds.width > 0, insetBounds.height > 0 else {
      return super.textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines)
    }
    let widen = singleLineToleranceWidth(for: insetBounds.width)
    let workRect = CGRect(
      x: insetBounds.minX,
      y: insetBounds.minY,
      width: insetBounds.width + widen,
      height: insetBounds.height
    )
    let tr = super.textRect(forBounds: workRect, limitedToNumberOfLines: numberOfLines)
    return CGRect(
      x: tr.minX - contentInsets.left,
      y: tr.minY - contentInsets.top,
      width: tr.width + contentInsets.left + contentInsets.right,
      height: tr.height + contentInsets.top + contentInsets.bottom
    )
  }

  /// Effective rect passed to `UILabel.drawText(in:)` after applying `contentInsets`,
  /// single-line tolerance widening, and CSS half-leading vertical alignment.
  func effectiveDrawTextRect(for rect: CGRect) -> CGRect {
    let insets = BakeTextLayoutLogic.onDeviceRows(
      BakeViewEdgeInsets(contentInsets), height: rect.height, scale: textScale
    )
    let insetBox = insets.inset(rect)
    let widen = singleLineToleranceWidth(for: insetBox.width)
    var singleLineDeltaY: CGFloat = 0
    if !hasAppliedLineHeight,
       let meta = lastMeta,
       meta.line_height > 0.5,
       let f = font,
       insetBox.height <= ceil(f.lineHeight) * 1.55,
       !rawText.utf8.contains(0x0A)
    {
      let scale = textScale
      let m = BakeTextMeasure.metrics(f as CTFont, scale: scale)
      singleLineDeltaY = BakeTextLayoutLogic.singleLineHalfLeadingDelta(
        ascent: m.ascent,
        descent: m.descent,
        metaLineHeight: meta.line_height,
        fontLineHeight: f.lineHeight,
        boxHeight: insetBox.height,
        scale: scale
      )
    }
    return BakeTextLayoutLogic.effectiveDrawBox(
      rect: rect,
      contentInsets: insets,
      alignment: BakeTextAlignmentKind(textAlignment),
      widen: widen,
      hasAppliedLineHeight: hasAppliedLineHeight,
      metaLineHeight: lastMeta?.line_height ?? 0,
      fontLineHeight: font?.lineHeight ?? 0,
      contentScaleFactor: contentScaleFactor,
      singleLineDeltaY: singleLineDeltaY
    )
  }

  override func draw(_ rect: CGRect) {
    if let insets = paddingBoxInsets, let v = lastVisual, v.gradient.stop_count < 2, (v.bg_argb >> 24) & 0xFF > 0,
      let ctx = UIGraphicsGetCurrentContext()
    {
      ctx.setFillColor(bakeColor(v.bg_argb).cgColor)
      ctx.addPath(bakeBorderPaint.path(in: bounds.inset(by: insets)))
      ctx.fillPath()
    }
    // When `overflowTextView` owns rendering (so descenders/ascenders paint unclipped outside
    // `bounds`), skip drawing text into the clipped `UILabel` backing store.
    if overflowTextView != nil {
      return
    }
    if hasInlinePaint {
      drawText(in: bounds)
      return
    }
    // A plain label (or undecorated label handled by CoreText) already shapes and positions
    // its own lines. Avoid asking UILabel to lay out the same text first. Use the full bounds even
    // when only part of the layer is dirty.
    let needsCoreTextTypography = underlineOffset != nil || fontVariantNumeric != 0
    let usesCoreTextDirect = clampedPrefix == nil && (
      lastWasPlainText || (
        !rawText.isEmpty && font != nil && lastMeta != nil && (textAlignment != .justified || needsCoreTextTypography)
      )
    )
    if usesCoreTextDirect {
      drawText(in: bounds)
    } else {
      super.draw(rect)
    }
  }

  override func drawText(in rect: CGRect) {
    #if BAKE_DRAWN_LINES
    drawnLinesRecord = nil
    #endif
    if let inline = inlinePaint, let ctx = UIGraphicsGetCurrentContext() {
      drawInlineBoxes(in: ctx)
      if drawInlineFragments(in: ctx) || inline.fragments.isEmpty {
        return
      }
    }
    if hasStyledRuns {
      super.drawText(in: BakeTextLayoutLogic.onDeviceRows(
        BakeViewEdgeInsets(contentInsets), height: rect.height, scale: textScale
      ).inset(rect))
      return
    }
    if let ctx = UIGraphicsGetCurrentContext(),
       drawClampedWithCmapEllipsis(in: rect, ctx: ctx) || drawCoreText(in: rect, ctx: ctx)
    {
      return
    }
    let box = effectiveDrawTextRect(for: rect)
    isDrawingText = true
    defer { isDrawingText = false }
    super.drawText(in: box)
  }

  func syncLineBreakMode() {
    if lastEllipsis {
      lineBreakMode = .byTruncatingTail
    } else if lastMaxLines != 1 {
      lineBreakMode = .byWordWrapping
    } else {
      lineBreakMode = .byClipping
    }
  }

  /// The core has taken its pieces back, so the label cuts its text itself. A new text often comes in the same
  /// commit and is cut then, so the old one is not shaped here.
  func cutTextInNextLayout() {
    lastClampedWidth = -1
    setNeedsLayout()
  }

  private func refreshClampedTextIfNeeded() {
    guard !hasStyledRuns else { return }
    guard lastMaxLines > 0, lastEllipsis, let meta = lastMeta, let f = font else { return }
    let availWidth = bounds.width - contentInsets.left - contentInsets.right
    guard availWidth > 1, abs(availWidth - lastClampedWidth) > 0.25 else { return }
    lastClampedWidth = availWidth
    let (displayed, prefix) = displayStringForCurrentWidth(rawText, font: f, letterSpacing: meta.letter_spacing)
    if clampedPrefix != prefix {
      clampedPrefix = prefix
      setNeedsDisplay()
    }
    if lastWasPlainText {
      if text != displayed { text = displayed }
    } else if let attrs = lastAttributedAttrs {
      if attributedText?.string != displayed {
        attributedText = NSAttributedString(string: displayed, attributes: attrs)
      }
    }
  }

  /// Whether the app changed its default font since the last text: then the same text needs its fonts again.
  private func takeFontChange() -> Bool {
    guard fontGeneration != BakeFontRegistry.generation else { return false }
    fontGeneration = BakeFontRegistry.generation
    inlinePaint?.textDirty = true
    return true
  }

  func applyParagraph(_ value: NSAttributedString, meta: bake_text_meta) {
    _ = takeFontChange()
    hasStyledRuns = true
    lastMeta = meta
    lastAttributedAttrs = nil
    lastWasPlainText = false
    clampedPrefix = nil
    rawText = value.string
    contentInsets = BakeTextLayoutLogic.textMetaEdgeInsets(meta).uiEdgeInsets
    lastMaxLines = meta.max_lines
    lastEllipsis = meta.text_overflow != 0
    numberOfLines = Int(meta.max_lines)
    syncLineBreakMode()
    updateOverflowTextLayer()
    attributedText = value
    setNeedsDisplay()
  }

  /// The insets of the text it has. They go into `lastMeta`, which `applyText` compares with. The size of
  /// the content box is the same after a move, so the refreshes only undo what `applyFrame` saw with the
  /// insets of the frame before.
  func applyTextInsets(_ insets: (top: Float, right: Float, bottom: Float, left: Float)) {
    guard var meta = lastMeta else { return }
    (meta.inset_top, meta.inset_right, meta.inset_bottom, meta.inset_left) = insets
    lastMeta = meta
    contentInsets = BakeTextLayoutLogic.textMetaEdgeInsets(meta).uiEdgeInsets
    refreshLineHeightModeIfNeeded()
    refreshClampedTextIfNeeded()
    updateOverflowTextLayer()
    setNeedsDisplay()
  }

  func applyText(_ str: String, meta: bake_text_meta) {
    if takeFontChange() || hasStyledRuns {
      hasStyledRuns = false
      lastMeta = nil
    }
    let rawChanged = rawText != str
    rawText = str
    if let prev = lastMeta {
      if bakeTextMetaEqual(prev, meta) {
        if lastWasPlainText && !(lastMaxLines > 0 && lastEllipsis) {
          if rawChanged {
            text = str
            updateOverflowTextLayer()
          }
          return
        }
        if rawChanged || (lastMaxLines > 0 && lastEllipsis && abs((bounds.width - contentInsets.left - contentInsets.right) - lastClampedWidth) > 0.25) {
          let f = font ?? bakeFont(
            size: CGFloat(meta.font_size),
            weight: meta.weight,
            italic: meta.italic != 0,
            fontVariantNumeric: fontVariantNumeric
          )
          lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
          let (displayed, prefix) = displayStringForCurrentWidth(str, font: f, letterSpacing: meta.letter_spacing)
          if clampedPrefix != prefix {
            clampedPrefix = prefix
            setNeedsDisplay()
          }
          if lastWasPlainText {
            if text != displayed { text = displayed }
          } else if let attrs = lastAttributedAttrs {
            if attributedText?.string != displayed {
              attributedText = NSAttributedString(string: displayed, attributes: attrs)
            }
          }
          updateOverflowTextLayer()
        }
        return
      }
      // Plain-text color-only fast path (20 Hz price flash without rebuilding font/layout properties)
      if lastWasPlainText
        && prev.font_size == meta.font_size
        && prev.weight == meta.weight
        && prev.italic == meta.italic
        && prev.max_lines == meta.max_lines
        && prev.text_align == meta.text_align
        && prev.text_overflow == meta.text_overflow
        && prev.line_height == meta.line_height
        && prev.letter_spacing == meta.letter_spacing
        && prev.text_decoration == meta.text_decoration
        && prev.direction == meta.direction
        && prev.inset_top == meta.inset_top
        && prev.inset_right == meta.inset_right
        && prev.inset_bottom == meta.inset_bottom
        && prev.inset_left == meta.inset_left
      {
        let f = font ?? bakeFont(
          size: CGFloat(meta.font_size),
          weight: meta.weight,
          italic: meta.italic != 0,
          fontVariantNumeric: fontVariantNumeric
        )
        if shouldApplyLineHeight(meta: meta, font: f, str: str) == hasAppliedLineHeight {
          lastMeta = meta
          resolvedTextColor = bakeColor(meta.argb)
          textColor = overflowTextView != nil ? .clear : resolvedTextColor
          if !(lastMaxLines > 0 && lastEllipsis) {
            if rawChanged { text = str }
            updateOverflowTextLayer()
            return
          }
          lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
          let (displayed, prefix) = displayStringForCurrentWidth(str, font: f, letterSpacing: meta.letter_spacing)
          if clampedPrefix != prefix {
            clampedPrefix = prefix
            setNeedsDisplay()
          }
          if text != displayed { text = displayed }
          updateOverflowTextLayer()
          return
        }
      }
    }
    lastMeta = meta

    let newInsets = BakeTextLayoutLogic.textMetaEdgeInsets(meta).uiEdgeInsets
    if contentInsets != newInsets {
      contentInsets = newInsets
      setNeedsDisplay()
    }
    let resolvedFont = bakeFont(
      size: CGFloat(meta.font_size),
      weight: meta.weight,
      italic: meta.italic != 0,
      fontVariantNumeric: fontVariantNumeric
    )
    let resolvedColor = bakeColor(meta.argb)
    font = resolvedFont
    resolvedTextColor = resolvedColor
    textColor = resolvedColor
    lastMaxLines = meta.max_lines
    lastEllipsis = meta.text_overflow != 0
    numberOfLines = Int(meta.max_lines)
    syncLineBreakMode()

    let align = BakeTextLayoutLogic.labelAlignment(textAlign: meta.text_align, direction: meta.direction).nsTextAlignment
    textAlignment = align
    semanticContentAttribute = meta.direction == 1 ? .forceRightToLeft : .unspecified

    let hasUnderline = (meta.text_decoration & 1) != 0
    let hasStrike = (meta.text_decoration & 2) != 0
    let hasLetterSpacing = abs(meta.letter_spacing) > 0.01
    let hasLineHeight = shouldApplyLineHeight(meta: meta, font: resolvedFont, str: str)
    hasAppliedLineHeight = hasLineHeight
    lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
    let (displayed, prefix) = displayStringForCurrentWidth(str, font: resolvedFont, letterSpacing: meta.letter_spacing)
    clampedPrefix = prefix

    let isRtl = meta.direction == 1
    if hasUnderline || hasStrike || hasLineHeight || hasLetterSpacing || isRtl {
      var attrs: [NSAttributedString.Key: Any] = [
        .font: resolvedFont,
        .foregroundColor: resolvedColor,
      ]
      if hasUnderline { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if hasStrike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      if hasLetterSpacing { attrs[.tracking] = CGFloat(meta.letter_spacing) }
      if hasLineHeight || isRtl {
        let p = NSMutableParagraphStyle()
        p.alignment = align
        p.lineBreakMode = lineBreakMode
        p.lineBreakStrategy = []
        if hasLineHeight {
          p.minimumLineHeight = CGFloat(meta.line_height)
          p.maximumLineHeight = CGFloat(meta.line_height)
        }
        if isRtl { p.baseWritingDirection = .rightToLeft }
        attrs[.paragraphStyle] = p
      }
      lastWasPlainText = false
      lastAttributedAttrs = attrs
      attributedText = NSAttributedString(string: displayed, attributes: attrs)
    } else {
      lastWasPlainText = true
      lastAttributedAttrs = nil
      if attributedText != nil { attributedText = nil }
      if text != displayed { text = displayed }
    }
    updateOverflowTextLayer()
  }

  func setPressHandler(_ handler: (@MainActor () -> Void)?) {
    guard let handler else { setTextPressHandler(nil); return }
    setTextPressHandler { _ in handler() }
  }

  func setTextPressHandler(_ handler: (@MainActor (UIGestureRecognizer) -> Void)?) {
    if let existing = tapGesture {
      removeGestureRecognizer(existing)
      tapGesture = nil
    }
    if let handler {
      let g = BakeNativeTapGesture(handler)
      addGestureRecognizer(g)
      tapGesture = g
      isUserInteractionEnabled = true
    }
  }

  override func accessibilityActivate() -> Bool {
    if let g = tapGesture {
      g.invoke()
      return true
    }
    return super.accessibilityActivate()
  }
}
#endif
