import CBakeNativeRust
import CoreGraphics
import Foundation

/// Unpack a 16-bit 1/64 px LayoutUnit back to logical px.
func bakeUnpackLayoutUnit(_ units: UInt16) -> Float {
  Float(units) / 64.0
}

/// Decoded `INLINE_BOX` (tag 11) + optional `INLINE_BOX_BORDER` (tag 13) in paragraph-view coords.
struct BakeInlineBoxPaint: Equatable {
  let rect: CGRect
  let bgArgb: UInt32
  /// `[top, right, bottom, left]` border colors (zeroed on suppressed/hidden sides).
  var borderColors: SIMD4<UInt32>
  /// `[top, right, bottom, left]` border widths in logical px.
  var borderWidths: SIMD4<Float>
  /// `[top, right, bottom, left]` border styles (`0 = solid`, `1 = dashed`, `2 = dotted`, `3 = none`).
  var borderStyles: SIMD4<UInt8>
  /// Clamped `[tl, tr, br, bl]` corner radii in logical px.
  let radii: SIMD4<Float>
  let opacity: Float
  let backgroundClip: UInt8
  let borderIsRing: Bool

  static func decode(_ item: BakePaintItem) -> BakeInlineBoxPaint {
    let p = item.payload
    let top = bakeUnpackLayoutUnit(UInt16(truncatingIfNeeded: p.6 & 0xFFFF))
    let bottom = bakeUnpackLayoutUnit(UInt16(truncatingIfNeeded: p.6 >> 16))
    let right = bakeUnpackLayoutUnit(UInt16(truncatingIfNeeded: p.7 & 0xFFFF))
    let left = bakeUnpackLayoutUnit(UInt16(truncatingIfNeeded: p.7 >> 16))
    let widths = SIMD4(top, right, bottom, left)
    let style = UInt8(truncatingIfNeeded: item.flags & 0x0F)
    let colors = SIMD4(
      top > 0 ? p.1 : 0,
      right > 0 ? p.1 : 0,
      bottom > 0 ? p.1 : 0,
      left > 0 ? p.1 : 0
    )
    let styles = SIMD4(
      top > 0 ? style : 3,
      right > 0 ? style : 3,
      bottom > 0 ? style : 3,
      left > 0 ? style : 3
    )
    return BakeInlineBoxPaint(
      rect: CGRect(
        x: CGFloat(item.xywh.0),
        y: CGFloat(item.xywh.1),
        width: CGFloat(item.xywh.2),
        height: CGFloat(item.xywh.3)
      ),
      bgArgb: p.0,
      borderColors: colors,
      borderWidths: widths,
      borderStyles: styles,
      radii: SIMD4(
        Float(bitPattern: p.2),
        Float(bitPattern: p.3),
        Float(bitPattern: p.4),
        Float(bitPattern: p.5)
      ),
      opacity: Float((item.flags >> 8) & 0xFF) / 255.0,
      backgroundClip: UInt8((item.flags >> 16) & 1),
      borderIsRing: (item.flags & (1 << 17)) != 0
    )
  }

  mutating func applySplitBorder(_ item: BakePaintItem) {
    let p = item.payload
    borderColors = SIMD4(p.0, p.1, p.2, p.3)
    borderWidths = SIMD4(
      Float(bitPattern: p.4),
      Float(bitPattern: p.5),
      Float(bitPattern: p.6),
      Float(bitPattern: p.7)
    )
    let f = item.flags
    borderStyles = SIMD4(
      UInt8(truncatingIfNeeded: f),
      UInt8(truncatingIfNeeded: f >> 8),
      UInt8(truncatingIfNeeded: f >> 16),
      UInt8(truncatingIfNeeded: f >> 24)
    )
  }
}

/// Decoded `INLINE_TEXT` (tag 12) command, from the corner of the content box.
struct BakeInlineTextFragment: Equatable {
  let rect: CGRect
  let runIndex: Int
  let rtl: Bool
  let isEllipsis: Bool
  let baseline: Float
  let ascent: Float
  let descent: Float
  let utf16Start: Int
  let utf16End: Int
  let line: UInt32
  /// How many UTF-16 units before and after the piece only shape its letters.
  var joinedBefore = 0
  var joinedAfter = 0

