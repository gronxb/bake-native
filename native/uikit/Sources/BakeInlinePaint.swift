import CBakeNativeRust
import CoreGraphics
import Foundation

/// Unpack a 16-bit 1/64 px LayoutUnit back to logical px.
func bakeUnpackLayoutUnit(_ units: UInt16) -> Float {
  Float(units) / 64.0
}

/// Decoded `INLINE_BOX` (tag 11) command in paragraph-view coordinates.
struct BakeInlineBoxPaint: Equatable {
  let rect: CGRect
  let bgArgb: UInt32
  let borderArgb: UInt32
  /// `[top, right, bottom, left]` in logical px.
  let borderWidths: SIMD4<Float>
  /// `0 = solid`, `1 = dashed`, `2 = dotted`, `3 = none`.
  let borderStyle: UInt8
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
    return BakeInlineBoxPaint(
      rect: CGRect(
        x: CGFloat(item.xywh.0),
        y: CGFloat(item.xywh.1),
        width: CGFloat(item.xywh.2),
        height: CGFloat(item.xywh.3)
      ),
      bgArgb: p.0,
      borderArgb: p.1,
      borderWidths: SIMD4(top, right, bottom, left),
      borderStyle: UInt8(truncatingIfNeeded: item.flags & 0x0F),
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
}

/// Decoded `INLINE_TEXT` (tag 12) command in paragraph-view coordinates.
struct BakeInlineTextFragment: Equatable {
  let rect: CGRect
  let runIndex: Int
  let rtl: Bool
  let baseline: Float
  let ascent: Float
  let descent: Float
  let utf16Start: Int
  let utf16End: Int
  let line: UInt32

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
      baseline: Float(bitPattern: p.0),
      ascent: Float(bitPattern: p.1),
      descent: Float(bitPattern: p.2),
      utf16Start: Int(p.5),
      utf16End: Int(p.6),
      line: p.7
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

@MainActor
extension BakeText {
  func applyInlinePaint(boxes: [BakeInlineBoxPaint], fragments: [BakeInlineTextFragment]) {
    if inlineBoxes == boxes && inlineFragments == fragments { return }
    inlineBoxes = boxes
    inlineFragments = fragments
    if !hasInlinePaint {
      inlineRuns.removeAll(keepingCapacity: false)
    }
    setNeedsDisplay()
  }

  func applyInlineRuns(_ runs: [BakeInlineRun]) {
    if inlineRuns == runs { return }
    inlineRuns = runs
    setNeedsDisplay()
  }

  func drawInlineBoxes(in ctx: CGContext) {
    guard !inlineBoxes.isEmpty else { return }
    for box in inlineBoxes {
      guard box.rect.width > 0, box.rect.height > 0, box.opacity > 0.001 else { continue }
      let tl = CGFloat(box.radii.x)
      let tr = CGFloat(box.radii.y)
      let br = CGFloat(box.radii.z)
      let bl = CGFloat(box.radii.w)
      let bt = CGFloat(box.borderWidths.x)
      let brw = CGFloat(box.borderWidths.y)
      let bb = CGFloat(box.borderWidths.z)
      let blw = CGFloat(box.borderWidths.w)
      let hasBg = (box.bgArgb >> 24) != 0
      let hasBorder = box.borderStyle != 3 && (box.borderArgb >> 24) != 0 && (bt > 0 || brw > 0 || bb > 0 || blw > 0)
      guard hasBg || hasBorder else { continue }

      ctx.saveGState()
      if box.opacity < 0.999 {
        ctx.setAlpha(CGFloat(box.opacity))
      }

      if hasBg {
        let fillRect: CGRect
        let ftl, ftr, fbr, fbl: CGFloat
        if box.backgroundClip == 1 && hasBorder {
          fillRect = box.rect.inset(by: UIEdgeInsets(top: bt, left: blw, bottom: bb, right: brw))
          ftl = max(0, tl - max(bt, blw))
          ftr = max(0, tr - max(bt, brw))
          fbr = max(0, br - max(bb, brw))
          fbl = max(0, bl - max(bb, blw))
        } else {
          fillRect = box.rect
          ftl = tl; ftr = tr; fbr = br; fbl = bl
        }
        if fillRect.width > 0 && fillRect.height > 0 {
          ctx.setFillColor(bakeColor(box.bgArgb).cgColor)
          ctx.addPath(bakeRoundedRectPath(in: fillRect, tl: ftl, tr: ftr, br: fbr, bl: fbl))
          ctx.fillPath()
        }
      }

      if hasBorder {
        let uniform = bt == brw && bt == bb && bt == blw && bt > 0
        ctx.setStrokeColor(bakeColor(box.borderArgb).cgColor)
        if uniform {
          let half = bt * 0.5
          let strokeRect = box.rect.insetBy(dx: half, dy: half)
          if strokeRect.width > 0 && strokeRect.height > 0 {
            ctx.setLineWidth(bt)
            if box.borderStyle == 1 {
              ctx.setLineDash(phase: 0, lengths: [bt * 3, bt * 2])
            } else if box.borderStyle == 2 {
              ctx.setLineCap(.round)
              ctx.setLineDash(phase: 0, lengths: [bt, bt * 2])
            }
            ctx.addPath(bakeRoundedRectPath(
              in: strokeRect,
              tl: max(0, tl - half),
              tr: max(0, tr - half),
              br: max(0, br - half),
              bl: max(0, bl - half)
            ))
            ctx.strokePath()
          }
        } else {
          ctx.setFillColor(bakeColor(box.borderArgb).cgColor)
          let r = box.rect
          if bt > 0 { ctx.fill(CGRect(x: r.minX, y: r.minY, width: r.width, height: bt)) }
          if bb > 0 { ctx.fill(CGRect(x: r.minX, y: r.maxY - bb, width: r.width, height: bb)) }
          if blw > 0 { ctx.fill(CGRect(x: r.minX, y: r.minY, width: blw, height: r.height)) }
          if brw > 0 { ctx.fill(CGRect(x: r.maxX - brw, y: r.minY, width: brw, height: r.height)) }
        }
      }
      ctx.restoreGState()
    }
  }

