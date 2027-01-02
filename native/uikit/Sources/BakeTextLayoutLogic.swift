import CBakeNativeRust
import CoreGraphics
import CoreText
import Foundation

/// Added to `text_overflow` for a text that is one line and is cut at a letter: `CUT_AT_LETTER` in bake-host.
let bakeCutAtLetter: UInt8 = 4

/// Platform-independent text alignment mapped from `bake_text_meta`.
enum BakeTextAlignmentKind: Equatable, Sendable {
  case left
  case right
  case center
  case justified
  case natural
}

/// Outsets (pt) around a text view's bounds required to draw unclipped glyphs, underlines, or shadows.
struct BakeTextOverflowPadding: Equatable, Sendable {
  let left: CGFloat
  let top: CGFloat
  let right: CGFloat
  let bottom: CGFloat
  let forceOverlay: Bool

  static let zero = BakeTextOverflowPadding(left: 0, top: 0, right: 0, bottom: 0, forceOverlay: false)

  static func forShadows(
    _ shadows: [BakeTextShadow], clamped: Bool, hasEffects: Bool, requiresCoreText: Bool
  ) -> Self {
    let pad = BakeTextLayoutLogic.shadowOverflowPadding(shadows: shadows)
    let force = hasEffects || (!clamped && (!shadows.isEmpty || requiresCoreText))
    return Self(left: pad.left, top: pad.top, right: pad.right, bottom: pad.bottom, forceOverlay: force)
  }

  /// Include a single line's glyph bounds and any offset underline in the shadow outsets.
  func includingLine(
    boundsHeight: CGFloat, baseline: CGFloat, ascent: Double, descent: Double, underline: BakeDecorationLine?
  ) -> Self {
    var first = baseline - CGFloat(ascent) - 1
    var last = baseline + CGFloat(descent) + 2
    if let underline {
      first = min(first, underline.top - 1)
      last = max(last, underline.bottom + 1)
    }
    return Self(left: left, top: first < 0 ? max(top, ceil(-first)) : top, right: right,
                bottom: last > boundsHeight ? max(bottom, ceil(last - boundsHeight)) : bottom,
                forceOverlay: forceOverlay)
  }

  var needsOverlay: Bool {
    left > 0 || top > 0 || right > 0 || bottom > 0 || forceOverlay
  }
}

/// Blink-parity first-line baseline offset (pt) and resolved CSS line-height (pt).
struct BakeTextBaselineMetrics: Equatable, Sendable {
  let baselineY: CGFloat
  let lineHeight: Double
}

/// Pure text layout, baseline, overflow-padding, and truncation math shared by `BakeText` and input views.
enum BakeTextLayoutLogic {
  /// Extracts a text node's content-box insets from `bake_text_meta`.
  static func textMetaEdgeInsets(_ meta: bake_text_meta) -> BakeViewEdgeInsets {
    BakeViewEdgeInsets(
      top: meta.inset_top.isFinite ? CGFloat(meta.inset_top) : 0,
      left: meta.inset_left.isFinite ? CGFloat(meta.inset_left) : 0,
      bottom: meta.inset_bottom.isFinite ? CGFloat(meta.inset_bottom) : 0,
      right: meta.inset_right.isFinite ? CGFloat(meta.inset_right) : 0
    )
  }

  /// Resolves `BakeText` alignment from `text_align` and `direction` (`1` = RTL).
  static func labelAlignment(textAlign: UInt8, direction: UInt8) -> BakeTextAlignmentKind {
    switch textAlign {
    case 1: .center
    case 2: direction == 1 ? .left : .right
    case 3: .justified
    default: direction == 1 ? .right : .left
    }
  }

  /// A text field or textarea stands as a label does. `.natural` follows the language of the device or of the typed text.
  /// 4 and 5 come from older JavaScript, which has one number for two sides: these fields stay where they have been.
  static func fieldAlignment(textAlign: UInt8, direction: UInt8) -> BakeTextAlignmentKind {
    switch textAlign {
    case 4: .right
    case 5: direction == 1 ? .right : .natural
    default: labelAlignment(textAlign: textAlign, direction: direction)
    }
  }

