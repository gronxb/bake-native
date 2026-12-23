#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// The faces of the app's default font, and the one that draws each style.
@MainActor
struct BakeDefaultFontFaces {
  private let names: [String]
  private let faces: [BakeNativeFontFace]
  private var chosen: [Int: String] = [:]
  /// How often the core was asked.
  private(set) var questions = 0

  /// Every font of `family` that is installed or registered. Empty when `family` names a single font.
  init(family: String) {
    self.init(names: UIFont.fontNames(forFamilyName: family))
  }

  init(names: [String]) {
    self.names = names
    faces = names.map { name in
      guard let font = UIFont(name: name, size: 16) else {
        return BakeNativeFontFace(weight_min: 400, weight_max: 400, italic: 0)
      }
      let weight = Self.weight(of: font as CTFont)
      let italic = font.fontDescriptor.symbolicTraits.contains(.traitItalic)
      return BakeNativeFontFace(weight_min: weight, weight_max: weight, italic: italic ? 1 : 0)
    }
  }

  /// The name of the font for a style, or nil without faces.
  mutating func name(weight: UInt16, italic: Bool) -> String? {
    if names.count < 2 { return names.first }
    let key = Int(weight) * 2 + (italic ? 1 : 0)
    if let name = chosen[key] { return name }
    questions += 1
    guard let index = bakeMatchFontFaces(faces, weight: Int(weight), italic: italic).first else { return nil }
    chosen[key] = names[index]
    return names[index]
  }

  /// A named instance of a variable font has its weight on the `wght` axis, any other font in its OS/2 table.
  private static func weight(of font: CTFont) -> UInt16 {
    let wght = 0x7767_6874
    if let axes = CTFontCopyVariation(font) as? [Int: Double], let value = axes[wght] {
      return UInt16(max(1, min(1000, value.rounded())))
    }
    guard let table = CTFontCopyTable(font, CTFontTableTag(kCTFontTableOS2), []) as Data?, table.count >= 6 else {
      return font.symbolicTraits.contains(.traitBold) ? 700 : 400
    }
    let value = UInt16(table[table.startIndex + 4]) << 8 | UInt16(table[table.startIndex + 5])
    return max(1, min(1000, value))
  }
}

private extension CTFont {
  var symbolicTraits: CTFontSymbolicTraits { CTFontGetSymbolicTraits(self) }
}
#endif
