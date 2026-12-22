import CoreGraphics
import CoreText
import Foundation

/// The font files of one bundle and what CoreText made of them. No file is registered with CoreText, so the
/// name of a bundle's font means nothing outside its own root: not in another root, and not in the host app.
@MainActor
final class BakeBundleFontFiles {
  /// A file of the bundle's `fonts/` folder, with what an `@font-face` rule would say about it.
  struct Face {
    let rule: BakeFontFaceRule
    /// The family, full and PostScript name in lower case. CoreText does not look at the case either.
    let names: Set<String>
  }

  private let urls: [URL]
  private var descriptors: [String: CTFontDescriptor] = [:]
  private var unusable: Set<String> = []
  /// A file was there when the bundle was opened, but reading it failed.
  private(set) var hasUnreadFile = false
  /// Read when a text first asks for a font by the name inside a file. Most bundles name all fonts in CSS.
  private lazy var faces = urls.enumerated().compactMap { self.readFace($0.element, order: $0.offset) }
  private lazy var rules = Dictionary(grouping: faces.map(\.rule), by: \.familyLower)
  /// The file for each family's regular text, in the order of the files.
  private(set) lazy var families: [Face] = {
    var seen: Set<String> = []
    return faces.filter { seen.insert($0.rule.familyLower).inserted }.compactMap { face(family: $0.rule.family) }
  }()

  init(_ urls: [URL] = []) {
    self.urls = urls
  }

  /// The `.ttf` and `.otf` files in a bundle's `fonts/` folder, sorted by name.
  static func list(in directory: URL) -> [URL] {
    let folder = directory.appendingPathComponent("fonts", isDirectory: true)
    let entries = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]
    )
    return (entries ?? [])
      .filter { ["ttf", "otf"].contains($0.pathExtension.lowercased()) }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  /// The files of a family as `@font-face` rules, or nil when the bundle has none.
  func rules(family lower: String) -> [BakeFontFaceRule]? {
    faces.isEmpty ? nil : rules[lower]
  }

  /// The face CSS picks from the files of `family`.
  func face(family: String, weight: Int = 400, italic: Bool = false) -> Face? {
    let rule = matchCssFontFaces(
      candidates: rules(family: family.lowercased()) ?? [], targetWeight: weight, italic: italic
    ).first
    return rule.flatMap { rule in faces.first { $0.rule.order == rule.order } }
  }

  /// The face with this PostScript, full or family name.
  func face(named name: String, weight: Int? = nil, italic: Bool = false) -> Face? {
    if let match = face(family: name, weight: weight ?? 400, italic: italic) { return match }
    let lower = name.lowercased()
    guard let named = faces.first(where: { $0.names.contains(lower) }) else { return nil }
    guard weight != nil || (italic && !named.rule.italic) else { return named }
    return face(family: named.rule.family, weight: weight ?? named.rule.weightMin, italic: italic || named.rule.italic)
  }

  /// The regular descriptor of a face. A variable file does not have to start at the regular weight.
  func descriptor(for face: Face) -> CTFontDescriptor? {
    guard let base = face.rule.fileURL.flatMap({ descriptor(for: $0) }) else { return nil }
    guard face.rule.isVariable else { return base }
    let weight = max(face.rule.weightMin, min(face.rule.weightMax, 400))
    return CTFontDescriptorCreateCopyWithAttributes(
      base, [kCTFontVariationAttribute: Self.variation(weight: weight)] as CFDictionary
    )
  }

  /// The OpenType `wght` axis at a CSS weight.
  static func variation(weight: Int) -> [NSNumber: NSNumber] {
    [NSNumber(value: weightAxis): NSNumber(value: Double(weight))]
  }

  private static let weightAxis: UInt32 = 0x7767_6874

  /// The CSS weight of a value of `kCTFontWeightTrait`, which is also the scale of `UIFont.Weight`.
  static func cssWeight(trait: Double) -> Int {
    let scale: [(Double, Int)] = [
      (-0.8, 100), (-0.6, 200), (-0.4, 300), (0, 400), (0.23, 500), (0.3, 600), (0.4, 700), (0.56, 800), (0.62, 900),
    ]
    return scale.min { abs($0.0 - trait) < abs($1.0 - trait) }?.1 ?? 400
  }

  /// The descriptor of a font file (`.ttf`/`.otf`/`.woff`/`.woff2`), made from its contents.
  func descriptor(for url: URL) -> CTFontDescriptor? {
    let key = url.standardizedFileURL.path
    if let cached = descriptors[key] { return cached }
    if unusable.contains(key) { return nil }
    let contents = try? Data(contentsOf: url)
    if contents == nil { hasUnreadFile = true }
    guard let contents,
          let all = CTFontManagerCreateFontDescriptorsFromData(contents as CFData) as? [CTFontDescriptor],
          let first = all.first
    else {
      unusable.insert(key)
      return nil
    }
    descriptors[key] = first
    return first
  }

  /// Reads the names through the file, so a font that no text uses is not held in memory.
  private func readFace(_ url: URL, order: Int) -> Face? {
    guard let all = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor],
          let first = all.first
    else {
      if access(url.path, R_OK) != 0 { hasUnreadFile = true }
      return nil
    }
    let font = CTFontCreateWithFontDescriptor(first, 12, nil)
    let family = CTFontCopyFamilyName(font) as String
    guard !family.isEmpty else { return nil }
    let trait = (CTFontCopyTraits(font) as NSDictionary)[kCTFontWeightTrait as String] as? NSNumber
    let weight = Self.cssWeight(trait: trait?.doubleValue ?? 0)
    let range = Self.weightRange(font) ?? weight...weight
    return Face(
      rule: BakeFontFaceRule(
        family: family,
        familyLower: family.lowercased(),
        weightMin: range.lowerBound,
        weightMax: range.upperBound,
        italic: CTFontGetSymbolicTraits(font).contains(.traitItalic),
        unicodeRanges: [],
        fileURL: url,
        isVariable: range.count > 1,
        order: order
      ),
      names: Set([family, CTFontCopyFullName(font) as String, CTFontCopyPostScriptName(font) as String].map { $0.lowercased() })
    )
  }

  /// What the `wght` axis of a variable font covers.
  private static func weightRange(_ font: CTFont) -> ClosedRange<Int>? {
    for axis in CTFontCopyVariationAxes(font) as? [NSDictionary] ?? [] {
      guard (axis[kCTFontVariationAxisIdentifierKey as String] as? NSNumber)?.uint32Value == weightAxis,
            let low = (axis[kCTFontVariationAxisMinimumValueKey as String] as? NSNumber)?.intValue,
            let high = (axis[kCTFontVariationAxisMaximumValueKey as String] as? NSNumber)?.intValue,
            low <= high
      else { continue }
      return low...high
    }
    return nil
  }
}
