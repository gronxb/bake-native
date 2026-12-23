#if canImport(UIKit)
import CoreText
import UIKit

/// The app's default font family. It is one name for all roots; each root looks it up in its own bundle first.
@MainActor
enum BakeFontRegistry {
  private(set) static var defaultFamily: String?
  /// Fonts made for an earlier default family are not used again.
  private(set) static var generation: UInt64 = 0

  static func setDefaultFamily(_ family: String?) {
    defaultFamily = family
    generation &+= 1
  }
}

/// What `system-ui` and `sans-serif` mean, and what text gets when none of its families is found: the default
/// family, or the system's font. The other families of the bundle draw the characters that the default family does not have.
@MainActor
final class BakeDefaultFonts {
  private let files: BakeBundleFontFiles
  private var fonts: [UInt64: UIFont] = [:]
  private var attributes: [UInt64: CFDictionary] = [:]
  private var generation = BakeFontRegistry.generation

  init(files: BakeBundleFontFiles) {
    self.files = files
  }

  func font(size: CGFloat, weight: UInt16, italic: Bool = false, fontVariantNumeric: UInt8 = 0) -> UIFont {
    font(bakeFontCacheKey(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric),
         size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
  }

  func ctAttributes(
    size: CGFloat, weight: UInt16, italic: Bool = false, fontVariantNumeric: UInt8 = 0
  ) -> (UIFont, CFDictionary) {
    let key = bakeFontCacheKey(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
    let font = font(key, size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
    if let cached = attributes[key] { return (font, cached) }
    let made = [kCTFontAttributeName: font as CTFont] as CFDictionary
    if attributes.count >= 512 { attributes.removeAll(keepingCapacity: true) }
    attributes[key] = made
    return (font, made)
  }

  private func font(_ key: UInt64, size: CGFloat, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8) -> UIFont {
    if generation != BakeFontRegistry.generation {
      generation = BakeFontRegistry.generation
      fonts.removeAll(keepingCapacity: true)
      attributes.removeAll(keepingCapacity: true)
    }
    if let cached = fonts[key] { return cached }
    let numericBits = fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    let made = if let family = BakeFontRegistry.defaultFamily, !family.isEmpty {
      familyFont(family, size: max(1, size), weight: weight, italic: italic, numericBits: numericBits)
    } else {
      systemFont(size: max(1, size), weight: weight, italic: italic, numericBits: numericBits)
    }
    if fonts.count >= 512 { fonts.removeAll(keepingCapacity: true) }
    fonts[key] = made
    return made
  }

  private func familyFont(_ name: String, size: CGFloat, weight: UInt16, italic: Bool, numericBits: UInt8) -> UIFont {
    var descriptor: CTFontDescriptor
    var family = name
    if let face = files.face(named: name, italic: italic), let own = files.descriptor(for: face) {
      // No symbolic traits here: CoreText would look for the slanted face by name among the installed fonts.
      descriptor = own
      family = face.rule.family
    } else {
      let family = UIFontDescriptor(fontAttributes: [.family: name])
      // Another root can have the family. This one gets the system's font, and never one that UIKit guesses.
      var installed = UIFont(name: name, size: size)?.fontDescriptor
        ?? family.matchingFontDescriptors(withMandatoryKeys: [.family]).first
        ?? UIFont.systemFont(ofSize: size, weight: BakeViewFontWeightBucket(weight: weight).uiFontWeight).fontDescriptor
      if italic, let slanted = installed.withSymbolicTraits(.traitItalic) { installed = slanted }
      descriptor = installed as CTFontDescriptor
    }
    let others = files.families
      .filter { $0.rule.family.caseInsensitiveCompare(family) != .orderedSame }
      .compactMap { files.descriptor(for: $0) }
    if !others.isEmpty {
      let list = [kCTFontCascadeListAttribute: others] as CFDictionary
      descriptor = CTFontDescriptorCreateCopyWithAttributes(descriptor, list)
    }
    descriptor = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: descriptor)
    return CTFontCreateWithFontDescriptor(descriptor, size, nil) as UIFont
  }

  private func systemFont(size: CGFloat, weight: UInt16, italic: Bool, numericBits: UInt8) -> UIFont {
    let upright = UIFont.systemFont(ofSize: size, weight: BakeViewFontWeightBucket(weight: weight).uiFontWeight)
    guard italic else {
      return numericBits == 0 ? upright : UIFont(descriptor: numeric(numericBits, upright.fontDescriptor), size: size)
    }
    if let slanted = upright.fontDescriptor.withSymbolicTraits(.traitItalic) {
      return UIFont(descriptor: numeric(numericBits, slanted), size: size)
    }
    let plain = UIFont.italicSystemFont(ofSize: size)
    return numericBits == 0 ? plain : UIFont(descriptor: numeric(numericBits, plain.fontDescriptor), size: size)
  }

  private func numeric(_ bits: UInt8, _ descriptor: UIFontDescriptor) -> UIFontDescriptor {
    guard bits != 0 else { return descriptor }
    return BakeTextTypography.applyingFontVariantNumeric(bits, to: descriptor as CTFontDescriptor) as UIFontDescriptor
  }
}
#endif