  func drawInlineFragments(in ctx: CGContext) -> Bool {
    guard !inlineFragments.isEmpty, !inlineRuns.isEmpty else { return false }
    let scale = textScale
    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for frag in inlineFragments {
      guard frag.runIndex >= 0, frag.runIndex < inlineRuns.count else { continue }
      let run = inlineRuns[frag.runIndex]
      let ns = run.text as NSString
      guard frag.utf16Start >= 0, frag.utf16End >= frag.utf16Start, frag.utf16End <= ns.length else { continue }
      let slice = ns.substring(with: NSRange(location: frag.utf16Start, length: frag.utf16End - frag.utf16Start))
      if slice.isEmpty { continue }

      let fallback = bakeFont(
        size: CGFloat(run.fontSize),
        weight: run.weight,
        italic: run.italic,
        fontVariantNumeric: fontVariantNumeric
      )
      let familyCsv = run.fontFamily.isEmpty ? customFontFamilyCSV : run.fontFamily
      let ctFont: CTFont
      if !familyCsv.isEmpty,
         let custom = BakeFontFaceRegistry.shared.firstAvailableFont(
           familiesCSV: familyCsv,
           size: CGFloat(run.fontSize),
           weight: run.weight,
           italic: run.italic,
           synthesis: fontSynthesis,
           fallbackFont: fallback as CTFont,
           fontVariantNumeric: fontVariantNumeric
         )
      {
        ctFont = custom.font
      } else {
        ctFont = fallback as CTFont
      }
      let color = bakeColor(run.argb)
      var attrs: [NSAttributedString.Key: Any] = [.font: ctFont, .foregroundColor: color]
      if frag.rtl {
        let ps = NSMutableParagraphStyle()
        ps.baseWritingDirection = .rightToLeft
        attrs[.paragraphStyle] = ps
      }
      let attrStr = NSAttributedString(string: slice, attributes: attrs)
      let line = BakeTextLines.shared.paragraph(attrStr, scale: scale).line
      let baselineY = CGFloat(frag.baseline)
      let origin = CGPoint(x: frag.rect.minX, y: bounds.height - baselineY)

      if abs(run.letterSpacing) <= 0.01 {
        ctx.setFillColor(color.cgColor)
        ctx.textPosition = origin
        CTLineDraw(line, ctx)
      } else {
        let ls = CGFloat(run.letterSpacing)
        let ctRuns = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
        ctx.setFillColor(color.cgColor)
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
            positions[i].x += origin.x + CGFloat(glyphIndex + i) * ls
            positions[i].y += origin.y
          }
          CTFontDrawGlyphs(runFont, &glyphs, &positions, count, ctx)
          glyphIndex += count
        }
      }

      if (run.textDecoration & 3) != 0, frag.rect.width > 0.5 {
        let s = CGFloat(max(1.0, scale))
        ctx.setFillColor(color.cgColor)
        if (run.textDecoration & 1) != 0 {
          let ul = BakeTextTypography.computeUnderlineRect(
            baselineY: baselineY,
            fontSize: CGFloat(run.fontSize),
            explicitOffset: underlineOffset
          )
          ctx.fill(CGRect(x: frag.rect.minX, y: bounds.height - ul.top - ul.height, width: frag.rect.width, height: ul.height))
        }
        if (run.textDecoration & 2) != 0 {
          let rawThick = max(1.0, CGFloat(CTFontGetUnderlineThickness(ctFont)))
          let thick = max(1.0, round(rawThick * s)) / s
          let xH = CGFloat(CTFontGetXHeight(ctFont))
          let stMid = baselineY - (xH > 0 ? xH * 0.5 : CGFloat(run.fontSize) * 0.3)
          let stTop = round((stMid - thick * 0.5) * s) / s
          ctx.fill(CGRect(x: frag.rect.minX, y: bounds.height - stTop - thick, width: frag.rect.width, height: thick))
        }
      }
    }
    ctx.restoreGState()
    return true
  }
}
#endif
