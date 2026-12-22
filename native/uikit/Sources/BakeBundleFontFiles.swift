import CoreGraphics
import CoreText
import Foundation

/// The font files of one bundle and what CoreText made of them. No file is registered with CoreText, so the
/// name of a bundle's font means nothing outside its own root: not in another root, and not in the host app.
@MainActor
final class BakeBundleFontFiles {
  /// A file of the bundle's `fonts/` folder with the names inside it.
  struct Face {
    let url: URL
    let family: String
    /// The family, full and PostScript name in lower case. CoreText does not look at the case either.
    let names: Set<String>
    /// The scale of `kCTFontWeightTrait` and `UIFont.Weight`: 0 is regular, 0.4 is bold.
    let weight: Double
    let italic: Bool
  }

  private let urls: [URL]
  private var descriptors: [String: CTFontDescriptor] = [:]
  private var unusable: Set<String> = []
  private var fonts: [String: CTFont] = [:]
  /// A file was there when the bundle was opened, but reading it failed.
  private(set) var hasUnreadFile = false
  /// Read when a text first asks for a font by the name inside a file. Most bundles name all fonts in CSS.
  private lazy var faces = urls.compactMap { self.readFace($0) }
  /// The file for each family's regular text, in the order of the files.
  private(set) lazy var families: [Face] = {
    var seen: Set<String> = []
    return faces.filter { seen.insert($0.family.lowercased()).inserted }.compactMap { face(family: $0.family) }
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

  /// The face of `family` that is nearest to `weight`. An upright face stands in for a missing italic one.
  func face(family: String, weight: Double = 0, italic: Bool = false) -> Face? {
    guard !faces.isEmpty else { return nil }
    let lower = family.lowercased()
    func distance(_ face: Face) -> (Int, Double) { (face.italic == italic ? 0 : 1, abs(face.weight - weight)) }
    return faces.filter { $0.family.lowercased() == lower }.min { distance($0) < distance($1) }
  }

  /// The face with this PostScript, full or family name.
  func face(named name: String, italic: Bool = false) -> Face? {
    if let regular = face(family: name, italic: italic) { return regular }
    let lower = name.lowercased()
    guard let named = faces.first(where: { $0.names.contains(lower) }) else { return nil }
    return italic && !named.italic ? face(family: named.family, weight: named.weight, italic: true) : named
  }

  func font(_ face: Face, size: CGFloat, fontVariantNumeric: UInt8 = 0) -> CTFont? {
    let safeSize = max(1, size)
    let key = "\(face.url.path)|\(safeSize.bitPattern)|\(fontVariantNumeric)"
    if let cached = fonts[key] { return cached }
    guard let base = descriptor(for: face.url) else { return nil }
    let descriptor = BakeTextTypography.applyingFontVariantNumeric(fontVariantNumeric, to: base)
    let font = CTFontCreateWithFontDescriptor(descriptor, safeSize, nil)
    if fonts.count >= 512 { fonts.removeAll(keepingCapacity: true) }
    fonts[key] = font
    return font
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
  private func readFace(_ url: URL) -> Face? {
    guard let all = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor],
          let first = all.first
    else {
      if access(url.path, R_OK) != 0 { hasUnreadFile = true }
      return nil
    }
    let font = CTFontCreateWithFontDescriptor(first, 12, nil)
    let family = CTFontCopyFamilyName(font) as String
    guard !family.isEmpty else { return nil }
    let traits = CTFontCopyTraits(font) as NSDictionary
    return Face(
      url: url,
      family: family,
      names: Set([family, CTFontCopyFullName(font) as String, CTFontCopyPostScriptName(font) as String].map { $0.lowercased() }),
      weight: (traits[kCTFontWeightTrait as String] as? NSNumber)?.doubleValue ?? 0,
      italic: CTFontGetSymbolicTraits(font).contains(.traitItalic)
    )
  }
}