  static func decode(_ item: BakePaintItem) -> BakeInlineTextFragment {
    let p = item.payload
    return BakeInlineTextFragment(
      rect: CGRect(
        x: CGFloat(item.xywh.0),
        y: CGFloat(item.xywh.1),
        width: CGFloat(item.xywh.2),
        height: CGFloat(item.xywh.3)
      ),
      runIndex: Int(item.flags & 0xFFFF),
      rtl: (item.flags & (1 << 16)) != 0,
      isEllipsis: (item.flags & (1 << 17)) != 0,
      baseline: Float(bitPattern: p.0),
      ascent: Float(bitPattern: p.1),
      descent: Float(bitPattern: p.2),
      utf16Start: Int(p.5),
      utf16End: Int(p.6),
      line: p.7,
      joinedBefore: Int((item.flags >> 18) & 0x7F),
      joinedAfter: Int(item.flags >> 25)
    )
  }
}

#if canImport(UIKit)
import CoreText
import UIKit

/// Retained styled text run backing `BakeInlineTextFragment` rendering.
struct BakeInlineRun: Equatable {
  let text: String
  let fontFamily: String
  let argb: UInt32
  let fontSize: Float
  let weight: UInt16
  let italic: Bool
  let textDecoration: UInt8
  let letterSpacing: Float
  let lineHeight: Float
}

extension BakeInlineRun {
  init(_ run: BakeResolvedTextRun) {
    self.init(
      text: BakeHostPayloads.string(run.text_ptr, run.text_len),
      fontFamily: BakeHostPayloads.string(run.font_family_ptr, run.font_family_len),
      argb: run.argb,
      fontSize: run.font_size,
      weight: run.weight,
      italic: run.italic != 0,
      textDecoration: run.text_decoration,
      letterSpacing: run.letter_spacing,
      lineHeight: run.line_height
    )
  }
}

/// Pre-resolved inline box using `BakeBorderPaint` so `draw(_:)` performs zero path/style prep.
struct BakePreparedInlineBox {
  let rect: CGRect
  let visual: bake_applied_visual
  let borderPaint: BakeBorderPaint
  let edges: BakePaintEdges?
  let bgColor: CGColor?
  let uniformBorderColor: CGColor?
  let hasBorder: Bool
  let opacity: CGFloat
}

/// Pre-extracted glyph run (letter-spaced, or a part of a joined word) so `draw(_:)` allocates zero glyph/position arrays.
struct BakePreparedGlyphRun {
  let font: CTFont
  let glyphs: [CGGlyph]
  let positions: [CGPoint]
}

/// Pre-shaped CoreText fragment cached outside `draw(_:)` for zero-allocation draws. Its place is from the corner of
/// the content box: a paragraph that only moves gets new insets and keeps its fragments.
struct BakePreparedInlineFragment {
  let line: CTLine?
  let primaryFont: CTFont
  let color: UIColor
  let originX: CGFloat
  /// The exact baseline. It is rounded to a device pixel in the view, with the inset above it.
  let baselineY: CGFloat
  /// The one the core placed the baseline with.
  let ascent: Float
  let width: CGFloat
  let fontSize: Float
  let letterSpacing: Float
  let textDecoration: UInt8
  let rtl: Bool
  let spacedRuns: [BakePreparedGlyphRun]
  let cmapEllipsis: (font: CTFont, glyph: CGGlyph, advance: CGFloat)?
}

/// What a label with inline paint draws, and what it prepared for that. At least one of `boxes`
/// and `fragments` is not empty.
@MainActor
final class BakeInlinePaintState {
  var boxes: [BakeInlineBoxPaint] = []
  var fragments: [BakeInlineTextFragment] = []
  var runs: [BakeInlineRun] = []
  var preparedBoxes: [BakePreparedInlineBox] = []
  var preparedFragments: [BakePreparedInlineFragment] = []
  var boxesDirty = false
  var textDirty = false
  var cacheScale: Double = 0
  var boxPrepareCount = 0
  var textPrepareCount = 0

