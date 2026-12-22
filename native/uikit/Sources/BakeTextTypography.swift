import CoreGraphics
import CoreText
import Foundation

/// Bitmask constants matching `bake_css::FontVariantNumeric` / `bake_core::text_extras::inherited_font_variant_numeric`.
enum BakeFontVariantNumeric {
  static let normal: UInt8 = 0
  static let liningNums: UInt8 = 1 << 0       // lnum
  static let oldstyleNums: UInt8 = 1 << 1     // onum
  static let proportionalNums: UInt8 = 1 << 2 // pnum
  static let tabularNums: UInt8 = 1 << 3      // tnum
  static let slashedZero: UInt8 = 1 << 4      // zero

  /// Core sets it to ask for the width of the "…" a cut line ends in (`INSERTED_ELLIPSIS`).
  static let insertedEllipsis: UInt8 = 1 << 7

  static let supportedMask: UInt8 =
    liningNums | oldstyleNums | proportionalNums | tabularNums | slashedZero
}

/// Chromium-exact underline band in CSS points (y-down coordinate space).
struct BakeUnderlineRect: Equatable {
  let top: CGFloat
  let height: CGFloat

  var bottom: CGFloat { top + height }
}

/// Pure typography helpers for CSS `text-underline-offset` and `font-variant-numeric`.
enum BakeTextTypography {
  /// Converts the C ABI float (`NAN` == `auto`, finite CSS px otherwise) into `CGFloat?`.
  @inline(__always)
  static func parseUnderlineOffset(_ raw: Float) -> CGFloat? {
    raw.isFinite ? CGFloat(raw) : nil
  }

  /// Computes the Chromium-exact underline `(top, height)` in CSS points for an alphabetic
  /// `baselineY`, `fontSize`, and optional explicit `text-underline-offset` (`nil` == `auto`).
  ///
  /// Matches `bake_core::text_extras::compute_underline_rect`:
  /// - `T = max(1.0, fontSize / 10.0)`
  /// - `height = max(1.0, floor(T))`
  /// - `gap = explicitOffset ?? max(1.0, ceil(T / 2.0))`
  /// - `top = floor(baselineY + gap + 0.5)`
  static func computeUnderlineRect(
    baselineY: CGFloat,
    fontSize: CGFloat,
    explicitOffset: CGFloat?
  ) -> BakeUnderlineRect {
    let t = max(1.0, fontSize / 10.0)
    let height = max(1.0, floor(t))
    let gap: CGFloat
    if let explicitOffset, explicitOffset.isFinite {
      gap = explicitOffset
    } else {
      gap = max(1.0, ceil(t / 2.0))
    }
    let top = floor(baselineY + gap + 0.5)
    return BakeUnderlineRect(top: top, height: height)
  }

  /// OpenType 4-character feature tags enabled by `bits`.
  static func openTypeFeatureTags(for bits: UInt8) -> [String] {
    let masked = bits & BakeFontVariantNumeric.supportedMask
    guard masked != 0 else { return [] }
    var tags: [String] = []
    if (masked & BakeFontVariantNumeric.liningNums) != 0 { tags.append("lnum") }
    if (masked & BakeFontVariantNumeric.oldstyleNums) != 0 { tags.append("onum") }
    if (masked & BakeFontVariantNumeric.proportionalNums) != 0 { tags.append("pnum") }
    if (masked & BakeFontVariantNumeric.tabularNums) != 0 { tags.append("tnum") }
    if (masked & BakeFontVariantNumeric.slashedZero) != 0 { tags.append("zero") }
    return tags
  }

  /// Apple AAT `(kCTFontFeatureTypeIdentifierKey, kCTFontFeatureSelectorIdentifierKey)` pairs
  /// enabled by `bits` so system fonts (SF Pro) and OpenType `@font-face` fonts render identically.
  static func aatFeatureSelectors(for bits: UInt8) -> [(type: Int, selector: Int)] {
    let masked = bits & BakeFontVariantNumeric.supportedMask
    guard masked != 0 else { return [] }
    var selectors: [(type: Int, selector: Int)] = []
    if (masked & BakeFontVariantNumeric.liningNums) != 0 {
      selectors.append((Int(kNumberCaseType), Int(kUpperCaseNumbersSelector)))
    }
    if (masked & BakeFontVariantNumeric.oldstyleNums) != 0 {
      selectors.append((Int(kNumberCaseType), Int(kLowerCaseNumbersSelector)))
    }
    if (masked & BakeFontVariantNumeric.proportionalNums) != 0 {
      selectors.append((Int(kNumberSpacingType), Int(kProportionalNumbersSelector)))
    }
    if (masked & BakeFontVariantNumeric.tabularNums) != 0 {
      selectors.append((Int(kNumberSpacingType), Int(kMonospacedNumbersSelector)))
    }
    if (masked & BakeFontVariantNumeric.slashedZero) != 0 {
      selectors.append((Int(kTypographicExtrasType), Int(kSlashedZeroOnSelector)))
    }
    return selectors
  }

  /// CoreText `kCTFontFeatureSettingsAttribute` array emitting BOTH OpenType feature tags
  /// (`kCTFontOpenTypeFeatureTag`/`kCTFontOpenTypeFeatureValue`) and Apple AAT selectors
  /// (`kCTFontFeatureTypeIdentifierKey`/`kCTFontFeatureSelectorIdentifierKey`).
  static func ctFeatureSettings(for bits: UInt8) -> [[CFString: Any]] {
    let tags = openTypeFeatureTags(for: bits)
    guard !tags.isEmpty else { return [] }
    var settings: [[CFString: Any]] = []
    settings.reserveCapacity(tags.count * 2)
    for tag in tags {
      settings.append([
        kCTFontOpenTypeFeatureTag: tag as CFString,
        kCTFontOpenTypeFeatureValue: 1 as NSNumber,
      ])
    }
    for (typeId, selectorId) in aatFeatureSelectors(for: bits) {
      settings.append([
        kCTFontFeatureTypeIdentifierKey: typeId as NSNumber,
        kCTFontFeatureSelectorIdentifierKey: selectorId as NSNumber,
      ])
    }
    return settings
  }

  /// Returns a copy of `descriptor` with `font-variant-numeric` feature settings applied
  /// (or `descriptor` unchanged when no supported numeric bits are set).
  static func applyingFontVariantNumeric(
    _ bits: UInt8,
    to descriptor: CTFontDescriptor
  ) -> CTFontDescriptor {
    let settings = ctFeatureSettings(for: bits)
    guard !settings.isEmpty else { return descriptor }
    let attrs: [CFString: Any] = [kCTFontFeatureSettingsAttribute: settings]
    return CTFontDescriptorCreateCopyWithAttributes(descriptor, attrs as CFDictionary)
  }

  /// Returns a copy of `font` with `font-variant-numeric` feature settings applied
  /// (or `font` unchanged when no supported numeric bits are set).
  static func applyingFontVariantNumeric(
    _ bits: UInt8,
    to font: CTFont
  ) -> CTFont {
    let settings = ctFeatureSettings(for: bits)
    guard !settings.isEmpty else { return font }
    let featureDesc = CTFontDescriptorCreateWithAttributes(
      [kCTFontFeatureSettingsAttribute: settings] as CFDictionary
    )
    return CTFontCreateCopyWithAttributes(font, 0, nil, featureDesc)
  }
}
