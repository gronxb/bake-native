import Foundation
#if canImport(UIKit)
import CoreText
import UIKit
#endif

/// The fonts of one root. It is the only owner of its bundle's set: the root's views hold this object and
/// ask it each time, so a view that outlives its root keeps no fonts alive.
@MainActor
package final class BakeRootFonts {
  /// For a view outside a root. It never has a bundle.
  package static let unopened = BakeRootFonts()

  private let table: BakeBundleFontsTable
  private(set) var bundle: BakeBundleFonts?

  init(table: BakeBundleFontsTable = .shared) {
    self.table = table
  }

  /// What the root measures and draws with, also before a bundle is open and after it is closed.
  var current: BakeBundleFonts { bundle ?? BakeBundleFonts.withoutBundle }

  @discardableResult
  func open(_ directory: URL) -> BakeBundleFonts {
    let fonts = table.open(directory)
    bundle = fonts
    return fonts
  }

  func close() {
    bundle = nil
  }

  #if canImport(UIKit)
  /// The font of `system-ui`, and of text whose families are not found.
  func font(size: CGFloat, weight: UInt16, italic: Bool = false, fontVariantNumeric: UInt8 = 0) -> UIFont {
    current.defaults.font(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
  }

  /// The font for a CSS family, or for a name inside a font file. Nil when there is no such font.
  /// Without a `weight`, a PostScript or full name keeps the weight of its file.
  func font(family: String, size: CGFloat, weight: Int?, italic: Bool) -> UIFont? {
    if let own = current.bundleFont(named: family, size: size, weight: weight, italic: italic) { return own as UIFont }
    guard BakeBundleFonts.isKeyword(family.lowercased()) else {
      return BakeInstalledFonts.font(named: family, size: size, weight: weight, italic: italic)
    }
    let css = UInt16(clamping: weight ?? 400)
    return current.firstAvailableFont(
      families: [family], size: size, weight: css, italic: italic, synthesis: bakeFontSynthesisAll,
      fallbackFont: font(size: size, weight: css, italic: italic) as CTFont
    ).map { $0.font as UIFont }
  }

  func ctAttributes(
    size: CGFloat, weight: UInt16, italic: Bool = false, fontVariantNumeric: UInt8 = 0
  ) -> (UIFont, CFDictionary) {
    current.defaults.ctAttributes(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
  }
  #endif
}