  /// How far the text of a field moves up in a line of `lineHeight`. TextKit puts the space that a CSS
  /// line-height adds above the text; CSS puts half of it there, down to a whole device pixel. Negative
  /// in a line that is lower than its text.
  static func fieldLineShift(lineHeight: CGFloat, fontLineHeight: CGFloat, scale: CGFloat) -> CGFloat {
    guard lineHeight.isFinite, lineHeight > 0, fontLineHeight.isFinite else { return 0 }
    let s = scale.isFinite ? max(1, scale) : 1
    let space = lineHeight - fontLineHeight
    return space - (space / 2 * s).rounded(.down) / s
  }

  /// Where a placeholder of `size` starts in the content box `box` when it is too wide or too high for it, else nil.
  /// CSS aligns a line that is too wide to its start, whatever `text-align` says. The middle of the line is the middle
  /// of the box, on a device pixel.
  static func tooLargePlaceholderOrigin(
    _ size: CGSize, in box: CGRect, textAlign: UInt8, direction: UInt8, scale: CGFloat
  ) -> CGPoint? {
    guard size.width > box.width || size.height > box.height else { return nil }
    let s = scale.isFinite ? max(1, scale) : 1
    let free = box.width - size.width
    let before: CGFloat = if free < 0 {
      direction == 1 ? free : 0
    } else {
      switch fieldAlignment(textAlign: textAlign, direction: direction) {
      case .center: free / 2
      case .right: free
      default: 0
      }
    }
    return CGPoint(x: box.minX + before, y: ((box.midY - size.height / 2) * s).rounded() / s)
  }

  /// Whether `NSParagraphStyle` explicit line-height should be applied (skipped for single-line boxes
  /// where UIKit's top-heavy leading would misplace the single line).
  static func shouldApplyLineHeight(
    lineHeight: Float,
    maxLines: UInt8,
    contentHeight: CGFloat,
    fontLineHeight: CGFloat,
    hasNewline: Bool
  ) -> Bool {
    guard lineHeight.isFinite, lineHeight > 0.5 else { return false }
    let isSingleLineBox = maxLines == 1
      || (contentHeight.isFinite && fontLineHeight.isFinite
        && contentHeight > 0 && contentHeight <= ceil(fontLineHeight) * 1.55 && !hasNewline)
    return !isSingleLineBox
  }

  /// Blink's floored device-pixel baseline below the top of a line box of height `lineH` at `scale`.
  static func blinkFirstLineBaseline(
    ascent: Double,
    descent: Double,
    normalLineHeight: Double,
    metaLineHeight: Float,
    insetTop: CGFloat,
    scale: Double
  ) -> BakeTextBaselineMetrics {
    let s = scale.isFinite && scale > 0 ? max(1.0, scale) : 1.0
    let lineH = metaLineHeight.isFinite && metaLineHeight > 0.5 ? Double(metaLineHeight) : normalLineHeight
    let leading = lineH - (ascent + descent)
    let deviceLeading = (leading * s * 64.0).rounded() / 64.0
    let blinkAbove = floor(deviceLeading / 2.0) / s
    let safeInsetTop = insetTop.isFinite ? insetTop : 0
    let baselineY = safeInsetTop + CGFloat(((blinkAbove + ascent) * s).rounded() / s)
    return BakeTextBaselineMetrics(baselineY: baselineY, lineHeight: lineH)
  }

  /// The device pixel in which Chromium draws a baseline that lies at `y` (pt): the exact sum of the box, the
  /// lines above and the ascent, on the 1/64 px grid of the core (`snap.rs`), rounded once, a half towards the
  /// bottom of the screen (Skia's `SkFont::setBaselineSnap`). Core Graphics draws a glyph where it is told,
  /// between two pixels too.
  static func deviceRow(_ y: CGFloat, scale: Double) -> CGFloat {
    let s = scale.isFinite && scale > 0 ? max(1.0, scale) : 1.0
    return CGFloat((gridPx(y, s) + 0.5).rounded(.down) / s)
  }