  var hasUnderline: Bool { runs.contains { $0.textDecoration & 1 != 0 } }

  /// The underline of each piece that has one, in the label. The "…" has none.
  func underlines(insetTop: CGFloat, offset: CGFloat?, scale: Double) -> [BakeDecorationLine] {
    guard hasUnderline else { return [] }
    return fragments.compactMap { piece in
      guard !piece.isEllipsis, runs.indices.contains(piece.runIndex) else { return nil }
      let run = runs[piece.runIndex]
      guard run.textDecoration & 1 != 0 else { return nil }
      return BakeTextTypography.decorationLines(
        baselineY: insetTop + CGFloat(piece.baseline), fontSize: run.fontSize, ascent: Double(piece.ascent),
        offset: offset, scale: scale
      ).underline
    }
  }
}

extension BakeBorderPaint {
  /// Builds the shared `BakeBorderPaint` + `bake_applied_visual` + optional `BakePaintEdges`
  /// for an inline box fragment, computing inner contour radii for crisp rounded uneven borders.
  static func prepareInlineBox(_ box: BakeInlineBoxPaint) -> BakePreparedInlineBox? {
    guard box.rect.width > 0, box.rect.height > 0, box.opacity > 0.001 else { return nil }
    var visual = bake_applied_visual()
    visual.bg_argb = box.bgArgb
    visual.radius_tl = box.radii.x
    visual.radius_tr = box.radii.y
    visual.radius_br = box.radii.z
    visual.radius_bl = box.radii.w
    visual.background_clip = box.backgroundClip
    visual.border_widths = (box.borderWidths.x, box.borderWidths.y, box.borderWidths.z, box.borderWidths.w)
    let maxW = max(max(box.borderWidths.x, box.borderWidths.y), max(box.borderWidths.z, box.borderWidths.w))
    visual.border_width = maxW
    if box.borderIsRing { visual.border_curve |= 2 }

    var firstColor: UInt32 = 0
    var firstStyle: UInt8 = 0
    var hasBorder = false
    var split = false
    var anyDashed = false
    for i in 0..<4 {
      let w = box.borderWidths[i]
      let c = box.borderColors[i]
      let st = box.borderStyles[i]
      if w > 0, st != 3, (c >> 24) != 0 {
        if !hasBorder {
          firstColor = c
          firstStyle = st
          hasBorder = true
        } else if c != firstColor || st != firstStyle {
          split = true
        }
        if st == 1 || st == 2 { anyDashed = true }
      }
    }
    let hasBg = (box.bgArgb >> 24) != 0
    guard hasBg || hasBorder else { return nil }

    visual.border_argb = hasBorder ? firstColor : 0
    visual.border_style = hasBorder ? firstStyle : 3
    let bt = box.borderWidths.x, br = box.borderWidths.y
    let bb = box.borderWidths.z, bl = box.borderWidths.w
    var bp = BakeBorderPaint()
    bp.contour = SIMD8(
      max(0, box.radii.x - bl), max(0, box.radii.x - bt),
      max(0, box.radii.y - br), max(0, box.radii.y - bt),
      max(0, box.radii.z - br), max(0, box.radii.z - bb),
      max(0, box.radii.w - bl), max(0, box.radii.w - bb)
    )
    let half = maxW * 0.5
    bp.stroke = SIMD4(
      max(0, box.radii.x - half),
      max(0, box.radii.y - half),
      max(0, box.radii.z - half),
      max(0, box.radii.w - half)
    )
    bp.unequal = hasBorder && (bt != maxW || br != maxW || bb != maxW || bl != maxW)
    if firstStyle == 1 {
      bp.dash = SIMD2(maxW * 3, maxW * 2)
    } else if firstStyle == 2 {
      bp.dash = SIMD2(maxW, maxW * 2)
    }
    let flags = UInt32(box.borderStyles.x)
      | (UInt32(box.borderStyles.y) << 8)
      | (UInt32(box.borderStyles.z) << 16)
      | (UInt32(box.borderStyles.w) << 24)
    let needsEdges = hasBorder && (split || anyDashed)
    let edges = needsEdges ? BakePaintEdges(colors: box.borderColors, widths: box.borderWidths, flags: flags) : nil
    return BakePreparedInlineBox(
      rect: box.rect,
      visual: visual,
      borderPaint: bp,
      edges: edges,
      bgColor: hasBg ? bakeColor(box.bgArgb).cgColor : nil,
      uniformBorderColor: hasBorder && !split ? bakeColor(firstColor).cgColor : nil,
      hasBorder: hasBorder,
      opacity: CGFloat(box.opacity)
    )
  }

