#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

@MainActor
extension BakeText {
  var textScale: Double {
    max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
  }

  /// Vertical/horizontal overflow padding (pt) needed when an unclipped CoreText label's
  /// ascender/descender, underline, or text-shadow extends beyond `bounds`.
  func computeTextOverflowPadding() -> BakeTextOverflowPadding {
    if let inline = inlinePaint {
      guard bounds.height > 0.5 else { return .zero }
      let shadowPad = textShadows.isEmpty ? BakeTextOverflowPadding.zero : BakeTextOverflowPadding.forShadows(
        textShadows, clamped: false, hasEffects: effectsOverlay != nil, requiresCoreText: true
      )
      guard !clipsToBounds else { return shadowPad }
      var padL = shadowPad.left
      var padT = shadowPad.top
      var padR = shadowPad.right
      var padB = shadowPad.bottom
      let pieces = inline.fragments.map(\.rect)
      let sides = BakeTextLayoutLogic.sideOverflow(of: pieces, insetLeft: contentInsets.left, width: bounds.width)
      if sides.left > 0 { padL = max(padL, sides.left) }
      if sides.right > 0 { padR = max(padR, sides.right) }
      let rows = BakeTextLayoutLogic.rowOverflow(of: pieces, insetTop: contentInsets.top, height: bounds.height)
      padT = max(padT, rows.top)
      padB = max(padB, rows.bottom)
      for box in inline.boxes {
        guard box.rect.width > 0, box.rect.height > 0, box.opacity > 0.001 else { continue }
        if box.rect.minX < 0 { padL = max(padL, ceil(-box.rect.minX)) }
        if box.rect.minY < 0 { padT = max(padT, ceil(-box.rect.minY)) }
        if box.rect.maxX > bounds.width { padR = max(padR, ceil(box.rect.maxX - bounds.width)) }
        if box.rect.maxY > bounds.height { padB = max(padB, ceil(box.rect.maxY - bounds.height)) }
      }
      return BakeTextOverflowPadding(
        left: padL, top: padT, right: padR, bottom: padB,
        forceOverlay: shadowPad.forceOverlay
      )
    }
    let needsCoreTextTypography = underlineOffset != nil || fontVariantNumeric != 0
    guard !hasStyledRuns, !rawText.isEmpty,
          bounds.height > 0.5,
          let f = font,
          let meta = lastMeta,
          clampedPrefix == nil || (meta.text_decoration & 1) != 0,
          textAlignment != .justified || needsCoreTextTypography
    else { return .zero }

    let hasCustomFace = !customFontFamilyCSV.isEmpty
      && BakeBundleFonts.current.hasCustomMatch(
        familiesCSV: customFontFamilyCSV,
        defaultFamily: BakeFontRegistry.defaultFamily,
        text: rawText
      )
    var padding = BakeTextOverflowPadding.forShadows(
      textShadows, clamped: clampedPrefix != nil, hasEffects: effectsOverlay != nil,
      requiresCoreText: hasCustomFace || needsCoreTextTypography
    )
    guard !clipsToBounds else { return padding }

    let scale = textScale
    let activeCTFont: CTFont = hasCustomFace
      ? (BakeBundleFonts.current.firstAvailableFont(
          familiesCSV: customFontFamilyCSV,
          size: CGFloat(meta.font_size),
          weight: meta.weight,
          italic: meta.italic != 0,
          synthesis: fontSynthesis,
          fallbackFont: f as CTFont,
          fontVariantNumeric: fontVariantNumeric
        )?.font ?? (f as CTFont))
      : (f as CTFont)
    let (firstBaselineY, lineH, ascent, descent) = lineMetrics(activeCTFont, meta: meta, scale: scale)
    let drawnBaselineY = BakeTextLayoutLogic.deviceRow(firstBaselineY, scale: scale)
    let availW = max(0, bounds.width - contentInsets.left - contentInsets.right)
    let isSingle: Bool
    if rawText.utf8.contains(0x0A) {
      isSingle = false
    } else {
      var probeAttrs: [NSAttributedString.Key: Any] = [.font: activeCTFont]
      if meta.direction == 1 {
        let ps = NSMutableParagraphStyle()
        ps.baseWritingDirection = .rightToLeft
        probeAttrs[.paragraphStyle] = ps
      }
      let probe = NSAttributedString(string: rawText, attributes: probeAttrs)
      let probeLine = BakeTextLines.shared.paragraph(probe, scale: scale).line
      let rawW = CGFloat(CTLineGetTypographicBounds(probeLine, nil, nil, nil))
      let hasTracking = abs(meta.letter_spacing) > 0.01
      let probeW = hasTracking ? max(0, rawW + CGFloat(CTLineGetGlyphCount(probeLine)) * CGFloat(meta.letter_spacing)) : rawW
      // A non-wrapping line may paint into the padding and past the label's backing store.
      if lastMaxLines == 1, !lastEllipsis, probeW > availW {
        let excess = ceil(max(0, probeW - availW - (meta.direction == 1 ? contentInsets.left : contentInsets.right)))
        padding = BakeTextOverflowPadding(
          left: padding.left + (meta.direction == 1 ? excess : 0), top: padding.top,
          right: padding.right + (meta.direction == 1 ? 0 : excess), bottom: padding.bottom,
          forceOverlay: padding.forceOverlay
        )
      }
      isSingle = BakeTextLayoutLogic.isSingleLineFit(
        hasNewline: false,
        maxLines: lastMaxLines,
        lineWidth: probeW,
        availWidth: availW,
        availHeight: bounds.height,
        lineHeight: lineH
      )
    }
    let underline = (meta.text_decoration & 1) != 0 ? BakeTextTypography.computeUnderlineRect(
      baselineY: underlineBaseline(firstBaselineY, scale: scale), fontSize: CGFloat(meta.font_size),
      explicitOffset: underlineOffset
    ) : nil
    if isSingle {
      return padding.includingLine(boundsHeight: bounds.height, baseline: drawnBaselineY,
                                   ascent: ascent, descent: descent, underline: underline)
    }
    // Without width there is one character on each line, and all of it is outside the box.
    if availW < 1, lastMaxLines != 1 {
      let excess = ceil(CGFloat(meta.font_size))
      padding = BakeTextOverflowPadding(
        left: padding.left + (meta.direction == 1 ? excess : 0), top: padding.top,
        right: padding.right + (meta.direction == 1 ? 0 : excess), bottom: padding.bottom,
        forceOverlay: padding.forceOverlay
      )
    }
    let rows = BakeTextLayoutLogic.rowOverflow(
      firstBaseline: firstBaselineY, ascent: ascent, descent: descent, lineHeight: lineH,
      contentHeight: bounds.height - contentInsets.top - contentInsets.bottom, height: bounds.height
    )
    padding = BakeTextOverflowPadding(
      left: padding.left, top: max(padding.top, rows.top),
      right: padding.right, bottom: max(padding.bottom, rows.bottom),
      forceOverlay: padding.forceOverlay
    )
    guard let underline else { return padding }
    let topEdge = underline.top - 1
    let ul = BakeTextTypography.computeUnderlineRect(
      baselineY: 0, fontSize: CGFloat(meta.font_size), explicitOffset: underlineOffset
    )
    let extraBelowBaseline = ul.bottom + 1
    let lineClearance = min(CGFloat(descent), max(0, CGFloat(lineH) - (firstBaselineY - contentInsets.top)))
    let clearance = lineClearance + contentInsets.bottom
    return BakeTextOverflowPadding(
      left: padding.left,
      top: topEdge < 0 ? max(padding.top, ceil(-topEdge)) : padding.top,
      right: padding.right,
      bottom: extraBelowBaseline > clearance ? max(padding.bottom, ceil(extraBelowBaseline - clearance)) : padding.bottom,
      forceOverlay: padding.forceOverlay
    )
  }