  private static func gridPx(_ y: CGFloat, _ s: Double) -> Double {
    (Double(y) * s * 64.0).rounded() / 64.0
  }

  /// `insets` for a text that `UILabel` paints in a view of `height`. It places the lines from the edges of its
  /// box, so these are on device pixels.
  static func onDeviceRows(_ insets: BakeViewEdgeInsets, height: CGFloat, scale: Double) -> BakeViewEdgeInsets {
    BakeViewEdgeInsets(
      top: deviceRow(insets.top, scale: scale), left: insets.left,
      bottom: height - deviceRow(height - insets.bottom, scale: scale), right: insets.right
    )
  }

  /// Vertical adjustment (pt) aligning single-line UILabel round-half-up centering with Blink's
  /// floored `half_leading_above` whenever `(line_height - content_area) * scale` is odd.
  static func singleLineHalfLeadingDelta(
    ascent: Double,
    descent: Double,
    metaLineHeight: Float,
    fontLineHeight: CGFloat,
    boxHeight: CGFloat,
    scale: Double
  ) -> CGFloat {
    guard metaLineHeight.isFinite, metaLineHeight > 0.5,
          fontLineHeight.isFinite, boxHeight.isFinite,
          scale.isFinite, scale > 0
    else { return 0 }
    let s = max(1.0, scale)
    let blinkBaseline = blinkFirstLineBaseline(
      ascent: ascent, descent: descent, normalLineHeight: Double(fontLineHeight),
      metaLineHeight: metaLineHeight, insetTop: 0, scale: s
    ).baselineY
    let uiLineHDev = ceil(Double(fontLineHeight) * s)
    let boxHDev = (Double(boxHeight) * s * 64.0).rounded() / 64.0
    let uiTop = floor((boxHDev - uiLineHDev) * 0.5 + 0.5 + 1e-6) / s
    let uiBaseline = ((uiTop + ascent) * s).rounded() / s
    let delta = blinkBaseline - uiBaseline
    return abs(delta) > 0.001 ? CGFloat(delta) : 0
  }