  /// Paints a prepared CSS box using `BakeBorderPaint` (`ring` even-odd path for solid
  /// borders and 4 corner-diagonal trapezoids for per-side colors / dashed / dotted edges).
  func drawPreparedBox(_ prepared: BakePreparedInlineBox, in ctx: CGContext) {
    let bounds = prepared.rect
    let visual = prepared.visual
    let insets = bakeBorderInsets(visual)
    let inner = bounds.inset(by: insets)
    let (tl, tr, br, bl) = visual.cornerRadii

    ctx.saveGState()
    if prepared.opacity < 0.999 {
      ctx.setAlpha(prepared.opacity)
    }
    if let bg = prepared.bgColor {
      if visual.background_clip == 1 && prepared.hasBorder {
        if inner.width > 0, inner.height > 0 {
          ctx.setFillColor(bg)
          ctx.addPath(path(in: inner))
          ctx.fillPath()
        }
      } else {
        ctx.setFillColor(bg)
        ctx.addPath(bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl))
        ctx.fillPath()
      }
    }
    if prepared.hasBorder {
      if let edges = prepared.edges {
        // Same 4 corner-diagonal trapezoid partition as BakeViewAuxState.applyPaintEdges.
        let ringPath = ring(visual, bounds: bounds, edge: inner)
        let outerPts = [
          CGPoint(x: bounds.minX, y: bounds.minY),
          CGPoint(x: bounds.maxX, y: bounds.minY),
          CGPoint(x: bounds.maxX, y: bounds.maxY),
          CGPoint(x: bounds.minX, y: bounds.maxY),
        ]
        let innerPts = [
          CGPoint(x: inner.minX, y: inner.minY),
          CGPoint(x: inner.maxX, y: inner.minY),
          CGPoint(x: inner.maxX, y: inner.maxY),
          CGPoint(x: inner.minX, y: inner.maxY),
        ]
        for i in 0..<4 {
          let kind = edges.kind(i)
          let width = CGFloat(edges.widths[i])
          guard width > 0, kind != 3, (edges.colors[i] >> 24) != 0 else { continue }
          let next = (i + 1) % 4
          let clip = CGMutablePath()
          clip.addLines(between: [outerPts[i], outerPts[next], innerPts[next], innerPts[i]])
          clip.closeSubpath()
          ctx.saveGState()
          ctx.addPath(clip)
          ctx.clip()
          let color = bakeColor(edges.colors[i]).cgColor
          if kind == 1 || kind == 2 {
            let half = width * 0.5
            let strokeRect = bounds.insetBy(dx: half, dy: half)
            if strokeRect.width > 0, strokeRect.height > 0 {
              ctx.setStrokeColor(color)
              ctx.setLineWidth(width)
              ctx.setLineCap(kind == 2 ? .round : .butt)
              if kind == 1 {
                ctx.setLineDash(phase: 0, lengths: [width * 3, width * 2])
              } else {
                ctx.setLineDash(phase: 0, lengths: [width, width * 2])
              }
              ctx.addPath(strokePath(in: strokeRect))
              ctx.strokePath()
            }
          } else {
            ctx.setFillColor(color)
            ctx.addPath(ringPath)
            ctx.fillPath(using: .evenOdd)
          }
          ctx.restoreGState()
        }
      } else if let borderColor = prepared.uniformBorderColor {
        // Single even-odd ring fill handles uniform, unequal, and wrapped 3-side rounded borders
        // without double-painting semi-transparent corners or drawing rects over rounded fills.
        ctx.setFillColor(borderColor)
        ctx.addPath(ring(visual, bounds: bounds, edge: inner))
        ctx.fillPath(using: .evenOdd)
      }
    }
    ctx.restoreGState()
  }
}

