#if canImport(UIKit)
import CoreText
import UIKit

/// Everything that the attributes of a text are made from, besides the text. They are made here only, so what another
/// attribute needs has to be a value of this type, and two texts of equal inputs have equal attributes.
struct BakeTextInputs: Equatable {
  /// The font of the system for the text, where none of `families` has it.
  let font: UIFont
  let size: Float
  let weight: UInt16
  let italic: Bool
  let letterSpacing: Float
  let isRightToLeft: Bool
  let families: String
  let synthesis: UInt8
  let numeric: UInt8
  /// `BakeTextLines.fontChanges`: the fonts of the app are global, and the same family can become another font.
  let fontChanges: Int

  var tracking: CGFloat? { abs(letterSpacing) > 0.01 ? CGFloat(letterSpacing) : nil }

  /// The attributes without a font of the app, and without tracking.
  var base: [NSAttributedString.Key: Any] {
    guard isRightToLeft else { return [.font: font] }
    let ps = NSMutableParagraphStyle()
    ps.baseWritingDirection = .rightToLeft
    return [.font: font, .paragraphStyle: ps]
  }

  /// `text` with the fonts of the app and the other attributes of `base`. Nil when no family matches.
  @MainActor
  func customText(
    _ text: String, base: [NSAttributedString.Key: Any]
  ) -> (attributed: NSAttributedString, primaryFont: CTFont, primaryFamily: String?)? {
    let fonts = BakeBundleFonts.current
    guard !families.isEmpty,
          fonts.hasCustomMatch(familiesCSV: families, defaultFamily: BakeFontRegistry.defaultFamily, text: text)
    else { return nil }
    var extra = base
    extra.removeValue(forKey: .font)
    return fonts.buildAttributedString(
      text: text, familiesCSV: families, size: CGFloat(size), weight: weight, italic: italic, synthesis: synthesis,
      fallbackFont: font as CTFont, extraAttrs: extra, fontVariantNumeric: numeric
    ).map { ($0.attributed, $0.primaryFont, $0.primaryFamily) }
  }
}

/// The number of lines of a text, with what it depends on. The label drops it with the text.
struct BakeCountedLines {
  struct Place: Equatable {
    let inputs: BakeTextInputs
    let width: CGFloat
    let scale: Double
    /// Where the count ends.
    let most: Int
  }

  let place: Place
  let count: Int
}
#endif
