#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreGraphics
import CoreText
import UIKit
import XCTest

@MainActor
final class BakeInlinePaintTests: XCTestCase {
  private func render(_ label: BakeText, width: Int, height: Int) throws -> [UInt8] {
    label.frame = CGRect(x: 0, y: 0, width: width, height: height)
    label.layoutIfNeeded()
    var buf = [UInt8](repeating: 0, count: width * height * 4)
    let ctx = try XCTUnwrap(CGContext(
      data: &buf,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    ctx.translateBy(x: 0, y: CGFloat(height))
    ctx.scaleBy(x: 1, y: -1)
    label.layer.render(in: ctx)
    return buf
  }

  private func makeRun(
    _ text: String,
    argb: UInt32 = 0xff00_0000,
    fontSize: Float = 20,
    weight: UInt16 = 400,
    textDecoration: UInt8 = 0,
    letterSpacing: Float = 0,
    fontFamily: String = ""
  ) -> BakeInlineRun {
    BakeInlineRun(
      text: text,
      fontFamily: fontFamily,
      argb: argb,
      fontSize: fontSize,
      weight: weight,
      italic: false,
      textDecoration: textDecoration,
      letterSpacing: letterSpacing,
      lineHeight: 26
    )
  }

  private func makeFrag(
    _ text: String,
    runIndex: Int = 0,
    x: CGFloat = 4,
    baseline: Float = 24,
    width: CGFloat = 60,
    rtl: Bool = false,
    isEllipsis: Bool = false
  ) -> BakeInlineTextFragment {
    BakeInlineTextFragment(
      rect: CGRect(x: x, y: 4, width: width, height: 24),
      runIndex: runIndex,
      rtl: rtl,
      isEllipsis: isEllipsis,
      baseline: baseline,
      ascent: 18,
      descent: 5,
      utf16Start: 0,
      utf16End: isEllipsis ? 0 : (text as NSString).length,
      line: 0
    )
  }

  func testInlineTextShadowRendersPixelsBeyondGlyph() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 90, height: 40))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "24 0 0 #ff0000"
    )
    label.applyInlineRuns([makeRun("H", argb: 0xff00_0000, fontSize: 22)])
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("H", x: 2, baseline: 26, width: 20)])
    let pixels = try render(label, width: 90, height: 40)
    let hasRedShadow = (0..<40).contains { y in
      (24..<56).contains { x in
        let i = (90 * y + x) * 4
        return pixels[i] > 180 && pixels[i + 1] < 40 && pixels[i + 2] < 40
      }
    }
    XCTAssertTrue(hasRedShadow, "inline fragment must paint text-shadow pixels beyond glyph")
  }

  func testInlineFontVariantNumericAppliedToPreparedFragment() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: BakeFontVariantNumeric.tabularNums
    )
    label.applyInlineRuns([makeRun("1111")])
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("1111")])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.preparedInlineFragments.first)
    let desc = CTFontCopyFontDescriptor(frag.primaryFont)
    let features = CTFontDescriptorCopyAttribute(desc, kCTFontFeatureSettingsAttribute) as? [[CFString: Any]]
    XCTAssertNotNil(features, "font-variant-numeric must propagate to prepared inline fragment CTFont")
  }

  func testInlineUnderlineOffsetAndThicknessRendered() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 44))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      underlineOffset: 8
    )
    label.applyInlineRuns([makeRun("A", argb: 0xff00_00ff, fontSize: 16, textDecoration: 1)])
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("A", x: 10, baseline: 22, width: 50)])
    let pixels = try render(label, width: 100, height: 44)
    // Explicit underlineOffset: 8 below baseline 22 -> blue pixels around y = 30..34 across x = 15..55.
    let hasOffsetUnderline = (28..<36).contains { y in
      (15..<55).contains { x in
        let i = (100 * y + x) * 4
        return pixels[i + 2] > 200 && pixels[i] < 40
      }
    }
    XCTAssertTrue(hasOffsetUnderline, "inline fragment underline must honor explicit underlineOffset")
  }

  func testInlineLetterSpacingOffsetsPreparedGlyphPositions() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 160, height: 40))
    label.applyInlineRuns([makeRun("AB", fontSize: 16, letterSpacing: 6.0)])
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("AB", width: 80)])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.preparedInlineFragments.first)
    XCTAssertFalse(frag.spacedRuns.isEmpty, "letter-spacing must precompute spaced glyph runs")
    let positions = frag.spacedRuns.flatMap(\.positions)
    XCTAssertGreaterThanOrEqual(positions.count, 2)
    XCTAssertGreaterThan(positions[1].x - positions[0].x, 10.0)
  }

  func testInlineEmojiAndMultiFamilyFallbackPreservedInSingleFragment() throws {
    let text = "Hi 😀 שלום"
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    label.applyInlineRuns([makeRun(text, fontFamily: "MissingFontA, MissingFontB")])
    label.applyInlinePaint(boxes: [], fragments: [makeFrag(text, width: 160)])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.preparedInlineFragments.first)
    let line = try XCTUnwrap(frag.line)
    XCTAssertGreaterThan(CTLineGetGlyphCount(line), 0)
    XCTAssertGreaterThan(CTLineGetTypographicBounds(line, nil, nil, nil), 10.0)
  }

  func testInlineEllipsisAndLineClampAttachesCmapEllipsis() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 140, height: 40))
    // Run 0: 24px bold red nested span at the cut; Run 1: synthetic empty-text 16px regular block run.
    label.applyInlineRuns([
      makeRun("Clamped", argb: 0xffff_0000, fontSize: 24, weight: 700),
      makeRun("", argb: 0xff11_2233, fontSize: 16, weight: 400),
    ])
    label.applyInlinePaint(
      boxes: [],
      fragments: [
        makeFrag("Clamped", runIndex: 0, x: 4, baseline: 26, width: 52, isEllipsis: false),
        makeFrag("", runIndex: 1, x: 56, baseline: 26, width: 12, isEllipsis: true),
      ]
    )
    label.ensureInlineTextCache()
    XCTAssertEqual(label.preparedInlineFragments.count, 2)
    XCTAssertNil(label.preparedInlineFragments[0].cmapEllipsis)
    let ell = label.preparedInlineFragments[1]
    XCTAssertNotNil(ell.cmapEllipsis, "core-positioned ellipsis fragment must attach cmap glyph")
    XCTAssertEqual(ell.originX, 56)
    XCTAssertEqual(ell.baselineY, 26, "ellipsis must align to the line's baseline")
    XCTAssertEqual(ell.fontSize, 16, "ellipsis must use the 16px block style, not the 24px cut span")
    XCTAssertEqual(ell.color, bakeColor(0xff11_2233), "ellipsis must use the block color, not the red cut span")
  }

  func testWrappedRoundedSemiTransparentInlineBoxDoesNotDoublePaintCorners() throws {
    // Wrapped rounded pill: right border suppressed (width 0), semi-transparent red border (alpha 0x80).
    let pill = BakeInlineBoxPaint(
      rect: CGRect(x: 4, y: 4, width: 60, height: 24),
      bgArgb: 0,
      borderColors: SIMD4(0x80ff_0000, 0, 0x80ff_0000, 0x80ff_0000),
      borderWidths: SIMD4(4, 0, 4, 4),
      borderStyles: SIMD4(0, 3, 0, 0),
      radii: SIMD4(8, 0, 0, 8),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 72, height: 32))
    label.applyInlinePaint(boxes: [pill], fragments: [])
    let pixels = try render(label, width: 72, height: 32)
    // Corner pixel at (4, 4) is outside the 8pt rounded radius -> must remain transparent (not square rect!).
    let cornerAlpha = pixels[(72 * 4 + 4) * 4 + 3]
    XCTAssertEqual(cornerAlpha, 0, "rounded corner must not be overpainted by a square rect border")
    // No border pixel anywhere may exceed single-pass semi-transparent alpha (~128 + AA slack).
    var maxAlpha: UInt8 = 0
    for y in 4..<28 {
      for x in 4..<64 {
        maxAlpha = max(maxAlpha, pixels[(72 * y + x) * 4 + 3])
      }
    }
    XCTAssertGreaterThan(maxAlpha, 100)
    XCTAssertLessThanOrEqual(maxAlpha, 145, "semi-transparent rounded border corners must not double-paint")
  }

  func testInlineCachePreparesOnceAndSynthesizesRunWhenBoxAppearsLater() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 32))
    var meta = bake_text_meta()
    meta.argb = 0xff11_2233
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 24
    // Initial state: plain single-run text with no inline boxes (inlineRuns is empty).
    label.applyText("SameText", meta: meta)
    XCTAssertFalse(label.hasInlinePaint)

    // Later: inline box + fragment arrive on the identical single-run text.
    let box = BakeInlineBoxPaint(
      rect: CGRect(x: 2, y: 2, width: 80, height: 24),
      bgArgb: 0xffff_f3b0,
      borderColors: SIMD4(0, 0, 0, 0),
      borderWidths: SIMD4(0, 0, 0, 0),
      borderStyles: SIMD4(3, 3, 3, 3),
      radii: SIMD4(4, 4, 4, 4),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    label.applyInlinePaint(boxes: [box], fragments: [makeFrag("SameText", width: 70)])
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(label.preparedInlineBoxes.count, 1)
    XCTAssertEqual(label.preparedInlineFragments.count, 1)
    let boxPrepares = label.inlineBoxPrepareCount
    let textPrepares = label.inlineTextPrepareCount
    // Repeated draws must reuse cached prepared boxes and CTLine fragments with zero rebuilds.
    _ = try render(label, width: 120, height: 32)
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(label.inlineBoxPrepareCount, boxPrepares)
    XCTAssertEqual(label.inlineTextPrepareCount, textPrepares)

    // Box-only visual update (e.g. animating background color) rebuilds ONLY boxes, never text!
    let updatedBox = BakeInlineBoxPaint(
      rect: box.rect,
      bgArgb: 0xffaa_bbcc,
      borderColors: box.borderColors,
      borderWidths: box.borderWidths,
      borderStyles: box.borderStyles,
      radii: box.radii,
      opacity: box.opacity,
      backgroundClip: box.backgroundClip,
      borderIsRing: box.borderIsRing
    )
    label.applyInlinePaint(boxes: [updatedBox], fragments: [makeFrag("SameText", width: 70)])
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(label.inlineBoxPrepareCount, boxPrepares + 1)
    XCTAssertEqual(label.inlineTextPrepareCount, textPrepares, "box-only update must never re-shape text")
  }

  func testTallInlinePillOnFirstAndLastLineExpandsOverflowPaddingUnclipped() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 22))
    let tallPill = BakeInlineBoxPaint(
      rect: CGRect(x: 8, y: -3, width: 44, height: 28), // extends 3pt above top and 3pt below bottom
      bgArgb: 0xffff_0000,
      borderColors: SIMD4(0xff00_00ff, 0xff00_00ff, 0xff00_00ff, 0xff00_00ff),
      borderWidths: SIMD4(1, 1, 1, 1),
      borderStyles: SIMD4(0, 0, 0, 0),
      radii: SIMD4(4, 4, 4, 4),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    label.applyInlinePaint(boxes: [tallPill], fragments: [])
    let pad = label.computeTextOverflowPadding()
    XCTAssertGreaterThanOrEqual(pad.top, 3, "tall pill above first line must expand top overflow padding")
    XCTAssertGreaterThanOrEqual(pad.bottom, 3, "tall pill below last line must expand bottom overflow padding")
    XCTAssertNotNil(label.overflowTextView, "tall pill extending outside bounds must mount overflow overlay")
  }
}
#endif