/// The font of a "…" that core places, to measure and to draw it: the first family of the block,
/// else the default font.
@MainActor
func inlineEllipsisFont(
  familiesCSV: String, size: CGFloat, weight: UInt16, italic: Bool, synthesis: UInt8, fontVariantNumeric: UInt8
) -> CTFont {
  let fallback = bakeFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric) as CTFont
  return BakeBundleFonts.current.firstAvailableFont(
    familiesCSV: familiesCSV, size: size, weight: weight, italic: italic,
    synthesis: synthesis, fallbackFont: fallback, fontVariantNumeric: fontVariantNumeric
  )?.font ?? fallback
}

@MainActor
extension BakeText {
  /// Two empty lists drop the inline paint, and the label draws itself again.
  func applyInlinePaint(boxes: [BakeInlineBoxPaint], fragments: [BakeInlineTextFragment]) {
    if boxes.isEmpty && fragments.isEmpty {
      if inlinePaint == nil { return }
      inlinePaint = nil
      cutTextInNextLayout()
    } else {
      let inline = inlinePaint ?? BakeInlinePaintState()
      let boxesChanged = inline.boxes != boxes
      let fragsChanged = inline.fragments != fragments
      if !boxesChanged && !fragsChanged { return }
      if boxesChanged {
        inline.boxes = boxes
        inline.boxesDirty = true
      }
      if fragsChanged {
        inline.fragments = fragments
        inline.textDirty = true
      }
      inlinePaint = inline
    }
    updateOverflowTextLayer()
    setNeedsDisplay()
  }

  /// Only a label with inline paint keeps its runs.
  func applyInlineRuns(_ runs: [BakeInlineRun]) {
    guard let inline = inlinePaint, inline.runs != runs else { return }
    let hadUnderline = inline.hasUnderline
    inline.runs = runs
    inline.textDirty = true
    // The runs come after the pieces, and an underline can be outside of the box.
    if hadUnderline || inline.hasUnderline { updateOverflowTextLayer() }
    setNeedsDisplay()
  }

  /// Prepares inline box painters independently from text shaping so box-only updates
  /// (e.g. background/border transitions) never re-shape text fragments.
  func ensureInlineBoxCache() {
    guard let inline = inlinePaint, inline.boxesDirty else { return }
    inline.boxesDirty = false
    inline.boxPrepareCount += 1
    inline.preparedBoxes = inline.boxes.compactMap { BakeBorderPaint.prepareInlineBox($0) }
  }

