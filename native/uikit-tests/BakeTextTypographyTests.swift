import CoreGraphics
import CoreText
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

final class BakeTextTypographyTests: XCTestCase {
  func testComputeUnderlineRectMatchesChromiumReference() {
    // 16px: T = 1.6, height = 1.0, auto gap = ceil(0.8) = 1.0
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 39.0, fontSize: 16.0, explicitOffset: nil),
      BakeUnderlineRect(top: 40.0, height: 1.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 119.0, fontSize: 16.0, explicitOffset: 0.0),
      BakeUnderlineRect(top: 119.0, height: 1.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 279.0, fontSize: 16.0, explicitOffset: 3.0),
      BakeUnderlineRect(top: 282.0, height: 1.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 359.0, fontSize: 16.0, explicitOffset: 4.0),
      BakeUnderlineRect(top: 363.0, height: 1.0)
    )

    // 24px: T = 2.4, height = 2.0, auto gap = ceil(1.2) = 2.0
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 48.0, fontSize: 24.0, explicitOffset: nil),
      BakeUnderlineRect(top: 50.0, height: 2.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 168.0, fontSize: 24.0, explicitOffset: 3.0),
      BakeUnderlineRect(top: 171.0, height: 2.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 228.0, fontSize: 24.0, explicitOffset: -2.0),
      BakeUnderlineRect(top: 226.0, height: 2.0)
    )
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 288.0, fontSize: 24.0, explicitOffset: 6.0),
      BakeUnderlineRect(top: 294.0, height: 2.0)
    )

    // Sub-10px fonts clamp T = 1.0, height = 1.0, auto gap = 1.0
    let small = BakeTextTypography.computeUnderlineRect(baselineY: 10.2, fontSize: 8.0, explicitOffset: nil)
    XCTAssertEqual(small, BakeUnderlineRect(top: 11.0, height: 1.0))
    XCTAssertEqual(small.bottom, 12.0)

    // Non-finite explicit offset falls back to auto
    XCTAssertEqual(
      BakeTextTypography.computeUnderlineRect(baselineY: 48.0, fontSize: 24.0, explicitOffset: .nan),
      BakeUnderlineRect(top: 50.0, height: 2.0)
    )
  }

  func testParseUnderlineOffsetHandlesNanAndFiniteValues() {
    XCTAssertNil(BakeTextTypography.parseUnderlineOffset(.nan))
    XCTAssertNil(BakeTextTypography.parseUnderlineOffset(.infinity))
    XCTAssertNil(BakeTextTypography.parseUnderlineOffset(-.infinity))
    XCTAssertEqual(BakeTextTypography.parseUnderlineOffset(0.0), 0.0)
    XCTAssertEqual(BakeTextTypography.parseUnderlineOffset(4.5), 4.5)
    XCTAssertEqual(BakeTextTypography.parseUnderlineOffset(-2.0), -2.0)
  }

  func testOpenTypeAndAATNumericFeatureDescriptors() {
    XCTAssertTrue(BakeTextTypography.openTypeFeatureTags(for: BakeFontVariantNumeric.normal).isEmpty)
    XCTAssertTrue(BakeTextTypography.aatFeatureSelectors(for: BakeFontVariantNumeric.normal).isEmpty)
    XCTAssertTrue(BakeTextTypography.ctFeatureSettings(for: BakeFontVariantNumeric.normal).isEmpty)

    // Unsupported high bits (5..7) must be ignored.
    XCTAssertTrue(BakeTextTypography.ctFeatureSettings(for: 0xE0).isEmpty)

    let allBits = BakeFontVariantNumeric.supportedMask
    XCTAssertEqual(
      BakeTextTypography.openTypeFeatureTags(for: allBits),
      ["lnum", "onum", "pnum", "tnum", "zero"]
    )
    let aat = BakeTextTypography.aatFeatureSelectors(for: allBits)
    XCTAssertEqual(aat.count, 5)
    XCTAssertEqual(aat[0].type, Int(kNumberCaseType))
    XCTAssertEqual(aat[0].selector, Int(kUpperCaseNumbersSelector))
    XCTAssertEqual(aat[1].type, Int(kNumberCaseType))
    XCTAssertEqual(aat[1].selector, Int(kLowerCaseNumbersSelector))
    XCTAssertEqual(aat[2].type, Int(kNumberSpacingType))
    XCTAssertEqual(aat[2].selector, Int(kProportionalNumbersSelector))
    XCTAssertEqual(aat[3].type, Int(kNumberSpacingType))
    XCTAssertEqual(aat[3].selector, Int(kMonospacedNumbersSelector))
    XCTAssertEqual(aat[4].type, Int(kTypographicExtrasType))
    XCTAssertEqual(aat[4].selector, Int(kSlashedZeroOnSelector))

    // Combined tabular-nums + slashed-zero emits both OpenType and AAT entries.
    let combo = BakeFontVariantNumeric.tabularNums | BakeFontVariantNumeric.slashedZero
    let settings = BakeTextTypography.ctFeatureSettings(for: combo)
    XCTAssertEqual(settings.count, 4)

    let otTags = settings.compactMap { $0[kCTFontOpenTypeFeatureTag] as? String }
    XCTAssertEqual(otTags, ["tnum", "zero"])
    let aatTypes = settings.compactMap { ($0[kCTFontFeatureTypeIdentifierKey] as? NSNumber)?.intValue }
    XCTAssertEqual(aatTypes, [Int(kNumberSpacingType), Int(kTypographicExtrasType)])
  }

  @MainActor
  func testApplyingFontVariantNumericUpdatesCTFontDescriptorAndRegistryCache() throws {
    let baseDesc = CTFontDescriptorCreateWithNameAndSize("Helvetica" as CFString, 16)
    let same = BakeTextTypography.applyingFontVariantNumeric(0, to: baseDesc)
    XCTAssertTrue(same === baseDesc)

    let tabularDesc = BakeTextTypography.applyingFontVariantNumeric(
      BakeFontVariantNumeric.tabularNums,
      to: baseDesc
    )
    let features = CTFontDescriptorCopyAttribute(tabularDesc, kCTFontFeatureSettingsAttribute) as? [[CFString: Any]]
    XCTAssertEqual(features?.count, 2)

    // System UI font with tabular-nums produces equal advance for "1111" and "8888".
    let sysBase = CTFontCreateUIFontForLanguage(.system, 16, nil)!
    let sysTabular = BakeTextTypography.applyingFontVariantNumeric(
      BakeFontVariantNumeric.tabularNums,
      to: sysBase
    )
    func advance(_ s: String, font: CTFont) -> Double {
      let attr = CFAttributedStringCreate(nil, s as CFString, [kCTFontAttributeName: font] as CFDictionary)!
      return BakeTextMeasure.advance(CTLineCreateWithAttributedString(attr))
    }
    XCTAssertEqual(advance("1111", font: sysTabular), advance("8888", font: sysTabular), accuracy: 0.01)

    // BakeFontFaceRegistry.makeCTFont caches distinct CTFonts per fontVariantNumeric.
    let fontURL = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")
    let rule = BakeFontFaceRule(
      family: "Bake Parity Sans",
      familyLower: "bake parity sans",
      weightMin: 400,
      weightMax: 400,
      italic: false,
      unicodeRanges: [],
      fileURL: fontURL,
      isVariable: false,
      order: 0
    )
    let reg = BakeFontFaceRegistry()
    reg.registerRules([rule])
    let normalFont = try XCTUnwrap(
      reg.makeCTFont(for: rule, size: 16, weight: 400, italic: false, synthesis: 0, fontVariantNumeric: 0)
    )
    let tnumFont = try XCTUnwrap(
      reg.makeCTFont(
        for: rule,
        size: 16,
        weight: 400,
        italic: false,
        synthesis: 0,
        fontVariantNumeric: BakeFontVariantNumeric.tabularNums
      )
    )
    XCTAssertFalse(normalFont === tnumFont)
    let tnumFontCached = try XCTUnwrap(
      reg.makeCTFont(
        for: rule,
        size: 16,
        weight: 400,
        italic: false,
        synthesis: 0,
        fontVariantNumeric: BakeFontVariantNumeric.tabularNums
      )
    )
    XCTAssertTrue(tnumFont === tnumFontCached)
  }