  func singleLineToleranceWidth(for availWidth: CGFloat) -> CGFloat {
    guard let txt = text, let f = font else { return 0 }
    return BakeTextLayoutLogic.singleLineToleranceWidth(
      text: txt,
      maxLines: lastMaxLines,
      fontPointSize: f.pointSize,
      availWidth: availWidth,
      ctFont: f as CTFont
    )
  }

  /// Blink's floored device-pixel baseline below the top of a line box of height `lineH` at `scale`. The inset
  /// above it stays exact: `deviceRow` rounds the baseline of each line once, with the lines above.
  private func lineMetrics(_ font: CTFont, meta: bake_text_meta, scale: Double)
    -> (baselineY: CGFloat, lineHeight: Double, ascent: Double, descent: Double) {
    let m = BakeTextMeasure.metrics(font, scale: scale)
    let b = BakeTextLayoutLogic.blinkFirstLineBaseline(
      ascent: m.ascent, descent: m.descent, normalLineHeight: m.normalLineHeight,
      metaLineHeight: meta.line_height, insetTop: contentInsets.top, scale: scale
    )
    return (b.baselineY, b.lineHeight, m.ascent, m.descent)
  }

  // iOS caches glyph masks at whole device pixels and rounds origins down. On high-density
  // screens, try rounding to nearest and nearby phases within an eighth of a pixel.
  // Keep fractional rasterization if the advance-weighted line would move by more
  // than a tenth of a pixel. Smaller fonts use a different quantization grid.
  private func cachedGlyphOffset(_ line: CTLine, x: CGFloat, width: CGFloat, meta: bake_text_meta, matrix: CGAffineTransform) -> CGFloat? {
    #if targetEnvironment(macCatalyst)
    return nil
    #else
    guard BakeFontRegistry.defaultFamily == nil, fontVariantNumeric == 0, meta.italic == 0, meta.letter_spacing == 0,
          matrix.a == 3, CGFloat(meta.font_size) * matrix.a >= 36, matrix.d == -matrix.a, matrix.b == 0, matrix.c == 0,
          width > 0, rawText.utf8.allSatisfy({ $0 > 32 && $0 < 127 }),
          let run = (CTLineGetGlyphRuns(line) as? [CTRun])?.first,
          CTRunGetGlyphCount(run) == CTLineGetGlyphCount(line),
          let positions = CTRunGetPositionsPtr(run) else { return nil }

    let count = CTRunGetGlyphCount(run)
    let start = x * matrix.a + matrix.tx
    phases: for phase: CGFloat in [0.5, 0.4375, 0.5625, 0.375, 0.625] {
      var drift: CGFloat = 0
      for i in 0..<count {
        let origin = start + positions[i].x * matrix.a
        let shifted = origin + phase
        // Rounding near a pixel boundary is sensitive to Core Graphics' fixed-point conversion.
        if abs(shifted - shifted.rounded()) < 1.0 / 128 { continue phases }
        let advance = (i + 1 == count ? width : positions[i + 1].x) - positions[i].x
        drift += (floor(shifted) - origin) * advance
      }
      if abs(drift) <= width / 10 { return phase / matrix.a }
    }
    return nil
    #endif
  }

