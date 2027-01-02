#if canImport(UIKit)
import CoreText
import UIKit

/// A font and its CoreText attributes. Layout and drawing take both from the one entry, so they agree on the size.
private struct BakeCachedFont {
  let font: UIFont
  let attributes: CFDictionary
}

@MainActor
enum BakeFontRegistry {
  static var defaultFamily: String?
  static var defaultFaces: BakeDefaultFontFaces?
  /// Counts the changes of the default font and of the fonts that pages asked for. A text that is on screen takes its font again when this is another number.
  private(set) static var generation = 0
  private static var defaultNames: [String] = []
  /// The cache empties itself at 512 entries.
  static var cachedFonts: Int { BakeBundleFonts.withoutBundle.defaults.cachedFonts }

  /// Returns whether the default font is another one now: another family, or other installed files of the same one.
  @discardableResult
  static func setDefaultFamily(_ family: String?) -> Bool {
    let names = family.map { UIFont.fontNames(forFamilyName: $0) } ?? []
    let changed = family != defaultFamily || names != defaultNames
    if changed { generation += 1 }
    defaultFamily = family
    defaultNames = names
    invalidateCaches()
    return changed
  }

  private static var observer: (any NSObjectProtocol)?
  private static var willLook = false
  /// How often a notice of CoreText was followed by a look at the fonts that pages asked for.
  private(set) static var looks = 0

  /// Calls `changed` after the app registered or took away a font that a page asked for, or one of the default family.
  /// CoreText tells of each font, and of dozens when iOS opens its own: all that came together are one look.
  static func followRegisteredFonts(_ changed: @escaping @MainActor () -> Void) {
    guard observer == nil else { return }
    let name = Notification.Name(kCTFontManagerRegisteredFontsChangedNotification as String)
    observer = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated {
        guard !willLook else { return }
        willLook = true
        DispatchQueue.main.async {
          willLook = false
          looks += 1
          if takeRegisteredFonts() { changed() }
        }
      }
    }
  }

  private static func takeRegisteredFonts() -> Bool {
    let names = defaultFamily.map { UIFont.fontNames(forFamilyName: $0) } ?? []
    guard names != defaultNames || BakeInstalledFonts.shared.haveChanged() else { return false }
    defaultNames = names
    generation += 1
    invalidateCaches()
    return true
  }

  /// The font that draws a style of the default family.
  static func defaultFont(_ family: String, size: CGFloat, weight: UInt16, italic: Bool) -> UIFont {
    var faces = defaultFaces ?? BakeDefaultFontFaces(family: family)
    if let name = faces.name(weight: weight, italic: italic), let font = UIFont(name: name, size: size) {
      defaultFaces = faces
      return font
    }
    // The app may register this family before the next root opens.
    defaultFaces = nil
    return UIFont(name: family, size: size)
      ?? UIFont.systemFont(ofSize: size, weight: BakeViewFontWeightBucket(weight: weight).uiFontWeight)
  }

  private(set) static var cacheGeneration = 0
  static func invalidateCaches() {
    defaultFaces = nil
    BakeInstalledFonts.shared = BakeInstalledFonts()
    cacheGeneration &+= 1
    BakeBundleFonts.withoutBundle.lines.clear()
  }
}

/// The default font and layout attributes are cached together for each bundle.
@MainActor
final class BakeDefaultFonts {
  private let files: BakeBundleFontFiles
  private var bakeFontCache: [UInt64: BakeCachedFont] = [:]
  private var generation = BakeFontRegistry.cacheGeneration
  var cachedFonts: Int { generation == BakeFontRegistry.cacheGeneration ? bakeFontCache.count : 0 }

  init(files: BakeBundleFontFiles) {
    self.files = files
  }

  func font(
    size: CGFloat,
    weight: UInt16,
    italic: Bool = false,
    fontVariantNumeric: UInt8 = 0
  ) -> UIFont {
    bakeCachedFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric).font
  }

  func ctAttributes(
    size: CGFloat,
    weight: UInt16,
    italic: Bool = false,
    fontVariantNumeric: UInt8 = 0
  ) -> (UIFont, CFDictionary) {
    let entry = bakeCachedFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
    return (entry.font, entry.attributes)
  }

  private func bakeCachedFont(size: CGFloat, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8) -> BakeCachedFont {
    if generation != BakeFontRegistry.cacheGeneration {
      generation = BakeFontRegistry.cacheGeneration
      bakeFontCache.removeAll(keepingCapacity: true)
    }
    let key = bakeFontCacheKey(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
    if let cached = bakeFontCache[key] { return cached }
    let font = bakeMakeFont(
      size: CGFloat(bakeFontSize(size)), weight: weight, italic: italic,
      numericBits: fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    )
    let entry = BakeCachedFont(font: font, attributes: [kCTFontAttributeName: font as CTFont] as CFDictionary)
    if bakeFontCache.count >= 512 { bakeFontCache.removeAll(keepingCapacity: true) }
    bakeFontCache[key] = entry
    return entry
  }

  private func bakeMakeFont(size: CGFloat, weight: UInt16, italic: Bool, numericBits: UInt8) -> UIFont {
    if let fam = BakeFontRegistry.defaultFamily, !fam.isEmpty {
      if let face = files.face(named: fam, weight: Int(weight), italic: italic),
         let url = face.rule.fileURL, var descriptor = files.descriptor(for: url) {
        if face.rule.isVariable {
          let axis = BakeBundleFontFiles.variation(weight: max(face.rule.weightMin, min(face.rule.weightMax, Int(weight))))
          descriptor = CTFontDescriptorCreateCopyWithAttributes(descriptor, [kCTFontVariationAttribute: axis] as CFDictionary)
        }
        if numericBits != 0 {
          descriptor = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: descriptor)
        }
        if italic && !face.rule.italic {
          var transform = BakeBundleFonts.oblique
          return CTFontCreateWithFontDescriptor(descriptor, size, &transform) as UIFont
        }
        return CTFontCreateWithFontDescriptor(descriptor, size, nil) as UIFont
      }
      var desc = BakeFontRegistry.defaultFont(fam, size: size, weight: weight, italic: italic).fontDescriptor
      if italic, !desc.symbolicTraits.contains(.traitItalic), let italicDesc = desc.withSymbolicTraits(.traitItalic) {
        desc = italicDesc
      }
      if numericBits != 0 {
        desc = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: desc as CTFontDescriptor) as UIFontDescriptor
      }
      return UIFont(descriptor: desc, size: size)
    }
    return bakeMakeSystemFont(size: size, weight: weight, italic: italic, numericBits: numericBits)
  }
}
#endif
