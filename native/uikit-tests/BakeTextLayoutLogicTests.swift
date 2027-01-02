@testable import BakeNativeKit
import CBakeNativeRust
import CoreGraphics
import CoreText
import Foundation
import XCTest
#if canImport(UIKit)
import UIKit
#endif

final class BakeTextLayoutLogicTests: XCTestCase {
  private func systemCTFont(size: CGFloat = 14) -> CTFont {
    CTFontCreateWithName("Helvetica" as CFString, size, nil)
  }

  func testAlignmentMappingForLabelsAndFields() {
    // LTR label
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 0, direction: 0), .left)
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 1, direction: 0), .center)
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 2, direction: 0), .right)
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 3, direction: 0), .justified)
    // RTL label swaps start/end
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 0, direction: 1), .right)
    XCTAssertEqual(BakeTextLayoutLogic.labelAlignment(textAlign: 2, direction: 1), .left)

    // A text field: the start is the left in LTR, whatever the language of the device, and the right in RTL
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 0, direction: 0), .left)
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 0, direction: 1), .right)
    // 2 is the end: the right in LTR, the left in RTL, as for a label.
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 2, direction: 0), .right)
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 2, direction: 1), .left)
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 1, direction: 1), .center)
    // 4 is the `right` or `end` of older JavaScript in RTL and 5 its `left` or `start`: a field has always put both on
    // the right.
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 4, direction: 1), .right)
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 5, direction: 1), .right)
    // In LTR they come from `match-parent` below an RTL parent, and 5 has always followed the language.
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 4, direction: 0), .right)
    XCTAssertEqual(BakeTextLayoutLogic.fieldAlignment(textAlign: 5, direction: 0), .natural)
  }

  func testOnlyATooLargePlaceholderGetsAnOrigin() {
    let box = CGRect(x: 2, y: 0, width: 100, height: 52)
    func origin(
      _ width: CGFloat, _ height: CGFloat = 37, align: UInt8 = 0, rtl: Bool = false, scale: CGFloat = 3
    ) -> CGPoint? {
      BakeTextLayoutLogic.tooLargePlaceholderOrigin(
        CGSize(width: width, height: height), in: box, textAlign: align, direction: rtl ? 1 : 0, scale: scale
      )
    }
    XCTAssertNil(origin(99))
    XCTAssertNil(origin(100, 52))
    // The middle is at 7.5: 23 of 3 pixels in a point, 15 of 2.
    XCTAssertEqual(origin(130, scale: 2), CGPoint(x: 2, y: 7.5))
    XCTAssertEqual(origin(130, scale: 0), CGPoint(x: 2, y: 8))
    // Too wide: at its start in every alignment.
    for align: UInt8 in [0, 1, 2] {
      XCTAssertEqual(origin(130, align: align), CGPoint(x: 2, y: CGFloat(23) / 3))
      XCTAssertEqual(origin(130, align: align, rtl: true), CGPoint(x: -28, y: CGFloat(23) / 3))
    }
    // Only too high: aligned as always, the middle of the line in the middle of the box.
    XCTAssertEqual(origin(60, 58), CGPoint(x: 2, y: -3))
    XCTAssertEqual(origin(60, 58, align: 1), CGPoint(x: 22, y: -3))
    XCTAssertEqual(origin(60, 58, align: 2), CGPoint(x: 42, y: -3))
    XCTAssertEqual(origin(60, 58, rtl: true), CGPoint(x: 42, y: -3))
  }

  func testTextMetaInsetsSanitizesNonFinite() {
    var meta = bake_text_meta()
    meta.inset_top = 4
    meta.inset_right = .nan
    meta.inset_bottom = 8
    meta.inset_left = .infinity
    XCTAssertEqual(
      BakeTextLayoutLogic.textMetaEdgeInsets(meta),
      BakeViewEdgeInsets(top: 4, left: 0, bottom: 8, right: 0)
    )
  }

  func testShouldApplyLineHeightGating() {
    // Disabled when lineHeight <= 0.5 or non-finite.
    XCTAssertFalse(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: 0, maxLines: 0, contentHeight: 60, fontLineHeight: 17, hasNewline: false))
    XCTAssertFalse(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: .nan, maxLines: 0, contentHeight: 60, fontLineHeight: 17, hasNewline: false))
    // Disabled for explicit single-line clamp.
    XCTAssertFalse(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: 24, maxLines: 1, contentHeight: 60, fontLineHeight: 17, hasNewline: false))
    // Disabled for short single-line box without newline.
    XCTAssertFalse(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: 24, maxLines: 0, contentHeight: 24, fontLineHeight: 17, hasNewline: false))
    // Enabled when newline forces multi-line even inside short height.
    XCTAssertTrue(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: 24, maxLines: 0, contentHeight: 24, fontLineHeight: 17, hasNewline: true))
    // Enabled for tall multi-line box.
    XCTAssertTrue(BakeTextLayoutLogic.shouldApplyLineHeight(lineHeight: 24, maxLines: 0, contentHeight: 48, fontLineHeight: 17, hasNewline: false))
  }

  func testDeviceRowRoundsOnceAndAHalfGoesTowardsTheBottom() {
    for (px, want) in [(-0.5, 0.0), (-0.51, -1), (0, 0), (0.49, 0), (0.5, 1), (91.5, 92), (122.015625, 122)] {
      for scale in [1.0, 2, 2.625, 3] {
        let row = BakeTextLayoutLogic.deviceRow(CGFloat(px / scale), scale: scale)
        XCTAssertEqual(Double(row) * scale, want, accuracy: 1e-9, "\(px) px at \(scale)x")
      }
    }
  }

  /// A half device pixel goes down once, for an automatic gap and for a given offset.
  func testAnAutomaticUnderlineCountsFromTheExactBaseline() {
    func top(_ y: CGFloat, _ scale: Double, offset: CGFloat? = nil) -> CGFloat {
      BakeTextTypography.decorationLines(
        baselineY: y, fontSize: 16, ascent: 13, offset: offset, scale: scale
      ).underline.top * CGFloat(scale)
    }
    XCTAssertEqual(top(24.25, 2), 51)
    XCTAssertEqual(top(24.25, 2, offset: 0), 49)
    let half = CGFloat(Float(10.5).nextDown)
    XCTAssertEqual(top(half, 3), 35)
  }

  /// The insets of a snapped frame leave the frame itself. Padding stays.
  func testInsetsOnDeviceRowsGiveTheSnappedFrame() {
    let insets = BakeTextLayoutLogic.onDeviceRows(
      BakeViewEdgeInsets(top: 4 - 0.4 / 3, left: 1.1, bottom: 2 + 0.3 / 3, right: 1.2), height: 40, scale: 3
    )
    XCTAssertEqual(insets.top, 4, accuracy: 1e-9)
    XCTAssertEqual(insets.bottom, 2, accuracy: 1e-9)
    XCTAssertEqual(insets.left, 1.1)
    XCTAssertEqual(insets.right, 1.2)
  }

  func testBlinkFirstLineBaselineAndHalfLeadingDelta() {
    // ascent=14, descent=4, normal=18, explicit line-height=24 at 2x -> leading=6 -> half=3 -> baseline=17 + insetTop(2) = 19.
    let res = BakeTextLayoutLogic.blinkFirstLineBaseline(
      ascent: 14,
      descent: 4,
      normalLineHeight: 18,
      metaLineHeight: 24,
      insetTop: 2,
      scale: 2
    )
    XCTAssertEqual(res.lineHeight, 24, accuracy: 1e-6)
    XCTAssertEqual(res.baselineY, 19, accuracy: 1e-6)

    // Odd device-pixel leading at 3x: lineHeight=20, content=18.3333 -> leading=1.6667 (5 dev px)
    // Blink floors to 2 dev px above; UIKit rounds half up to 3 dev px -> delta = -1/3 pt.
    let delta = BakeTextLayoutLogic.singleLineHalfLeadingDelta(
      ascent: 14,
      descent: 13.0 / 3.0,
      metaLineHeight: 20,
      fontLineHeight: CGFloat(14.0 + 13.0 / 3.0),
      boxHeight: 20,
      scale: 3
    )
    XCTAssertEqual(delta, CGFloat(-1.0 / 3.0), accuracy: 0.02)

    // Invalid inputs return 0 delta cleanly.
    XCTAssertEqual(
      BakeTextLayoutLogic.singleLineHalfLeadingDelta(
        ascent: 14, descent: 4, metaLineHeight: .nan, fontLineHeight: 18, boxHeight: 20, scale: 2
      ),
      0
    )
  }

  func testOverflowPaddingForShadowsAscenderDescenderUnderlineStrokeAndItalic() {
    let shadows = [
      BakeTextShadow(dx: 4, dy: -2, blur: 6, argb: 0x8000_0000),
      BakeTextShadow(dx: -3, dy: 5, blur: 2, argb: 0x8000_0000),
    ]
    let shadowPad = BakeTextLayoutLogic.shadowOverflowPadding(shadows: shadows)
    // s0: reach=ceil(9)+2=11 -> L:7, T:13, R:15, B:9
    // s1: reach=ceil(3)+2=5  -> L:8, T:0,  R:2,  B:10
    XCTAssertEqual(shadowPad, BakeViewEdgeInsets(top: 13, left: 8, bottom: 10, right: 15))

    // Unclipped single-line box where ascender rises above 0 and descender + underline drop below height 20.
    let pad = BakeTextOverflowPadding.zero.includingLine(
      boundsHeight: 20, baseline: 16, ascent: 18, descent: 5,
      underline: BakeDecorationLine(top: 17, height: 2)
    )
    // topEdge = 16 - 18 - 1 = -3 -> padTop >= 3
    // bottomEdge = max(16+5+2=23, 16+1+2+1=20) = 23 -> 23 - 20 = 3 -> padBottom >= 3
    XCTAssertEqual(pad.left, 0)
    XCTAssertEqual(pad.top, 3)
    XCTAssertEqual(pad.right, 0)
    XCTAssertEqual(pad.bottom, 3)
    XCTAssertTrue(pad.needsOverlay)
    XCTAssertFalse(pad.forceOverlay)

    // Underline extending deeper than descender increases bottom padding.
    let underlinePad = BakeTextOverflowPadding.zero.includingLine(
      boundsHeight: 20, baseline: 16, ascent: 12, descent: 1,
      underline: BakeDecorationLine(top: 18, height: 4)
    )
    // bottomEdge = max(16+1+2=19, 16+2+4+1=23) = 23 -> padBottom = 3
    XCTAssertEqual(underlinePad.bottom, 3)

    let clipped = BakeTextOverflowPadding.forShadows(
      [BakeTextShadow(dx: 0, dy: 0, blur: 2, argb: 0xFF00_0000)],
      clamped: false, hasEffects: false, requiresCoreText: false
    )
    XCTAssertEqual(clipped.top, 5)
    XCTAssertEqual(clipped.bottom, 5)
    XCTAssertTrue(clipped.forceOverlay)
  }

  #if canImport(UIKit)
  @MainActor
  func testOverflowingSingleLinePaintsFromStartUnlessClipped() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 36, height: 24))
    var meta = bake_text_meta()
    meta.font_size = 14
    meta.weight = 500
    meta.line_height = 24
    meta.max_lines = 1
    meta.text_align = 1
    label.applyText("Controls", meta: meta)
    label.clipsToBounds = false
    let pad = label.computeTextOverflowPadding()
    XCTAssertGreaterThan(pad.right, 0)
    XCTAssertEqual(pad.left, 0)
    label.clipsToBounds = true
    XCTAssertEqual(label.computeTextOverflowPadding().left, 0)
    XCTAssertEqual(label.computeTextOverflowPadding().right, 0)
  }

  @MainActor
  func testSystemHeadingUsesChromiumBaselineAtDeviceScale() {
    let font = UIFont.systemFont(ofSize: 22, weight: .bold) as CTFont
    let m = BakeTextMeasure.metrics(font, scale: 3)
    let line = BakeTextLayoutLogic.blinkFirstLineBaseline(
      ascent: m.ascent, descent: m.descent, normalLineHeight: m.normalLineHeight,
      metaLineHeight: 28, insetTop: 0, scale: 3
    )
    XCTAssertEqual(line.baselineY * 3, 67, accuracy: 0.001)
  }

  @MainActor
  func testInstalledFamilyUsesTheSameMeasureForCanvasAndWrapping() throws {
    let registry = BakeBundleFonts(rules: [])
    func measure(_ width: Float, _ lines: Int) throws -> (Float, Float) {
      try XCTUnwrap(registry.measureStyledText(
        familiesCSV: "Helvetica Neue, Helvetica, Arial, sans-serif", text: "on my way",
        fontSize: 15, weight: 400, italic: false, maxLines: lines, maxW: width, scale: 3,
        defaultFamily: nil, fallbackFont: UIFont.systemFont(ofSize: 15) as CTFont
      ))
    }
    let canvas = try measure(.infinity, 1)
    let bubble = try measure(ceil(canvas.0), 0)
    XCTAssertEqual(bubble.0, canvas.0)
    XCTAssertEqual(bubble.1, canvas.1)
  }

  @MainActor
  func testClippingSuppressesGlyphAndUnderlineOverflowButKeepsShadows() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 160, height: 20))
    var meta = bake_text_meta()
    meta.font_size = 20
    meta.line_height = 20
    meta.weight = 400
    meta.text_decoration = 1
    label.applyText("Ag", meta: meta)
    label.applyTextExtras(fontFamilyCSV: "", fontSynthesis: bakeFontSynthesisAll,
                          textShadowSpec: "0,0,2,4278190080", fontVariantNumeric: 0, underlineOffset: 20)
    label.clipsToBounds = false
    XCTAssertGreaterThan(label.computeTextOverflowPadding().bottom, 5)
    label.clipsToBounds = true
    let clipped = label.computeTextOverflowPadding()
    XCTAssertEqual(clipped.top, 5)
    XCTAssertEqual(clipped.bottom, 5)
    XCTAssertTrue(clipped.forceOverlay)
  }
  #endif

  func testSingleLineToleranceAndEffectiveDrawBox() {
    let font = systemCTFont(size: 14)
    XCTAssertEqual(BakeTextLayoutLogic.singleLineToleranceWidth(text: "", maxLines: 1, fontPointSize: 14, availWidth: 80, ctFont: font), 0)
    XCTAssertEqual(BakeTextLayoutLogic.singleLineToleranceWidth(text: "Hello", maxLines: 1, fontPointSize: 14, availWidth: 80, ctFont: font), 3.0)
    XCTAssertEqual(BakeTextLayoutLogic.singleLineToleranceWidth(text: "Hello", maxLines: 0, fontPointSize: 14, availWidth: 0, ctFont: font), 0)
    XCTAssertEqual(BakeTextLayoutLogic.singleLineToleranceWidth(text: "Hello", maxLines: 0, fontPointSize: 14, availWidth: .nan, ctFont: font), 0)

    // Measure exact advance of "Hello World" and pass availWidth 1pt shorter -> tolerance returns 3.0.
    let cfAttr = CFAttributedStringCreate(nil, "Hello World" as CFString, [kCTFontAttributeName: font] as CFDictionary)!
    let advance = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(cfAttr), nil, nil, nil))
    XCTAssertEqual(
      BakeTextLayoutLogic.singleLineToleranceWidth(text: "Hello World", maxLines: 0, fontPointSize: 14, availWidth: advance - 1.0, ctFont: font),
      3.0
    )
    // Multiline text with newline never widens.
    XCTAssertEqual(
      BakeTextLayoutLogic.singleLineToleranceWidth(text: "Hello\nWorld", maxLines: 0, fontPointSize: 14, availWidth: advance - 1.0, ctFont: font),
      0
    )

    // Centered widening shifts origin left by widen / 2.
    let box = BakeTextLayoutLogic.effectiveDrawBox(
      rect: CGRect(x: 0, y: 0, width: 100, height: 47.6),
      contentInsets: BakeViewEdgeInsets(top: 0, left: 10, bottom: 0, right: 10),
      alignment: .center,
      widen: 3.0,
      hasAppliedLineHeight: true,
      metaLineHeight: 24,
      fontLineHeight: 16,
      contentScaleFactor: 2,
      singleLineDeltaY: 0
    )
    XCTAssertEqual(box.origin.x, 8.5, accuracy: 1e-5)
    XCTAssertEqual(box.size.width, 83.0, accuracy: 1e-5)
    XCTAssertEqual(box.origin.y, -4.0, accuracy: 1e-5)
    // Snapped 47.6pt height for 2 * 24 = 48pt lines gets bumped to 48pt so UILabel won't drop line 2.
    XCTAssertEqual(box.size.height, 48.0, accuracy: 1e-5)
  }

  func testLineClampDisplayStringAndEllipsis() {
    let font = systemCTFont(size: 14)
    let makeAttr: (String) -> NSAttributedString = { s in
      NSAttributedString(string: s, attributes: [NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font])
    }

    // Fits without clamping.
    let fits = BakeTextLayoutLogic.clampDisplayString(
      text: "Short",
      maxLines: 1,
      ellipsis: true,
      availWidth: 200,
      primaryFont: font,
      makeAttributed: makeAttr
    )
    XCTAssertEqual(fits.displayed, "Short")
    XCTAssertNil(fits.clampedPrefix)

    // Clamps single line and appends ellipsis.
    let clamped = BakeTextLayoutLogic.clampDisplayString(
      text: "A long sentence that definitely overflows forty points",
      maxLines: 1,
      ellipsis: true,
      availWidth: 60,
      primaryFont: font,
      makeAttributed: makeAttr
    )
    XCTAssertTrue(clamped.displayed.hasSuffix("…"))
    XCTAssertNotNil(clamped.clampedPrefix)
    XCTAssertEqual(clamped.displayed, (clamped.clampedPrefix ?? "") + "…")

    // Invalid availWidth or ellipsis=false returns original string.
    let unchanged = BakeTextLayoutLogic.clampDisplayString(
      text: "Overflowing text",
      maxLines: 1,
      ellipsis: true,
      availWidth: .nan,
      primaryFont: font,
      makeAttributed: makeAttr
    )
    XCTAssertEqual(unchanged.displayed, "Overflowing text")
    XCTAssertNil(unchanged.clampedPrefix)

    XCTAssertNotNil(BakeTextLayoutLogic.cmapEllipsisGlyph(for: font))

    // Passing pre-built fullAttributed avoids invoking makeAttributed when text fits.
    var makeCalls = 0
    let prebuilt = makeAttr("Fits")
    let reused = BakeTextLayoutLogic.clampDisplayString(
      text: "Fits",
      maxLines: 1,
      ellipsis: true,
      availWidth: 200,
      primaryFont: font,
      fullAttributed: prebuilt,
      makeAttributed: { s in
        makeCalls += 1
        return makeAttr(s)
      }
    )
    XCTAssertEqual(reused.displayed, "Fits")
    XCTAssertEqual(makeCalls, 0)
  }

  /// Chromium 159.0.8154.6, docs/design/cut-words/nowrap.cjs: `white-space: nowrap` cuts at a letter, a clamp of one
  /// line behind a word.
  func testATextOnOneLineIsCutAtALetterAndAClampedOneBehindAWord() {
    let font = systemCTFont(size: 16)
    let attributed: (String) -> NSAttributedString = { s in
      NSAttributedString(string: s, attributes: [NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font])
    }
    func width(_ s: String) -> CGFloat {
      CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attributed(s)), nil, nil, nil))
    }
    func kept(_ text: String, _ width: CGFloat, atLetter: Bool) -> String? {
      BakeTextLayoutLogic.clampDisplayString(
        text: text, maxLines: 1, ellipsis: true, cutAtLetter: atLetter, availWidth: width, primaryFont: font,
        makeAttributed: attributed
      ).clampedPrefix
    }
    let sign = BakeTextLayoutLogic.cmapEllipsisGlyph(for: font)!.advance
    let text = "Cache the product list"
    let box = width("Cache the pro") + sign + 1
    XCTAssertEqual(kept(text, box, atLetter: true), "Cache the pro")
    XCTAssertEqual(kept(text, box, atLetter: false)?.trimmingCharacters(in: .whitespaces), "Cache the")
    let exact = width("Cache the pro") + sign
    XCTAssertEqual(kept(text, exact, atLetter: true), "Cache the pro", "the box is as wide as the letters and the sign")
    XCTAssertEqual(kept(text, exact - 2 / 64, atLetter: true), "Cache the pr", "2/64 px too wide; the desktop keeps the letter")
    XCTAssertNil(kept(text, width(text) + 1, atLetter: true), "it fits")
    XCTAssertEqual(kept(text, 2, atLetter: true), "C", "the first letter stays without room")
    let letter = "e\u{301}"
    XCTAssertEqual(kept(letter + letter + letter + letter, width(letter + letter) + sign + 1, atLetter: true), letter + letter)
    let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
    XCTAssertEqual(kept(family + family + family, width(family) + sign + 1, atLetter: true), family)
  }

  func testALineThatIsCutAtALetterStandsAtTheStartEdge() {
    for align in [BakeTextAlignmentKind.center, .right, .left, .natural] {
      XCTAssertEqual(BakeTextLayoutLogic.alignment(align, cut: true, rightToLeft: false), .left)
      XCTAssertEqual(BakeTextLayoutLogic.alignment(align, cut: true, rightToLeft: true), .right)
      XCTAssertEqual(BakeTextLayoutLogic.alignment(align, cut: false, rightToLeft: true), align)
    }
  }

  func testAFieldHasItsTextInTheMiddleOfItsLine() {
    func shift(_ line: CGFloat, _ font: CGFloat, _ scale: CGFloat) -> CGFloat {
      BakeTextLayoutLogic.fieldLineShift(lineHeight: line, fontLineHeight: font, scale: scale)
    }
    XCTAssertEqual(shift(20, 14, 2), 3, accuracy: 1e-5)
    XCTAssertEqual(shift(19, 14, 2), 2.5, accuracy: 1e-5)
    XCTAssertEqual(shift(19, 14, 1), 3, accuracy: 1e-5, "2 above and 3 below the text")
    XCTAssertEqual(shift(10, 14, 2), -2, accuracy: 1e-5, "a line lower than its text")
    XCTAssertEqual(shift(0, 14, 2), 0, "line-height: normal")
  }

  func testSingleLineFitAndAlignedLineX() {
    XCTAssertFalse(BakeTextLayoutLogic.isSingleLineFit(hasNewline: true, maxLines: 0, lineWidth: 10, availWidth: 100, availHeight: 20, lineHeight: 20))
    XCTAssertTrue(BakeTextLayoutLogic.isSingleLineFit(hasNewline: false, maxLines: 1, lineWidth: 200, availWidth: 100, availHeight: 20, lineHeight: 20))
    XCTAssertTrue(BakeTextLayoutLogic.isSingleLineFit(hasNewline: false, maxLines: 0, lineWidth: 100.04, availWidth: 100, availHeight: 60, lineHeight: 20))
    XCTAssertTrue(BakeTextLayoutLogic.isSingleLineFit(hasNewline: false, maxLines: 0, lineWidth: 102.0, availWidth: 100, availHeight: 24, lineHeight: 20))
    XCTAssertFalse(BakeTextLayoutLogic.isSingleLineFit(hasNewline: false, maxLines: 0, lineWidth: 102.0, availWidth: 100, availHeight: 60, lineHeight: 20))
    XCTAssertFalse(BakeTextLayoutLogic.isSingleLineFit(hasNewline: false, maxLines: 0, lineWidth: .nan, availWidth: 100, availHeight: 20, lineHeight: 20))

    XCTAssertEqual(BakeTextLayoutLogic.alignedLineX(alignment: .left, insetLeft: 8, availWidth: 100, lineWidth: 40), 8, accuracy: 1e-5)
    XCTAssertEqual(BakeTextLayoutLogic.alignedLineX(alignment: .natural, insetLeft: 8, availWidth: 100, lineWidth: 40), 8, accuracy: 1e-5)
    XCTAssertEqual(BakeTextLayoutLogic.alignedLineX(alignment: .center, insetLeft: 8, availWidth: 100, lineWidth: 40), 38, accuracy: 1e-5)
    XCTAssertEqual(BakeTextLayoutLogic.alignedLineX(alignment: .right, insetLeft: 8, availWidth: 100, lineWidth: 40), 68, accuracy: 1e-5)
  }
}
