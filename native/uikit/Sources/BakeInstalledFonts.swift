#if canImport(UIKit)
import CoreText
import UIKit

/// The fonts that iOS has or the app registered (`UIAppFonts`), for native code that asks a root for a font.
@MainActor
enum BakeInstalledFonts {
  @MainActor
  private struct Traits {
    let weight: Int
    let italic: Bool
    let width: Double

    init(_ descriptor: CTFontDescriptor) {
      let traits = CTFontDescriptorCopyAttribute(descriptor, kCTFontTraitsAttribute) as? NSDictionary
      func number(_ key: CFString) -> NSNumber? { traits?[key as String] as? NSNumber }
      weight = BakeBundleFontFiles.cssWeight(trait: number(kCTFontWeightTrait)?.doubleValue ?? 0)
      italic = CTFontSymbolicTraits(rawValue: number(kCTFontSymbolicTrait)?.uint32Value ?? 0).contains(.traitItalic)
      width = number(kCTFontWidthTrait)?.doubleValue ?? 0
    }
  }

  /// By family, PostScript or full name. Without a `weight`, a PostScript or full name keeps its own.
  static func font(named name: String, size: CGFloat, weight: Int?, italic: Bool) -> UIFont? {
    let size = max(1, size)
    if let font = face(family: name, size: size, weight: weight ?? 400, italic: italic) { return font }
    guard let named = UIFont(name: name, size: size) else { return nil }
    guard weight != nil || italic else { return named }
    let own = Traits(named.fontDescriptor as CTFontDescriptor)
    return face(family: named.familyName, size: size, weight: weight ?? own.weight, italic: italic || own.italic) ?? named
  }

  /// The face CSS picks from the family. UIKit's own weight match can answer with a condensed face.
  private static func face(family: String, size: CGFloat, weight: Int, italic: Bool) -> UIFont? {
    let query = CTFontDescriptorCreateWithAttributes([kCTFontFamilyNameAttribute: family] as CFDictionary)
    let mandatory = Set([kCTFontFamilyNameAttribute as String]) as CFSet
    guard let all = CTFontDescriptorCreateMatchingFontDescriptors(query, mandatory) as? [CTFontDescriptor] else { return nil }
    let traits = all.map { Traits($0) }
    guard let width = traits.map({ abs($0.width) }).min() else { return nil }
    let rules = traits.enumerated().filter { abs($0.element.width) == width }.map { index, face in
      let range = BakeBundleFontFiles.weightRange(CTFontCreateWithFontDescriptor(all[index], size, nil))
      return BakeFontFaceRule(
        family: family, familyLower: family.lowercased(),
        weightMin: range?.lowerBound ?? face.weight, weightMax: range?.upperBound ?? face.weight,
        italic: face.italic, unicodeRanges: [], fileURL: nil, isVariable: range != nil,
        order: -index // The first of equal faces.
      )
    }
    guard let rule = matchCssFontFaces(candidates: rules, targetWeight: weight, italic: italic).first else { return nil }
    var descriptor = all[-rule.order]
    if rule.isVariable {
      let variation = BakeBundleFontFiles.variation(weight: max(rule.weightMin, min(rule.weightMax, weight)))
      descriptor = CTFontDescriptorCreateCopyWithAttributes(
        descriptor, [kCTFontVariationAttribute: variation] as CFDictionary
      )
    }
    guard italic, !rule.italic else { return CTFontCreateWithFontDescriptor(descriptor, size, nil) as UIFont }
    var oblique = BakeBundleFonts.oblique
    return CTFontCreateWithFontDescriptor(descriptor, size, &oblique) as UIFont
  }
}
#endif
