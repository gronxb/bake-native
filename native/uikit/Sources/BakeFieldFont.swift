#if canImport(UIKit)
import CoreText
import UIKit

/// The font of a text field. UIKit draws a field in one font, so the other fonts of `font-family` are the fallbacks of
/// that font. It is made again only when the style, the bundle's fonts or the default font change.
@MainActor
struct BakeFieldFont {
  private struct Style: Equatable {
    var families = ""
    var synthesis = bakeFontSynthesisAll
    var size: CGFloat = 0
    var weight: UInt16 = 400
    var italic = false
    var numeric: UInt8 = 0
  }

  private var style = Style()
  private var made: (style: Style, base: UIFont, font: UIFont)?
  private weak var bundle: BakeBundleFonts?

  /// False when nothing changed.
  mutating func use(families: String, synthesis: UInt8) -> Bool {
    guard families != style.families || synthesis != style.synthesis else { return false }
    style.families = families
    style.synthesis = synthesis
    return true
  }

  mutating func font(fonts: BakeRootFonts, size: CGFloat, weight: UInt16, italic: Bool, numeric: UInt8) -> UIFont {
    (style.size, style.weight, style.italic, style.numeric) = (size, weight, italic, numeric)
    let base = fonts.font(size: size, weight: weight, italic: italic, fontVariantNumeric: numeric)
    let current = fonts.current
    if let made, made.style == style, made.base === base, bundle === current { return made.font }
    let font = current.fieldFont(
      familiesCSV: style.families, size: size, weight: weight, italic: italic, synthesis: style.synthesis,
      defaultFamily: BakeFontRegistry.defaultFamily, fallbackFont: base as CTFont, fontVariantNumeric: numeric
    ) as UIFont
    made = (style, base, font)
    bundle = current
    return font
  }
}
#endif