  /// Prepares CoreText lines, fallback runs, and spaced glyph arrays once outside `draw(_:)`.
  func ensureInlineTextCache() {
    let scale = textScale
    guard let inline = inlinePaint, inline.textDirty || inline.cacheScale != scale else { return }
    inline.textDirty = false
    inline.cacheScale = scale
    inline.textPrepareCount += 1

    let activeRuns: [BakeInlineRun]
    if inline.runs.isEmpty, !inline.fragments.isEmpty, !rawText.isEmpty, let meta = lastMeta {
      activeRuns = [BakeInlineRun(
        text: rawText,
        fontFamily: customFontFamilyCSV,
        argb: meta.argb,
        fontSize: meta.font_size,
        weight: meta.weight,
        italic: meta.italic != 0,
        textDecoration: meta.text_decoration,
        letterSpacing: meta.letter_spacing,
        lineHeight: meta.line_height
      )]
    } else {
      activeRuns = inline.runs
    }

    inline.preparedFragments.removeAll(keepingCapacity: true)
    guard !inline.fragments.isEmpty, !activeRuns.isEmpty else { return }
    for frag in inline.fragments {
      guard frag.runIndex >= 0, frag.runIndex < activeRuns.count else { continue }
      let run = activeRuns[frag.runIndex]
      let fallback = bakeFont(
        size: CGFloat(run.fontSize),
        weight: run.weight,
        italic: run.italic,
        fontVariantNumeric: fontVariantNumeric
      )
      let color = bakeColor(run.argb)
      let familyCsv = run.fontFamily.isEmpty ? customFontFamilyCSV : run.fontFamily

      if frag.isEllipsis {
        // Core-positioned ellipsis fragment: draw cmap `U+2026` directly at core's exact origin.
        let ellPrimaryFont = inlineEllipsisFont(
          familiesCSV: familyCsv, size: CGFloat(run.fontSize), weight: run.weight, italic: run.italic,
          synthesis: fontSynthesis, fontVariantNumeric: fontVariantNumeric
        )
        let cmapEll = BakeTextLayoutLogic.cmapEllipsisGlyph(for: ellPrimaryFont)
        let fallbackLine: CTLine? = cmapEll == nil
          ? BakeTextLines.shared.paragraph(
              NSAttributedString(string: "…", attributes: [.font: ellPrimaryFont, .foregroundColor: color]),
              scale: scale
            ).line
          : nil
        inline.preparedFragments.append(BakePreparedInlineFragment(
          line: fallbackLine,
          primaryFont: ellPrimaryFont,
          color: color,
          originX: frag.rect.minX,
          baselineY: CGFloat(frag.baseline),
          ascent: frag.ascent,
          width: frag.rect.width,
          fontSize: run.fontSize,
          letterSpacing: 0,
          textDecoration: 0,
          rtl: frag.rtl,
          spacedRuns: [],
          cmapEllipsis: cmapEll
        ))
        continue
      }

      let joined = BakeJoinedWord.of(
        run: frag.runIndex, from: frag.utf16Start, to: frag.utf16End,
        before: frag.joinedBefore, after: frag.joinedAfter, in: { $0 < activeRuns.count ? activeRuns[$0].text : nil }
      )
      let slice: String
      if let joined {
        slice = joined.text
      } else {
        let ns = run.text as NSString
        guard frag.utf16Start >= 0, frag.utf16End > frag.utf16Start, frag.utf16End <= ns.length else { continue }
        slice = ns.substring(with: NSRange(location: frag.utf16Start, length: frag.utf16End - frag.utf16Start))
      }

      var extraAttrs: [NSAttributedString.Key: Any] = [.foregroundColor: color]
      if frag.rtl {
        let ps = NSMutableParagraphStyle()
        ps.baseWritingDirection = .rightToLeft
        extraAttrs[.paragraphStyle] = ps
      }
      let attrStr: NSAttributedString
      let primaryFont: CTFont
      if !familyCsv.isEmpty,
         let built = BakeBundleFonts.current.buildAttributedString(
           text: slice,
           familiesCSV: familyCsv,
           size: CGFloat(run.fontSize),
           weight: run.weight,
           italic: run.italic,
           synthesis: fontSynthesis,
           fallbackFont: fallback as CTFont,
           extraAttrs: extraAttrs,
           fontVariantNumeric: fontVariantNumeric
         )
      {
        attrStr = built.attributed
        primaryFont = built.primaryFont
      } else {
        extraAttrs[.font] = fallback
        attrStr = NSAttributedString(string: slice, attributes: extraAttrs)
        primaryFont = fallback as CTFont
      }

      let line = BakeTextLines.shared.paragraph(attrStr, scale: scale).line
      var spacedRuns: [BakePreparedGlyphRun] = []
      if let joined {
        spacedRuns = joined.glyphs(in: line, width: frag.rect.width, spacing: CGFloat(run.letterSpacing), rtl: frag.rtl)
      } else if abs(run.letterSpacing) > 0.01 {
        let ls = CGFloat(run.letterSpacing)
        let ctRuns = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
        var glyphIndex = 0
        for ctRun in ctRuns {
          let count = CTRunGetGlyphCount(ctRun)
          guard count > 0 else { continue }
          let runAttrs = CTRunGetAttributes(ctRun) as NSDictionary
          guard let runFontObj = runAttrs[kCTFontAttributeName as String] else {
            glyphIndex += count
            continue
          }
          let runFont = runFontObj as! CTFont
          var glyphs = [CGGlyph](repeating: 0, count: count)
          var positions = [CGPoint](repeating: .zero, count: count)
          CTRunGetGlyphs(ctRun, CFRange(location: 0, length: count), &glyphs)
          CTRunGetPositions(ctRun, CFRange(location: 0, length: count), &positions)
          for i in 0..<count {
            positions[i].x += CGFloat(glyphIndex + i) * ls
          }
          spacedRuns.append(BakePreparedGlyphRun(font: runFont, glyphs: glyphs, positions: positions))
          glyphIndex += count
        }
      }
      inline.preparedFragments.append(BakePreparedInlineFragment(
        // The line of a joined word has the other pieces too.
        line: joined == nil ? line : nil,
        primaryFont: primaryFont,
        color: color,
        originX: frag.rect.minX,
        baselineY: CGFloat(frag.baseline),
        ascent: frag.ascent,
        width: frag.rect.width,
        fontSize: run.fontSize,
        letterSpacing: run.letterSpacing,
        textDecoration: run.textDecoration,
        rtl: frag.rtl,
        spacedRuns: spacedRuns,
        cmapEllipsis: nil
      ))
    }
  }

