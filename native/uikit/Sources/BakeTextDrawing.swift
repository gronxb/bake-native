#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// One per-line text fragment produced by `bake-core`'s multi-run CSS IFC (`inline_ifc.rs`).
struct BakeInlineFragment: Equatable, Sendable {
  let x: CGFloat
  let y: CGFloat
  let w: CGFloat
  let h: CGFloat
  let insetTop: CGFloat
  let insetRight: CGFloat
  let insetBottom: CGFloat
  let insetLeft: CGFloat
  let text: String
}

@MainActor
extension BakeText {
  /// Vertical/horizontal overflow padding (pt) needed when an unclipped CoreText label's
  /// ascender/descender, underline, or text-shadow extends beyond `bounds`.
  func computeTextOverflowPadding() -> BakeTextOverflowPadding {
    let needsCoreTextTypography = underlineOffset != nil || fontVariantNumeric != 0
    let hasText = !rawText.isEmpty || inlineFragments.contains(where: { !$0.text.isEmpty })
    guard hasText,
          bounds.width > 0.5,
          bounds.height > 0.5,
          let f = font,
          let meta = lastMeta,
          clampedPrefix == nil || (meta.text_decoration & 1) != 0,
          textAlignment != .justified || needsCoreTextTypography
    else { return .zero }

    let hasCustomFace = !customFontFamilyCSV.isEmpty
      && BakeFontFaceRegistry.shared.hasCustomMatch(
        familiesCSV: customFontFamilyCSV,
        defaultFamily: BakeFontRegistry.defaultFamily,
        text: rawText.isEmpty ? nil : rawText
      )
    let hasEffects = effectsOverlay != nil
    let shadowPad = BakeTextLayoutLogic.shadowOverflowPadding(shadows: textShadows)
    let padLeft = shadowPad.left
    var padTop = shadowPad.top
    let padRight = shadowPad.right
    var padBottom = shadowPad.bottom

    if !clipsToBounds {
      let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
      let activeCTFont: CTFont = hasCustomFace
        ? (BakeFontFaceRegistry.shared.firstAvailableFont(
            familiesCSV: customFontFamilyCSV,
            size: CGFloat(meta.font_size),
            weight: meta.weight,
            italic: meta.italic != 0,
            synthesis: fontSynthesis,
            fallbackFont: f as CTFont,
            fontVariantNumeric: fontVariantNumeric
          )?.font ?? (f as CTFont))
        : (f as CTFont)
      let m = BakeTextMeasure.metrics(activeCTFont, scale: scale)
      if !inlineFragments.isEmpty {
        let lineH = meta.line_height > 0.5 ? Double(meta.line_height) : m.normalLineHeight
        let leading = lineH - (m.ascent + m.descent)
        let deviceLeading = (leading * scale * 64.0).rounded() / 64.0
        let blinkAbove = floor(deviceLeading / 2.0) / scale
        let baselineOffset = CGFloat(((blinkAbove + m.ascent) * scale).rounded() / scale)
        for frag in inlineFragments where !frag.text.isEmpty {
          let baselineY = frag.y + frag.insetTop + baselineOffset
          var topEdge = baselineY - CGFloat(m.ascent) - 1.0
          var bottomEdge = baselineY + CGFloat(m.descent) + 2.0
          if (meta.text_decoration & 1) != 0 {
            let ul = BakeTextTypography.computeUnderlineRect(
              baselineY: baselineY,
              fontSize: CGFloat(meta.font_size),
              explicitOffset: underlineOffset
            )
            topEdge = min(topEdge, ul.top - 1.0)
            bottomEdge = max(bottomEdge, ul.bottom + 1.0)
          }
          if topEdge < 0 { padTop = max(padTop, ceil(-topEdge)) }
          if bottomEdge > bounds.height { padBottom = max(padBottom, ceil(bottomEdge - bounds.height)) }
        }
      } else {
        let (firstBaselineY, lineH) = blinkFirstLineBaselineY(ctFont: activeCTFont, meta: meta, scale: scale)
        let availW = max(0, bounds.width - contentInsets.left - contentInsets.right)
        let isSingle: Bool
        if rawText.utf8.contains(0x0A) {
          isSingle = false
        } else if lastMaxLines == 1 {
          isSingle = true
        } else {
          var probeAttrs: [NSAttributedString.Key: Any] = [.font: activeCTFont]
          if meta.direction == 1 {
            let ps = NSMutableParagraphStyle()
            ps.baseWritingDirection = .rightToLeft
            probeAttrs[.paragraphStyle] = ps
          }
          let probeLine = CTLineCreateWithAttributedString(NSAttributedString(string: rawText, attributes: probeAttrs))
          let rawW = CGFloat(CTLineGetTypographicBounds(probeLine, nil, nil, nil))
          let hasTracking = abs(meta.letter_spacing) > 0.01
          let probeW = hasTracking ? max(0, rawW + CGFloat(CTLineGetGlyphCount(probeLine)) * CGFloat(meta.letter_spacing)) : rawW
          isSingle = BakeTextLayoutLogic.isSingleLineFit(
            hasNewline: false,
            maxLines: lastMaxLines,
            lineWidth: probeW,
            availWidth: availW,
            availHeight: bounds.height,
            lineHeight: lineH
          )
        }
        if isSingle {
          var topEdge = firstBaselineY - CGFloat(m.ascent) - 1.0
          var bottomEdge = firstBaselineY + CGFloat(m.descent) + 2.0
          if (meta.text_decoration & 1) != 0 {
            let ul = BakeTextTypography.computeUnderlineRect(
              baselineY: firstBaselineY,
              fontSize: CGFloat(meta.font_size),
              explicitOffset: underlineOffset
            )
            topEdge = min(topEdge, ul.top - 1.0)
            bottomEdge = max(bottomEdge, ul.bottom + 1.0)
          }
          if topEdge < 0 { padTop = max(padTop, ceil(-topEdge)) }
          if bottomEdge > bounds.height { padBottom = max(padBottom, ceil(bottomEdge - bounds.height)) }
        } else if (meta.text_decoration & 1) != 0 {
          let ulFirst = BakeTextTypography.computeUnderlineRect(
            baselineY: firstBaselineY,
            fontSize: CGFloat(meta.font_size),
            explicitOffset: underlineOffset
          )
          let topEdge = ulFirst.top - 1.0
          if topEdge < 0 {
            padTop = max(padTop, ceil(-topEdge))
          }
          let ul = BakeTextTypography.computeUnderlineRect(
            baselineY: 0,
            fontSize: CGFloat(meta.font_size),
            explicitOffset: underlineOffset
          )
          let extraBelowBaseline = ul.bottom + 1.0
          let lineClearance = min(CGFloat(m.descent), max(0, CGFloat(lineH) - (firstBaselineY - contentInsets.top)))
          let clearance = lineClearance + contentInsets.bottom
          if extraBelowBaseline > clearance {
            padBottom = max(padBottom, ceil(extraBelowBaseline - clearance))
          }
        }
      }
    }

    let forceOverlay: Bool
    if clampedPrefix != nil || inlineFragments.count > 1 {
      forceOverlay = hasEffects
    } else {
      forceOverlay = hasEffects || !textShadows.isEmpty || hasCustomFace || needsCoreTextTypography
    }
    return BakeTextOverflowPadding(
      left: padLeft,
      top: padTop,
      right: padRight,
      bottom: padBottom,
      forceOverlay: forceOverlay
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

  /// Renders each `BakeInlineFragment` at its exact `inline_ifc` box with Blink device-pixel
  /// baselines and CoreText shaping (supporting both LTR and RTL inline runs).
  func drawInlineFragments(in ctx: CGContext) {
    guard let f = font, let meta = lastMeta else { return }
    let color = resolvedTextColor
    var baseAttrs: [NSAttributedString.Key: Any] = [
      .font: f,
      .foregroundColor: color,
    ]
    if meta.direction == 1 {
      let ps = NSMutableParagraphStyle()
      ps.baseWritingDirection = .rightToLeft
      baseAttrs[.paragraphStyle] = ps
    }
    let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
    let drawPerFragmentBg = inlineFragments.count > 1
    let bgArgb = lastVisual?.bg_argb ?? 0
    let hasBg = drawPerFragmentBg && ((bgArgb >> 24) & 0xFF) > 0
    let radius = lastVisual.map { CGFloat($0.radius_tl) } ?? 0

    if hasBg {
      ctx.saveGState()
      ctx.setFillColor(bakeColor(bgArgb).cgColor)
      for frag in inlineFragments {
        let r = CGRect(x: frag.x, y: frag.y, width: frag.w, height: frag.h)
        if radius > 0.05 {
          let clampedR = min(radius, min(r.width, r.height) * 0.5)
          ctx.addPath(UIBezierPath(roundedRect: r, cornerRadius: clampedR).cgPath)
          ctx.fillPath()
        } else {
          ctx.fill(r)
        }
      }
      ctx.restoreGState()
    }

    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for frag in inlineFragments {
      guard !frag.text.isEmpty else { continue }
      let built = makeCoreTextAttributedString(frag.text, meta: meta, fallbackFont: f, baseAttrs: baseAttrs)
      let line = CTLineCreateWithAttributedString(built.attr)
      let baseline = BakeTextLayoutLogic.blinkFirstLineBaseline(
        ctFont: built.primaryFont,
        meta: meta,
        insetTop: frag.y + frag.insetTop,
        scale: scale
      )
      let baselineY = baseline.baselineY
      let drawX = frag.x + frag.insetLeft
      drawCTLine(
        line,
        at: CGPoint(x: drawX, y: bounds.height - baselineY),
        letterSpacing: meta.letter_spacing,
        color: color,
        in: ctx
      )
      if (meta.text_decoration & 3) != 0 {
        let baseW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        let trailingW = CGFloat(CTLineGetTrailingWhitespaceWidth(line))
        let hasTracking = abs(meta.letter_spacing) > 0.01
        let lineW = hasTracking ? max(0, baseW + CGFloat(CTLineGetGlyphCount(line)) * CGFloat(meta.letter_spacing)) : baseW
        drawCoreTextDecorations(
          textDecoration: meta.text_decoration,
          font: built.primaryFont,
          fontSize: meta.font_size,
          color: color,
          lineX: drawX,
          lineWidth: max(0, lineW - trailingW),
          baselineY: baselineY,
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
  }

  /// Blink's floored device-pixel baseline below the top of a line box of height `lineH` at `scale`.
  private func blinkFirstLineBaselineY(ctFont f: CTFont, meta: bake_text_meta, scale: Double) -> (baselineY: CGFloat, lineH: Double) {
    let b = BakeTextLayoutLogic.blinkFirstLineBaseline(
      ctFont: f,
      meta: meta,
      insetTop: contentInsets.top,
      scale: scale
    )
    return (b.baselineY, b.lineHeight)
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
  private func drawCTLine(_ line: CTLine, at origin: CGPoint, letterSpacing: Float, color: UIColor, in ctx: CGContext) {
    func strokeOrDraw(_ drawBlock: () -> Void) {
      if !textShadows.isEmpty {
        for s in textShadows.reversed() {
          ctx.saveGState()
          // CoreGraphics shadow offsets live in default user space (y-down in UIKit).
          ctx.setShadow(offset: CGSize(width: s.dx, height: s.dy), blur: s.blur, color: bakeColor(s.argb).cgColor)
          drawBlock()
          ctx.restoreGState()
        }
      }
      drawBlock()
    }
    if abs(letterSpacing) <= 0.01 {
      strokeOrDraw {
        ctx.textPosition = origin
        CTLineDraw(line, ctx)
      }
      return
    }
    let ls = CGFloat(letterSpacing)
    let runs = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
    strokeOrDraw {
      ctx.setFillColor(color.cgColor)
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
       BakeFontFaceRegistry.shared.hasCustomMatch(
         familiesCSV: customFontFamilyCSV,
         defaultFamily: BakeFontRegistry.defaultFamily,
         text: str
       )
    {
      var extraAttrs = baseAttrs
      extraAttrs.removeValue(forKey: .font)
      if extraAttrs[.foregroundColor] == nil {
        extraAttrs[.foregroundColor] = resolvedTextColor
      }
      if let built = BakeFontFaceRegistry.shared.buildAttributedString(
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

  /// Draws single-line or wrapped LTR/RTL text with CoreText and Blink's device-pixel
  /// baseline and line step, preventing UILabel from dropping the last line when a snapped box
  /// height is a subpixel shorter than `UIFont.lineHeight * lineCount`.
  private func drawCoreTextDecorations(
    textDecoration: UInt8,
    font: CTFont,
    fontSize: Float,
    color: UIColor,
    lineX: CGFloat,
    lineWidth: CGFloat,
    baselineY: CGFloat,
    scale: Double,
    in ctx: CGContext
  ) {
    guard (textDecoration & 3) != 0, lineWidth > 0.5 else { return }
    let s = CGFloat(max(1.0, scale))
    ctx.setFillColor(color.cgColor)
    if (textDecoration & 1) != 0 {
      let ul = BakeTextTypography.computeUnderlineRect(
        baselineY: baselineY,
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
    var baseAttrs: [NSAttributedString.Key: Any] = [
      .font: f,
      .foregroundColor: color,
    ]
    if meta.direction == 1 {
      let ps = NSMutableParagraphStyle()
      ps.baseWritingDirection = .rightToLeft
      baseAttrs[.paragraphStyle] = ps
    }
    let hasTracking = abs(meta.letter_spacing) > 0.01

    let availW = max(0, rect.width - contentInsets.left - contentInsets.right)
    let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
    let fullBuilt = makeCoreTextAttributedString(rawText, meta: meta, fallbackFont: f, baseAttrs: baseAttrs)
    if !fullBuilt.isCustom {
      resolvedFontFamily = nil
    }
    let (firstBaselineY, lineH) = blinkFirstLineBaselineY(ctFont: fullBuilt.primaryFont, meta: meta, scale: scale)
    let alignKind = BakeTextAlignmentKind(textAlignment)

    let hasNewline = rawText.utf8.contains(0x0A)
    if !hasNewline {
      let line = CTLineCreateWithAttributedString(fullBuilt.attr)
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
        let lineX = BakeTextLayoutLogic.alignedLineX(
          alignment: alignKind,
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
          at: CGPoint(x: drawX, y: bounds.height - firstBaselineY),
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
            baselineY: firstBaselineY,
            scale: scale,
            in: ctx
          )
        }
        ctx.restoreGState()
        return true
      }
    }

    guard availW > 0.5 else { return false }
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
      let typesetter = CTTypesetterCreateWithAttributedString(attrStr)
      let totalLen = (paraStr as NSString).length
      var start = 0
      while start < totalLen {
        if lines.count >= maxLinesLimit { break outer }
        let count = CTTypesetterSuggestLineBreak(typesetter, start, Double(availW) + 0.05)
        if count <= 0 { break }
        if hasTracking {
          let sub = (paraStr as NSString).substring(with: NSRange(location: start, length: count))
          let subAttr = makeCoreTextAttributedString(sub, meta: meta, fallbackFont: f, baseAttrs: baseAttrs).attr
          lines.append(CTLineCreateWithAttributedString(subAttr))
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
      let lineX = BakeTextLayoutLogic.alignedLineX(
        alignment: alignKind,
        insetLeft: contentInsets.left,
        availWidth: availW,
        lineWidth: visibleW
      )
      let baselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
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
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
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
    var attrs: [NSAttributedString.Key: Any] = [
      .font: f,
      .foregroundColor: color,
    ]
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
    let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
    let (firstBaselineY, lineH) = blinkFirstLineBaselineY(ctFont: primaryCTFont, meta: meta, scale: scale)
    let alignKind = BakeTextAlignmentKind(textAlignment)

    let maxLines = max(1, Int(lastMaxLines))
    var lines: [CTLine] = []
    if maxLines == 1 || !prefixStr.contains("\n") && CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attrStr), nil, nil, nil) <= Double(availW) + 0.5 {
      lines = [CTLineCreateWithAttributedString(attrStr)]
    } else {
      let typesetter = CTTypesetterCreateWithAttributedString(attrStr)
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
        lines = [CTLineCreateWithAttributedString(attrStr)]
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
      let baselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
      let yUp = bounds.height - baselineY
      if isLast && meta.direction == 1 {
        ctx.setFillColor(color.cgColor)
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
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
    return true
  }

  /// Word-boundary line clamp matching Chromium `-webkit-line-clamp` (and Android/GPUI):
  /// wraps at word boundaries first via CoreText, then appends `…` to the final clamped line
  /// instead of UILabel's mid-word tail truncation.
  func displayStringForCurrentWidth(_ str: String, font: UIFont, letterSpacing: Float) -> (String, String?) {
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
      makeAttributed: { makeAttr($0).0 }
    )
  }
}
#endif
