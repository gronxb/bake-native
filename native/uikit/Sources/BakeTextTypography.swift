import CBakeNativeRust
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

  static let supportedMask: UInt8 =
    liningNums | oldstyleNums | proportionalNums | tabularNums | slashedZero
}

/// One line of `text-decoration` in points, y down.
struct BakeDecorationLine: Equatable {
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

  /// Where the core puts both lines of one line of text (`decoration_lines`). All lengths are points, `ascent` the one
  /// that placed the baseline. No `offset` is `auto`. The lines are on whole device pixels.
  static func decorationLines(
    baselineY: CGFloat, fontSize: Float, ascent: Double, offset: CGFloat?, scale: Double
  ) -> (underline: BakeDecorationLine, lineThrough: BakeDecorationLine) {
    let s = Float(scale)
    let lines = bake_native_decoration_lines(
      Float(baselineY) * s, fontSize * s, Float(ascent) * s, offset.map { Float($0) } ?? .nan, s
    )
    func line(_ top: Int32) -> BakeDecorationLine {
      BakeDecorationLine(top: CGFloat(top) / CGFloat(scale), height: CGFloat(lines.thickness) / CGFloat(scale))
    }
    return (line(lines.underline_top), line(lines.line_through_top))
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