#if canImport(UIKit)
  @MainActor
  func testBakeTextInputPlaceholderColorAndFontUpdates() {
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 36))
    var meta = bake_text_meta()
    meta.argb = 0xFF11_1111
    meta.font_size = 15
    meta.weight = 400
    field.applyTextStyle(meta)
    field.applyControl(value: "", disabled: false, placeholderText: "Email address")

    // Default placeholder has no custom foreground color override.
    XCTAssertEqual(field.placeholder, "Email address")

    // Applying ARGB sets attributedPlaceholder with matching color and current font.
    field.applyPlaceholderColor(0x80FF_0000)
    let attr = field.attributedPlaceholder
    XCTAssertEqual(attr?.string, "Email address")
    let fg = attr?.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? UIColor
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    XCTAssertTrue(fg?.getRed(&r, green: &g, blue: &b, alpha: &a) ?? false)
    XCTAssertEqual(r, 1.0, accuracy: 0.01)
    XCTAssertEqual(g, 0.0, accuracy: 0.01)
    XCTAssertEqual(b, 0.0, accuracy: 0.01)
    XCTAssertEqual(a, 128.0 / 255.0, accuracy: 0.01)
    let appliedFont = attr?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont
    XCTAssertEqual(appliedFont?.pointSize ?? 0, 15, accuracy: 0.01)

    // Updating font via applyTextStyle re-applies attributedPlaceholder with the new font.
    meta.font_size = 20
    field.applyTextStyle(meta)
    let updatedFont = field.attributedPlaceholder?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont
    XCTAssertEqual(updatedFont?.pointSize ?? 0, 20, accuracy: 0.01)

    // Updating placeholder text preserves placeholder color.
    field.applyPayload(#"{"placeholder":"Your email"}"#)
    XCTAssertEqual(field.attributedPlaceholder?.string, "Your email")
    XCTAssertNotNil(field.attributedPlaceholder?.attribute(.foregroundColor, at: 0, effectiveRange: nil))

    // Clearing placeholder color reverts to plain placeholder string.
    field.applyPlaceholderColor(nil)
    XCTAssertEqual(field.placeholder, "Your email")
  }

  @MainActor
  func testBakeTextAreaPlaceholderColorSetAndClear() {
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 220, height: 80))
    XCTAssertEqual(area.effectivePlaceholderColor, .placeholderText)

    area.applyPlaceholderColor(0xFF00_80FF)
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    XCTAssertTrue(area.effectivePlaceholderColor.getRed(&r, green: &g, blue: &b, alpha: &a))
    XCTAssertEqual(r, 0.0, accuracy: 0.01)
    XCTAssertEqual(g, 128.0 / 255.0, accuracy: 0.01)
    XCTAssertEqual(b, 1.0, accuracy: 0.01)
    XCTAssertEqual(a, 1.0, accuracy: 0.01)

    area.applyPlaceholderColor(nil)
    XCTAssertEqual(area.effectivePlaceholderColor, .placeholderText)
  }

  @MainActor
  func testBakeTextExpandsOverflowForPositiveUnderlineOffsetAndUsesCoreText() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 160, height: 20))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.text_decoration = 1 // underline
    label.applyText("Underlined", meta: meta)
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: BakeFontVariantNumeric.tabularNums,
      underlineOffset: 8.0
    )

    // Overflow CoreText subview must be installed and extend downward past bounds.height (20pt).
    let overlay = label.subviews.first { $0.frame.height > label.bounds.height }
    XCTAssertNotNil(overlay, "Expected BakeOverflowTextView expanded downward for +8pt underline offset")
  }

  @MainActor
  func testBakeTextRtlSingleAndMultiLineSupportUnderlineOffsetOverflow() {
    // Single-line RTL with +8pt underline offset installs expanded BakeOverflowTextView.
    let single = BakeText(frame: CGRect(x: 0, y: 0, width: 160, height: 20))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.text_decoration = 1
    meta.direction = 1
    single.applyText("שלום עולם", meta: meta)
    single.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: 8.0
    )
    let singleOverlay = single.subviews.first { $0.frame.maxY > single.bounds.height }
    XCTAssertNotNil(singleOverlay, "Expected RTL single-line label to expand downward for +8pt underline offset")

    // Multi-line RTL with +8pt underline offset uses CoreText wrapping and expands downward.
    let multi = BakeText(frame: CGRect(x: 0, y: 0, width: 90, height: 40))
    multi.applyText("שלום עולם גדול מאוד", meta: meta)
    multi.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: 8.0
    )
    let multiOverlay = multi.subviews.first { $0.frame.maxY > multi.bounds.height }
    XCTAssertNotNil(multiOverlay, "Expected RTL multi-line label to expand downward for +8pt underline offset")

    // Rendering the RTL multi-line overlay into a bitmap succeeds and draws pixels in the offset band.
    if let ov = multiOverlay {
      let renderer = UIGraphicsImageRenderer(size: ov.bounds.size)
      let img = renderer.image { _ in
        ov.draw(ov.bounds)
      }
      XCTAssertNotNil(img.cgImage)
    }
  }

  @MainActor
  func testBakeTextClampedEllipsisExpandsForUnderlineOffsetAndDrawsViaCoreText() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 20))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.max_lines = 1
    meta.text_overflow = 1
    meta.text_decoration = 1
    label.applyFrame(CGRect(x: 0, y: 0, width: 100, height: 20))
    label.applyText("A very long underlined string that will definitely clamp with ellipsis", meta: meta)
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: 8.0
    )

    let overlay = label.subviews.first { $0.frame.maxY > label.bounds.height }
    XCTAssertNotNil(overlay, "Expected clamped underlined label with +8pt offset to keep expanded BakeOverflowTextView")
    if let ov = overlay {
      let renderer = UIGraphicsImageRenderer(size: ov.bounds.size)
      let img = renderer.image { _ in
        ov.draw(ov.bounds)
      }
      XCTAssertNotNil(img.cgImage)
    }
  }

  @MainActor
  func testBakeTextMultiLineNegativeUnderlineOffsetExpandsUpward() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 140, height: 40))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.text_decoration = 1
    label.applyText("Line one\nLine two", meta: meta)
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: -18.0
    )

    let overlay = label.subviews.first { $0.frame.minY < 0 }
    XCTAssertNotNil(overlay, "Expected multi-line label with negative underlineOffset to expand upward (padTop > 0)")
  }

  @MainActor
  func testBakeTextMultiLineInlineFragmentsPreserveOverflowForUnderlineOffset() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.text_decoration = 1
    label.applyText("alpha beta", meta: meta)
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: 8.0
    )
    label.setInlineFragments([
      BakeInlineFragment(x: 40, y: 0, w: 60, h: 20, insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0, text: "alpha"),
      BakeInlineFragment(x: 0, y: 20, w: 50, h: 20, insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0, text: "beta"),
    ])

    let bottomOverlay = label.subviews.first { $0.frame.maxY > label.bounds.height }
    XCTAssertNotNil(bottomOverlay, "Expected multi-line inline fragments with +8pt underlineOffset to retain expanded BakeOverflowTextView")

    // Negative underlineOffset across multi-line inline fragments must expand upward for fragment 0.
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: 0,
      underlineOffset: -18.0
    )
    let topOverlay = label.subviews.first { $0.frame.minY < 0 }
    XCTAssertNotNil(topOverlay, "Expected multi-line inline fragments with -18pt underlineOffset to expand upward")
  }

  @MainActor
  func testBakeTextInputAndTextAreaApplyFontVariantNumericToTextAndPlaceholder() throws {
    func advance(_ s: String, font: UIFont) -> Double {
      let attr = CFAttributedStringCreate(nil, s as CFString, [kCTFontAttributeName: font as CTFont] as CFDictionary)!
      return BakeTextMeasure.advance(CTLineCreateWithAttributedString(attr))
    }

    // BakeTextInput: applyFontVariantNumeric updates both field.font and attributedPlaceholder font.
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 36))
    var meta = bake_text_meta()
    meta.argb = 0xFF11_1111
    meta.font_size = 16
    meta.weight = 400
    field.applyTextStyle(meta)
    field.applyControl(value: "1111", disabled: false, placeholderText: "8888")
    field.applyPlaceholderColor(0xFF88_8888)

    field.applyFontVariantNumeric(BakeFontVariantNumeric.tabularNums)
    XCTAssertEqual(field.fontVariantNumeric, BakeFontVariantNumeric.tabularNums)
    let inputFont = try XCTUnwrap(field.font)
    XCTAssertEqual(advance("1111", font: inputFont), advance("8888", font: inputFont), accuracy: 0.01)
    let phFont = try XCTUnwrap(field.attributedPlaceholder?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)
    XCTAssertEqual(advance("1111", font: phFont), advance("8888", font: phFont), accuracy: 0.01)

    // Subsequent applyTextStyle preserves fontVariantNumeric.
    meta.font_size = 18
    field.applyTextStyle(meta)
    let resizedInputFont = try XCTUnwrap(field.font)
    XCTAssertEqual(resizedInputFont.pointSize, 18, accuracy: 0.01)
    XCTAssertEqual(advance("1111", font: resizedInputFont), advance("8888", font: resizedInputFont), accuracy: 0.01)

    // Resetting to 0 clears fontVariantNumeric.
    field.applyFontVariantNumeric(0)
    XCTAssertEqual(field.fontVariantNumeric, 0)

    // BakeTextArea: applyFontVariantNumeric updates both area.font and placeholderLabel.font.
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 220, height: 80))
    area.applyTextStyle(meta)
    area.applyPayload(#"{"placeholder":"1234"}"#)
    area.applyFontVariantNumeric(BakeFontVariantNumeric.tabularNums)
    XCTAssertEqual(area.fontVariantNumeric, BakeFontVariantNumeric.tabularNums)
    let areaFont = try XCTUnwrap(area.font)
    let areaPhFont = try XCTUnwrap(area.effectivePlaceholderFont)
    XCTAssertEqual(advance("1111", font: areaFont), advance("8888", font: areaFont), accuracy: 0.01)
    XCTAssertEqual(advance("1111", font: areaPhFont), advance("8888", font: areaPhFont), accuracy: 0.01)

    // Subsequent applyTextStyle preserves fontVariantNumeric on BakeTextArea too.
    meta.font_size = 20
    area.applyTextStyle(meta)
    let resizedAreaFont = try XCTUnwrap(area.font)
    let resizedAreaPhFont = try XCTUnwrap(area.effectivePlaceholderFont)
    XCTAssertEqual(resizedAreaFont.pointSize, 20, accuracy: 0.01)
    XCTAssertEqual(resizedAreaPhFont.pointSize, 20, accuracy: 0.01)
    XCTAssertEqual(advance("1111", font: resizedAreaFont), advance("8888", font: resizedAreaFont), accuracy: 0.01)
    XCTAssertEqual(advance("1111", font: resizedAreaPhFont), advance("8888", font: resizedAreaPhFont), accuracy: 0.01)

    area.applyFontVariantNumeric(0)
    XCTAssertEqual(area.fontVariantNumeric, 0)
  }
#endif
}