  func drawInlineBoxes(in ctx: CGContext) {
    ensureInlineBoxCache()
    for prepared in inlinePaint?.preparedBoxes ?? [] {
      prepared.borderPaint.drawPreparedBox(prepared, in: ctx)
    }
  }

  func drawInlineFragments(in ctx: CGContext) -> Bool {
    ensureInlineTextCache()
    guard let prepared = inlinePaint?.preparedFragments, !prepared.isEmpty else { return false }
    let scale = textScale
    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for frag in prepared {
      // The insets at the time of drawing: they can come after the fragments, and without them.
      let exactBaseline = contentInsets.top + frag.baselineY
      let baselineY = BakeTextLayoutLogic.deviceRow(exactBaseline, scale: scale)
      let yUp = bounds.height - baselineY
      let origin = CGPoint(x: contentInsets.left + frag.originX, y: yUp)
      let drawGlyphs = {
        if let ell = frag.cmapEllipsis {
          ctx.textPosition = origin
          var g = ell.glyph
          var pos = CGPoint.zero
          CTFontDrawGlyphs(ell.font, &g, &pos, 1, ctx)
        } else if !frag.spacedRuns.isEmpty {
          ctx.saveGState()
          ctx.translateBy(x: origin.x, y: origin.y)
          for sr in frag.spacedRuns {
            CTFontDrawGlyphs(sr.font, sr.glyphs, sr.positions, sr.glyphs.count, ctx)
          }
          ctx.restoreGState()
        } else if let line = frag.line {
          ctx.textPosition = origin
          CTLineDraw(line, ctx)
        }
      }
      ctx.setFillColor(frag.color.cgColor)
      drawTextShadows(baseline: yUp, fontSize: CGFloat(frag.fontSize), in: ctx, drawGlyphs)
      drawGlyphs()

      if (frag.textDecoration & 3) != 0 {
        drawCoreTextDecorations(
          textDecoration: frag.textDecoration,
          fontSize: frag.fontSize,
          color: frag.color,
          lineX: origin.x,
          lineWidth: frag.width,
          baselineY: exactBaseline,
          ascent: Double(frag.ascent),
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
    return true
  }
}
#endif
