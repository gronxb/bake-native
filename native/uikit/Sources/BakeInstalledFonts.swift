#if canImport(UIKit)
import CoreText
import UIKit

/// The fonts of the system, and those the app registered itself, that a `font-family` names.
@MainActor
struct BakeInstalledFonts {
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

  static var shared = BakeInstalledFonts()

  /// Only families that are installed: another one can still be registered.
  private var families: [String: BakeDefaultFontFaces] = [:]

  /// The names that were asked and had no font.
  private var missing: Set<String> = []

  /// The names that were asked with `isOfTheApp`, also those of no font.
  private var ofTheApp: [String: Bool] = [:]
  private static let mostNames = 64

  /// The system's font in each style that was asked beside a default font of the app.
  private var system: [UInt64: CTFont] = [:]

  /// How many names that were asked with `isOfTheApp` are kept.
  var knownNames: Int { ofTheApp.count }

  /// How often the core was asked.
  var questions: Int { families.values.reduce(0) { $0 + $1.questions } }

  mutating func has(_ family: String) -> Bool { faces(family) != nil }

  /// How many names `haveChanged` looks up.
  var askedNames: Int { families.count + missing.count }

  /// Whether a family that was asked has other fonts than it had then. iOS also tells of a change when it opens its own
  /// fonts, which changes nothing for a page.
  func haveChanged() -> Bool {
    var now = BakeInstalledFonts()
    return families.contains { now.faces($0.key)?.names != $0.value.names } || missing.contains { now.has($0) }
  }

  /// True for a font that the app registered: its file is not one of the system's. The answer stays until the app
  /// sets its default font, so a list that ends in names of other platforms costs nothing.
  mutating func isOfTheApp(_ family: String) -> Bool {
    if let known = ofTheApp[family] { return known }
    var own = false
    if has(family), let font = self.font(family, size: 12, weight: 400, italic: false) {
      let file = CTFontCopyAttribute(font, kCTFontURLAttribute) as? URL
      own = file?.path.contains("/System/Library/") != true
    }
    // An app can make names as it runs.
    if ofTheApp.count >= Self.mostNames { ofTheApp.removeAll(keepingCapacity: true) }
    ofTheApp[family] = own
    return own
  }

  /// The system's font, also when the app has a default font. Without one it is the default font.
  mutating func systemFont(size: CGFloat, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8) -> CTFont {
    let key = bakeFontCacheKey(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
    if let known = system[key] { return known }
    let font = bakeMakeSystemFont(
      size: CGFloat(bakeFontSize(size)), weight: weight, italic: italic,
      numericBits: fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    ) as CTFont
    if system.count >= 512 { system.removeAll(keepingCapacity: true) }
    system[key] = font
    return font
  }

  /// The font of `family` that CSS picks for the style, or nil when the family is not installed.
  mutating func font(_ family: String, size: CGFloat, weight: UInt16, italic: Bool) -> CTFont? {
    // A second time when the app took the font away: then what is known of the family is old.
    for _ in 0..<2 {
      guard var known = faces(family) else { return nil }
      let name = known.name(weight: weight, italic: italic)
      families[family] = known
      if let name {
        let font = CTFontCreateWithName(name as CFString, max(1, size), nil)
        // CoreText gives another font for a name it does not know.
        if CTFontCopyPostScriptName(font) as String == name { return font }
      }
      families[family] = nil
    }
    return nil
  }

  private mutating func faces(_ family: String) -> BakeDefaultFontFaces? {
    if let known = families[family] { return known }
    let asked = CTFontDescriptorCreateWithAttributes([kCTFontFamilyNameAttribute: family] as CFDictionary)
    guard let match = CTFontDescriptorCreateMatchingFontDescriptor(asked, nil) else {
      if missing.count < Self.mostNames { missing.insert(family) }
      return nil
    }
    // `Times` is another name of `Times New Roman`.
    var names = (CTFontDescriptorCopyAttribute(match, kCTFontFamilyNameAttribute) as? String)
      .map { UIFont.fontNames(forFamilyName: $0) } ?? []
    if names.isEmpty, let only = CTFontDescriptorCopyAttribute(match, kCTFontNameAttribute) as? String { names = [only] }
    if names.isEmpty { return nil }
    let faces = BakeDefaultFontFaces(names: names)
    families[family] = faces
    return faces
  }
}
#else
import CoreText

/// macOS builds this package only for its unit tests. There a family has the font that CoreText gives for its name.
@MainActor
struct BakeInstalledFonts {
  static let shared = BakeInstalledFonts()

  func has(_ family: String) -> Bool { match(family) != nil }

  func isOfTheApp(_ family: String) -> Bool { false }

  func font(_ family: String, size: CGFloat, weight: UInt16, italic: Bool) -> CTFont? {
    match(family).map { CTFontCreateWithFontDescriptor($0, max(1, size), nil) }
  }

  private func match(_ family: String) -> CTFontDescriptor? {
    let asked = CTFontDescriptorCreateWithAttributes([kCTFontFamilyNameAttribute: family] as CFDictionary)
    return CTFontDescriptorCreateMatchingFontDescriptor(asked, nil)
  }
}
#endif