  /// Extra width tolerance (pt) given to UILabel so single-line text whose advance exceeds `availWidth`
  /// by up to 2.5 pt due to CoreText/LayoutUnit snapping does not wrap unexpectedly.
  static func singleLineToleranceWidth(
    text: String,
    maxLines: UInt8,
    fontPointSize: CGFloat,
    availWidth: CGFloat,
    ctFont: CTFont
  ) -> CGFloat {
    guard availWidth.isFinite, availWidth > 0, !text.isEmpty else { return 0 }
    if maxLines == 1 { return 3.0 }
    if maxLines == 0 {
      // Fast upper-bound reject: skip CoreText measurement when text cannot possibly exceed availWidth.
      if fontPointSize.isFinite && CGFloat(text.utf8.count) * fontPointSize * 0.72 <= availWidth {
        return 0
      }
      if !text.contains("\n") {
        let cfAttr = CFAttributedStringCreate(nil, text as CFString, [kCTFontAttributeName: ctFont] as CFDictionary)!
        let lineW = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(cfAttr), nil, nil, nil))
        if lineW > availWidth && lineW <= availWidth + 2.5 {
          return 3.0
        }
      }
    }
    return 0
  }

  /// Computes the effective draw rect for `UILabel.drawText(in:)` after insets, tolerance widening,
  /// and CSS half-leading vertical alignment.
  static func effectiveDrawBox(
    rect: CGRect,
    contentInsets: BakeViewEdgeInsets,
    alignment: BakeTextAlignmentKind,
    widen: CGFloat,
    hasAppliedLineHeight: Bool,
    metaLineHeight: Float,
    fontLineHeight: CGFloat,
    contentScaleFactor: CGFloat,
    singleLineDeltaY: CGFloat
  ) -> CGRect {
    var box = contentInsets.inset(rect)
    if widen > 0 {
      switch alignment {
      case .center:
        box.origin.x -= widen * 0.5
        box.size.width += widen
      case .right:
        box.origin.x -= widen
        box.size.width += widen
      default:
        box.size.width += widen
      }
    }
    if hasAppliedLineHeight, metaLineHeight.isFinite, metaLineHeight > 0.5, fontLineHeight.isFinite {
      // UIKit's NSParagraphStyle minimum/maximumLineHeight places 100% of extra leading
      // above the glyphs instead of CSS's 50/50 split; shift up by half-leading.
      let halfLeading = (CGFloat(metaLineHeight) - fontLineHeight) * 0.5
      box.origin.y -= halfLeading
      // A snapped CSS box can be a fraction of a pixel shorter than its lines. UILabel
      // drops the entire last line unless its full paragraph height fits.
      let lineHeight = CGFloat(metaLineHeight)
      let lines = (box.height / lineHeight).rounded()
      let scale = contentScaleFactor.isFinite && contentScaleFactor > 0 ? contentScaleFactor : 1.0
      if lines > 1 && abs(lines * lineHeight - box.height) < 1 {
        box.size.height = ceil(lines * lineHeight * scale) / scale
      }
    } else if singleLineDeltaY != 0 {
      box.origin.y += singleLineDeltaY
    }
    return box
  }

  /// Computes the union outset needed around a text box to paint all CSS `text-shadow` layers unclipped.
  static func shadowOverflowPadding(shadows: [BakeTextShadow]) -> BakeViewEdgeInsets {
    var padLeft: CGFloat = 0
    var padTop: CGFloat = 0
    var padRight: CGFloat = 0
    var padBottom: CGFloat = 0
    for s in shadows {
      guard s.blur.isFinite, s.dx.isFinite, s.dy.isFinite else { continue }
      let reach = ceil(max(0, s.blur) * 1.5) + 2
      padLeft = max(padLeft, max(0, reach - s.dx))
      padTop = max(padTop, max(0, reach - s.dy))
      padRight = max(padRight, max(0, reach + s.dx))
      padBottom = max(padBottom, max(0, reach + s.dy))
    }
    return BakeViewEdgeInsets(top: padTop, left: padLeft, bottom: padBottom, right: padRight)
  }

  /// Determines whether a single line of text fits inside the box without wrapping.
  static func isSingleLineFit(
    hasNewline: Bool,
    maxLines: UInt8,
    lineWidth: CGFloat,
    availWidth: CGFloat,
    availHeight: CGFloat,
    lineHeight: Double
  ) -> Bool {
    if hasNewline { return false }
    if maxLines == 1 { return true }
    guard lineWidth.isFinite, availWidth.isFinite, availHeight.isFinite, lineHeight.isFinite else {
      return false
    }
    return lineWidth <= availWidth + 0.05 || (availHeight < CGFloat(lineHeight) * 1.5 && lineWidth <= availWidth + 2.5)
  }

  /// Where a line starts. A line that is `cut` at a letter was too long, so it stands at the start edge.
  static func alignment(_ alignment: BakeTextAlignmentKind, cut: Bool, rightToLeft: Bool) -> BakeTextAlignmentKind {
    cut ? (rightToLeft ? .right : .left) : alignment
  }

  /// The UTF-16 length of the line of `text` that begins at `start`: at least one character, also in a box
  /// without width.
  static func lineLength(_ typesetter: CTTypesetter, of text: NSString, from start: Int, width: Double) -> Int {
    let count = CTTypesetterSuggestLineBreak(typesetter, start, width)
    return count > 0 ? count : NSMaxRange(text.rangeOfComposedCharacterSequence(at: start)) - start
  }

  /// How far the pieces of text that the core placed stick out of the sides of a box `width` wide, whose content
  /// box begins at `insetLeft`. The pieces are placed from there. Half a point is no ink.
  static func sideOverflow(
    of pieces: [CGRect], insetLeft: CGFloat, width: CGFloat
  ) -> (left: CGFloat, right: CGFloat) {
    let left = pieces.reduce(0) { max($0, -insetLeft - $1.minX) }
    let right = pieces.reduce(0) { max($0, insetLeft + $1.maxX - width) }
    return (left > 0.5 ? ceil(left) : 0, right > 0.5 ? ceil(right) : 0)
  }

  /// How far those pieces stick out above and below a box `height` high, whose content box begins at `insetTop`,
  /// from their ascent and descent. One point more is for the baseline, which is drawn on a device row.
  static func rowOverflow(
    of pieces: [CGRect], insetTop: CGFloat, height: CGFloat
  ) -> (top: CGFloat, bottom: CGFloat) {
    let top = pieces.reduce(0) { max($0, -insetTop - $1.minY) }
    let bottom = pieces.reduce(0) { max($0, insetTop + $1.maxY - height) }
    return (rowRoom(top), rowRoom(bottom))
  }

  /// The same for lines that the host breaks, in a box `height` high with `contentHeight` for its lines: from the
  /// ascent of the first line and the descent of the last one. The box says how many whole lines it holds, so
  /// no text is measured for it. Half a point is for a box that rounding to device pixels made lower than its lines.
  static func rowOverflow(
    firstBaseline: CGFloat, ascent: Double, descent: Double, lineHeight: Double, contentHeight: CGFloat, height: CGFloat
  ) -> (top: CGFloat, bottom: CGFloat) {
    let lines = lineHeight > 0 ? max(1, ((Double(contentHeight) + 0.5) / lineHeight).rounded(.down)) : 1
    let lastBaseline = firstBaseline + CGFloat((lines - 1) * lineHeight)
    return (rowRoom(CGFloat(ascent) - firstBaseline), rowRoom(lastBaseline + CGFloat(descent) - height))
  }

  /// Half a point is no ink.
  private static func rowRoom(_ overflow: CGFloat) -> CGFloat { overflow > 0.5 ? ceil(overflow + 1) : 0 }

  /// Computes horizontal drawing origin for a line of width `lineWidth` inside `availWidth`.
  static func alignedLineX(
    alignment: BakeTextAlignmentKind,
    insetLeft: CGFloat,
    availWidth: CGFloat,
    lineWidth: CGFloat
  ) -> CGFloat {
    switch alignment {
    case .center: insetLeft + (availWidth - lineWidth) * 0.5
    case .right: insetLeft + (availWidth - lineWidth)
    default: insetLeft
    }
  }

  /// Resolves the font's cmap glyph for `U+2026` (Horizontal Ellipsis) without CoreText's Latin
  /// `locl` substitution, matching Blink's `LineTruncator::SetupEllipsis` (script Common / DFLT).
  static func cmapEllipsisGlyph(for font: CTFont) -> (font: CTFont, glyph: CGGlyph, advance: CGFloat)? {
    var ch: UniChar = 0x2026
    var glyph: CGGlyph = 0
    var resolvedFont = font
    if !CTFontGetGlyphsForCharacters(font, &ch, &glyph, 1) || glyph == 0 {
      let fallback = CTFontCreateForString(font, "…" as CFString, CFRange(location: 0, length: 1))
      guard CTFontGetGlyphsForCharacters(fallback, &ch, &glyph, 1), glyph != 0 else { return nil }
      resolvedFont = fallback
    }
    var adv = CGSize.zero
    CTFontGetAdvancesForGlyphs(resolvedFont, .horizontal, &glyph, &adv, 1)
    return (resolvedFont, glyph, adv.width)
  }

  /// Word-boundary line clamp matching Chromium `-webkit-line-clamp` (and Android/GPUI):
  /// wraps at word boundaries first via CoreText, then appends `…` to the final clamped line.
  /// Returns `(displayedText, clampedPrefixWithoutEllipsis)`. `clampedPrefix` is non-nil only when
  /// truncation occurred and an ellipsis was inserted.
  ///
  /// With `cutAtLetter` (`CUT_AT_LETTER` in bake-host, `white-space: nowrap`) the text is one line, cut
  /// behind the last letter that has room beside the sign. The first letter stays also without room.
  static func clampDisplayString(
    text str: String,
    maxLines rawMaxLines: UInt8,
    ellipsis: Bool,
    cutAtLetter: Bool = false,
    availWidth: CGFloat,
    primaryFont: CTFont,
    fullAttributed: NSAttributedString? = nil,
    fullTypesetter: CTTypesetter? = nil,
    shapedLine: (NSAttributedString) -> CTLine = { CTLineCreateWithAttributedString($0) },
    makeAttributed: (String) -> NSAttributedString
  ) -> (displayed: String, clampedPrefix: String?) {
    guard rawMaxLines > 0, ellipsis, !str.isEmpty, availWidth.isFinite, availWidth > 1 else {
      return (str, nil)
    }
    let maxLines = Int(rawMaxLines)
    let nsStr = str as NSString
    let totalLen = nsStr.length
    let attr = fullAttributed ?? makeAttributed(str)
    let snapTolerance: Double = 0.55
    if maxLines == 1 && !str.contains("\n") {
      let fullLine = shapedLine(attr)
      if CTLineGetTypographicBounds(fullLine, nil, nil, nil) <= Double(availWidth) + snapTolerance {
        return (str, nil)
      }
    }
    let typesetter = fullTypesetter ?? CTTypesetterCreateWithAttributedString(attr)
    var lineStart = 0
    var lastStart = 0
    var lastEnd = 0
    var lineCount = 0
    while !cutAtLetter && lineStart < totalLen && lineCount < maxLines {
      if lineCount + 1 == maxLines && maxLines > 1 {
        let remLen = totalLen - lineStart
        let remStr = nsStr.substring(with: NSRange(location: lineStart, length: remLen))
        if !remStr.contains("\n") {
          let remLine = shapedLine(makeAttributed(remStr))
          if CTLineGetTypographicBounds(remLine, nil, nil, nil) <= Double(availWidth) + snapTolerance {
            return (str, nil)
          }
        }
      }
      let count = CTTypesetterSuggestLineBreak(typesetter, lineStart, Double(availWidth))
      if count <= 0 { break }
      lastStart = lineStart
      lastEnd = min(totalLen, lineStart + count)
      lineStart = lastEnd
      lineCount += 1
    }
    if !cutAtLetter && lineStart >= totalLen {
      return (str, nil)
    }
    if cutAtLetter {
      // The letters that have room without the sign, and one more. The loop below measures them as they are drawn.
      lastEnd = max(1, CTTypesetterSuggestClusterBreak(typesetter, 0, Double(availWidth)))
      if lastEnd < totalLen { lastEnd = NSMaxRange(nsStr.rangeOfComposedCharacterSequence(at: lastEnd)) }
      let lineBreak = nsStr.rangeOfCharacter(from: .newlines).location
      lastEnd = min(lastEnd, totalLen, lineBreak == NSNotFound ? totalLen : lineBreak)
    }
    let prefix = nsStr.substring(to: lastStart)
    var last = nsStr.substring(with: NSRange(location: lastStart, length: lastEnd - lastStart))
    while last.hasSuffix("\n") || last.hasSuffix("\r") {
      last.removeLast()
    }
    let ellAdv: Double = cmapEllipsisGlyph(for: primaryFont).map { Double($0.advance) }
      ?? CTLineGetTypographicBounds(
        CTLineCreateWithAttributedString(
          CFAttributedStringCreate(nil, "…" as CFString, [kCTFontAttributeName: primaryFont] as CFDictionary)!
        ),
        nil,
        nil,
        nil
      )
    let limit = Double(availWidth) + 0.01
    while cutAtLetter ? last.count > 1 : !last.isEmpty {
      let line = shapedLine(makeAttributed(last))
      let w = CTLineGetTypographicBounds(line, nil, nil, nil) + ellAdv
      if w <= limit { break }
      last.removeLast()
    }
    let clamped = prefix + last
    return (clamped + "…", clamped)
  }
}