  /// Draws a `CTLine` shaped without `.kern`/`.tracking` (preserving GPOS kerning tables) while
  /// adding CSS `letter-spacing` after each glyph and painting CSS `text-shadow` layers underneath.
  func drawCTLine(_ line: CTLine, at origin: CGPoint, letterSpacing: Float, color: UIColor, in ctx: CGContext) {
    func paint(_ drawGlyphs: () -> Void) {
      ctx.setFillColor(color.cgColor)
      drawTextShadows(baseline: origin.y, fontSize: CGFloat(lastMeta?.font_size ?? 0), in: ctx, drawGlyphs)
      drawGlyphs()
    }
    if abs(letterSpacing) <= 0.01 {
      paint {
        ctx.textPosition = origin
        CTLineDraw(line, ctx)
      }
      return
    }
    let ls = CGFloat(letterSpacing)
    let runs = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
    paint {
      var glyphIndex = 0
      for run in runs {
        let count = CTRunGetGlyphCount(run)
        guard count > 0 else { continue }
        let runAttrs = CTRunGetAttributes(run) as NSDictionary
        guard let runFontObj = runAttrs[kCTFontAttributeName as String] else {
          glyphIndex += count
          continue
        }
        let runFont = runFontObj as! CTFont
        var glyphs = [CGGlyph](repeating: 0, count: count)
        var positions = [CGPoint](repeating: .zero, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
        for i in 0..<count {
          positions[i].x += origin.x + CGFloat(glyphIndex + i) * ls
          positions[i].y += origin.y
        }
        CTFontDrawGlyphs(runFont, &glyphs, &positions, count, ctx)
        glyphIndex += count
      }
    }
  }

  /// Builds an attributed string for `str` using custom `@font-face` runs when matched, else `baseAttrs`.
  func makeCoreTextAttributedString(
    _ str: String,
    meta: bake_text_meta,
    fallbackFont: UIFont,
    baseAttrs: [NSAttributedString.Key: Any]
  ) -> (attr: NSAttributedString, primaryFont: CTFont, isCustom: Bool) {
    if !customFontFamilyCSV.isEmpty,
       BakeBundleFonts.current.hasCustomMatch(
         familiesCSV: customFontFamilyCSV,
         defaultFamily: BakeFontRegistry.defaultFamily,
         text: str
       )
    {
      var extraAttrs = baseAttrs
      extraAttrs.removeValue(forKey: .font)
      if let built = BakeBundleFonts.current.buildAttributedString(
        text: str,
        familiesCSV: customFontFamilyCSV,
        size: CGFloat(meta.font_size),
        weight: meta.weight,
        italic: meta.italic != 0,
        synthesis: fontSynthesis,
        fallbackFont: fallbackFont as CTFont,
        extraAttrs: extraAttrs,
        fontVariantNumeric: fontVariantNumeric
      ) {
        resolvedFontFamily = built.primaryFamily
        return (built.attributed, built.primaryFont, true)
      }
    }
    return (NSAttributedString(string: str, attributes: baseAttrs), fallbackFont as CTFont, false)
  }

  func underlineBaseline(_ exact: CGFloat, scale: Double) -> CGFloat {
    BakeTextLayoutLogic.underlineBaseline(exact, scale: scale, givenOffset: underlineOffset != nil)
  }

  /// Draws single-line or wrapped LTR/RTL text with CoreText and Blink's device-pixel
  /// baseline and line step, preventing UILabel from dropping the last line when a snapped box
  /// height is a subpixel shorter than `UIFont.lineHeight * lineCount`.
  func drawCoreTextDecorations(
    textDecoration: UInt8,
    font: CTFont,
    fontSize: Float,
    color: UIColor,
    lineX: CGFloat,
    lineWidth: CGFloat,
    baselineY: CGFloat,
    underlineBaselineY: CGFloat,
    scale: Double,
    in ctx: CGContext
  ) {
    guard (textDecoration & 3) != 0, lineWidth > 0.5 else { return }
    let s = CGFloat(max(1.0, scale))
    ctx.setFillColor(color.cgColor)
    if (textDecoration & 1) != 0 {
      let ul = BakeTextTypography.computeUnderlineRect(
        baselineY: underlineBaselineY,
        fontSize: CGFloat(fontSize),
        explicitOffset: underlineOffset
      )
      ctx.fill(CGRect(x: lineX, y: bounds.height - ul.top - ul.height, width: lineWidth, height: ul.height))
    }
    if (textDecoration & 2) != 0 {
      let rawThick = max(1.0, CGFloat(CTFontGetUnderlineThickness(font)))
      let thick = max(1.0, round(rawThick * s)) / s
      let xH = CGFloat(CTFontGetXHeight(font))
      let stMid = baselineY - (xH > 0 ? xH * 0.5 : CGFloat(fontSize) * 0.3)
      let stTop = round((stMid - thick * 0.5) * s) / s
      ctx.fill(CGRect(x: lineX, y: bounds.height - stTop - thick, width: lineWidth, height: thick))
    }
  }

  func drawCoreText(in rect: CGRect, ctx: CGContext) -> Bool {
    guard clampedPrefix == nil,
          !rawText.isEmpty,
          let f = font,
          let meta = lastMeta,
          textAlignment != .justified || underlineOffset != nil || fontVariantNumeric != 0
    else { return false }

    let color = resolvedTextColor
    var baseAttrs: [NSAttributedString.Key: Any] = [.font: f]
    if meta.direction == 1 {
      let ps = NSMutableParagraphStyle()
      ps.baseWritingDirection = .rightToLeft
      baseAttrs[.paragraphStyle] = ps
    }
    let hasTracking = abs(meta.letter_spacing) > 0.01

    let availW = max(0, rect.width - contentInsets.left - contentInsets.right)
    let scale = textScale
    let fullBuilt = makeCoreTextAttributedString(rawText, meta: meta, fallbackFont: f, baseAttrs: baseAttrs)
    if !fullBuilt.isCustom {
      resolvedFontFamily = nil
    }
    let (firstBaselineY, lineH, _, _) = lineMetrics(fullBuilt.primaryFont, meta: meta, scale: scale)
    let alignKind = BakeTextAlignmentKind(textAlignment)

    let hasNewline = rawText.utf8.contains(0x0A)
    if !hasNewline {
      let line = BakeTextLines.shared.paragraph(fullBuilt.attr, scale: scale).line
      let baseW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let glyphCount = CTLineGetGlyphCount(line)
      let lineW = hasTracking ? max(0, baseW + CGFloat(glyphCount) * CGFloat(meta.letter_spacing)) : baseW
      let availH = max(0, rect.height - contentInsets.top - contentInsets.bottom)
      let fitsSingleLine = BakeTextLayoutLogic.isSingleLineFit(
        hasNewline: false,
        maxLines: lastMaxLines,
        lineWidth: lineW,
        availWidth: availW,
        availHeight: availH,
        lineHeight: lineH
      )
      if fitsSingleLine {
        let baselineY = BakeTextLayoutLogic.deviceRow(firstBaselineY, scale: scale)
        let lineX = BakeTextLayoutLogic.alignedLineX(
          alignment: lastMaxLines == 1 && lineW > availW ? (meta.direction == 1 ? .right : .left) : alignKind,
          insetLeft: contentInsets.left,
          availWidth: availW,
          lineWidth: lineW
        )

        ctx.saveGState()
        ctx.setShouldSubpixelPositionFonts(true)
        let offset = !fullBuilt.isCustom && !hasTracking && lineW <= availW && f.lineHeight <= rect.height
          ? cachedGlyphOffset(line, x: lineX, width: lineW, meta: meta, matrix: ctx.ctm)
          : nil
        ctx.setShouldSubpixelQuantizeFonts(offset != nil)
        ctx.textMatrix = .identity
        ctx.translateBy(x: 0, y: bounds.height)
        ctx.scaleBy(x: 1, y: -1)
        let drawX = lineX + (offset ?? 0)
        drawCTLine(
          line,
          at: CGPoint(x: drawX, y: bounds.height - baselineY),
          letterSpacing: meta.letter_spacing,
          color: color,
          in: ctx
        )
        if (meta.text_decoration & 3) != 0 {
          let trailingW = CGFloat(CTLineGetTrailingWhitespaceWidth(line))
          drawCoreTextDecorations(
            textDecoration: meta.text_decoration,
            font: fullBuilt.primaryFont,
            fontSize: meta.font_size,
            color: color,
            lineX: drawX,
            lineWidth: max(0, lineW - trailingW),
            baselineY: baselineY,
            underlineBaselineY: underlineBaseline(firstBaselineY, scale: scale),
            scale: scale,
            in: ctx
          )
        }
        ctx.restoreGState()
        #if BAKE_DRAWN_LINES
        recordDrawnLines(1)
        #endif
        return true
      }
    }

    var wrapAttrs = baseAttrs
    if hasTracking { wrapAttrs[.tracking] = CGFloat(meta.letter_spacing) }
    let maxLinesLimit = lastMaxLines > 0 ? Int(lastMaxLines) : Int.max
    var lines: [CTLine] = []
    let paragraphs = rawText.split(separator: "\n", omittingEmptySubsequences: false)
    outer: for para in paragraphs {
      if lines.count >= maxLinesLimit { break }
      let paraStr = String(para)
      if paraStr.isEmpty {
        lines.append(CTLineCreateWithAttributedString(NSAttributedString(string: "", attributes: baseAttrs)))
        continue
      }
      let attrStr: NSAttributedString
      if fullBuilt.isCustom {
        let mut = NSMutableAttributedString(attributedString: makeCoreTextAttributedString(paraStr, meta: meta, fallbackFont: f, baseAttrs: baseAttrs).attr)
        if hasTracking {
          mut.addAttribute(.tracking, value: CGFloat(meta.letter_spacing), range: NSRange(location: 0, length: mut.length))
        }
        attrStr = mut
      } else {
        attrStr = NSAttributedString(string: paraStr, attributes: wrapAttrs)
      }
      let typesetter = BakeTextLines.shared.paragraph(attrStr, scale: scale).typesetter
      let totalLen = (paraStr as NSString).length
      var start = 0
      while start < totalLen {
        if lines.count >= maxLinesLimit { break outer }
        let count = BakeTextLayoutLogic.lineLength(
          typesetter, of: paraStr as NSString, from: start, width: Double(availW) + 0.05
        )
        if hasTracking {
          let sub = (paraStr as NSString).substring(with: NSRange(location: start, length: count))
          let subAttr = makeCoreTextAttributedString(sub, meta: meta, fallbackFont: f, baseAttrs: baseAttrs).attr
          lines.append(BakeTextLines.shared.paragraph(subAttr, scale: scale).line)
        } else {
          lines.append(CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count)))
        }
        start += count
      }
    }
    guard !lines.isEmpty else { return false }

    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for (idx, line) in lines.enumerated() {
      let fullW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let trailingW = CGFloat(CTLineGetTrailingWhitespaceWidth(line))
      let extraTracking = hasTracking ? CGFloat(CTLineGetGlyphCount(line)) * CGFloat(meta.letter_spacing) : 0
      let visibleW = max(0, fullW - trailingW + extraTracking)
      // A line that does not fit starts at the start edge, however the text is aligned.
      let sticksOut = visibleW > availW + 0.05
      let lineX = BakeTextLayoutLogic.alignedLineX(
        alignment: sticksOut ? (meta.direction == 1 ? .right : .left) : alignKind,
        insetLeft: contentInsets.left,
        availWidth: availW,
        lineWidth: visibleW
      )
      let exactBaselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
      let baselineY = BakeTextLayoutLogic.deviceRow(exactBaselineY, scale: scale)
      drawCTLine(
        line,
        at: CGPoint(x: lineX, y: bounds.height - baselineY),
        letterSpacing: meta.letter_spacing,
        color: color,
        in: ctx
      )
      if (meta.text_decoration & 3) != 0 {
        drawCoreTextDecorations(
          textDecoration: meta.text_decoration,
          font: fullBuilt.primaryFont,
          fontSize: meta.font_size,
          color: color,
          lineX: lineX,
          lineWidth: visibleW,
          baselineY: baselineY,
          underlineBaselineY: underlineBaseline(exactBaselineY, scale: scale),
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
    #if BAKE_DRAWN_LINES
    recordDrawnLines(lines.count)
    #endif
    return true
  }

  /// Draws clamped text whose trailing ellipsis was inserted by truncation (`clampedPrefix != nil`)
  /// using CoreText + the cmap `U+2026` glyph so CoreText does not substitute a baseline `locl` glyph.
  func drawClampedWithCmapEllipsis(in rect: CGRect, ctx: CGContext) -> Bool {
    guard let prefixStr = clampedPrefix,
          let f = font,
          let meta = lastMeta
    else { return false }

    let color = resolvedTextColor
    var attrs: [NSAttributedString.Key: Any] = [.font: f]
    if meta.direction == 1 {
      let ps = NSMutableParagraphStyle()
      ps.baseWritingDirection = .rightToLeft
      attrs[.paragraphStyle] = ps
    }
    if (meta.text_decoration & 2) != 0 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
    if abs(meta.letter_spacing) > 0.01 { attrs[.tracking] = CGFloat(meta.letter_spacing) }

    let (attrStr, primaryCTFont, _) = makeCoreTextAttributedString(prefixStr, meta: meta, fallbackFont: f, baseAttrs: attrs)
    guard let (ellFont, ellGlyph, ellAdv) = BakeTextLayoutLogic.cmapEllipsisGlyph(for: primaryCTFont) else { return false }

    let availW = max(0, rect.width - contentInsets.left - contentInsets.right)
    let scale = textScale
    let (firstBaselineY, lineH, _, _) = lineMetrics(primaryCTFont, meta: meta, scale: scale)
    let alignKind = BakeTextAlignmentKind(textAlignment)

    let maxLines = max(1, Int(lastMaxLines))
    var lines: [CTLine] = []
    let prefix = BakeTextLines.shared.paragraph(attrStr, scale: scale)
    if maxLines == 1 || !prefixStr.contains("\n") && CTLineGetTypographicBounds(prefix.line, nil, nil, nil) <= Double(availW) + 0.5 {
      lines = [prefix.line]
    } else {
      let typesetter = prefix.typesetter
      let totalLen = (prefixStr as NSString).length
      var start = 0
      while start < totalLen && lines.count < maxLines {
        let count = lines.count + 1 == maxLines
          ? (totalLen - start)
          : CTTypesetterSuggestLineBreak(typesetter, start, Double(availW))
        if count <= 0 { break }
        lines.append(CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count)))
        start += count
      }
      if lines.isEmpty {
        lines = [prefix.line]
      }
    }

    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for (idx, line) in lines.enumerated() {
      let isLast = idx == lines.count - 1
      let lineW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let totalW = lineW + (isLast ? ellAdv : 0)
      let lineX = BakeTextLayoutLogic.alignedLineX(
        alignment: alignKind,
        insetLeft: contentInsets.left,
        availWidth: availW,
        lineWidth: totalW
      )
      let exactBaselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
      let baselineY = BakeTextLayoutLogic.deviceRow(exactBaselineY, scale: scale)
      let yUp = bounds.height - baselineY
      ctx.setFillColor(color.cgColor)
      if isLast && meta.direction == 1 {
        ctx.textPosition = CGPoint(x: lineX, y: yUp)
        var g = ellGlyph
        var pos = CGPoint.zero
        CTFontDrawGlyphs(ellFont, &g, &pos, 1, ctx)
        ctx.textPosition = CGPoint(x: lineX + ellAdv, y: yUp)
        CTLineDraw(line, ctx)
      } else {
        ctx.textPosition = CGPoint(x: lineX, y: yUp)
        CTLineDraw(line, ctx)
        if isLast {
          ctx.setFillColor(color.cgColor)
          ctx.textPosition = CGPoint(x: lineX + lineW, y: yUp)
          var g = ellGlyph
          var pos = CGPoint.zero
          CTFontDrawGlyphs(ellFont, &g, &pos, 1, ctx)
        }
      }
      if (meta.text_decoration & 1) != 0 {
        drawCoreTextDecorations(
          textDecoration: 1,
          font: primaryCTFont,
          fontSize: meta.font_size,
          color: color,
          lineX: lineX,
          lineWidth: totalW,
          baselineY: baselineY,
          underlineBaselineY: underlineBaseline(exactBaselineY, scale: scale),
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
    #if BAKE_DRAWN_LINES
    recordDrawnLines(lines.count)
    #endif
    return true
  }

  /// Word-boundary line clamp matching Chromium `-webkit-line-clamp` (and Android/GPUI):
  /// wraps at word boundaries first via CoreText, then appends `…` to the final clamped line
  /// instead of UILabel's mid-word tail truncation.
  ///
  /// With inline paint the core has cut the text, and the label draws the core's pieces.
  func displayStringForCurrentWidth(_ str: String, font: UIFont, letterSpacing: Float) -> (String, String?) {
    if hasInlinePaint { return (str, nil) }
    guard lastMaxLines > 0, lastEllipsis, !str.isEmpty else { return (str, nil) }
    let availWidth = bounds.width - contentInsets.left - contentInsets.right
    guard availWidth > 1 else { return (str, nil) }
    var measureAttrs: [NSAttributedString.Key: Any] = [.font: font]
    if abs(letterSpacing) > 0.01 {
      measureAttrs[.tracking] = CGFloat(letterSpacing)
    }
    let makeAttr: (String) -> (NSAttributedString, CTFont) = { s in
      if let meta = self.lastMeta {
        let res = self.makeCoreTextAttributedString(s, meta: meta, fallbackFont: font, baseAttrs: measureAttrs)
        return (res.attr, res.primaryFont)
      }
      return (NSAttributedString(string: s, attributes: measureAttrs), font as CTFont)
    }
    let (fullAttr, primaryCTFont) = makeAttr(str)
    return BakeTextLayoutLogic.clampDisplayString(
      text: str,
      maxLines: lastMaxLines,
      ellipsis: lastEllipsis,
      availWidth: availWidth,
      primaryFont: primaryCTFont,
      fullAttributed: fullAttr,
      fullTypesetter: BakeTextLines.shared.paragraph(fullAttr, scale: textScale).typesetter,
      shapedLine: { BakeTextLines.shared.paragraph($0, scale: self.textScale).line },
      makeAttributed: { makeAttr($0).0 }
    )
  }
}
#endif
