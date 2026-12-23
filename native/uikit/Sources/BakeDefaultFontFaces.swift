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
        return BakeNativeFontFace(weight_min: 400, weight_max: 400, italic: 0, width_class: 0)
      }
      let os2 = Self.os2(of: font as CTFont)
      let weight = Self.weight(of: font as CTFont, os2: os2)
      let italic = font.fontDescriptor.symbolicTraits.contains(.traitItalic)
      return BakeNativeFontFace(
        weight_min: weight, weight_max: weight, italic: italic ? 1 : 0, width_class: UInt8(clamping: os2?.width ?? 0)
      )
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
  private static func weight(of font: CTFont, os2: (weight: UInt16, width: UInt16)?) -> UInt16 {
    let wght = 0x7767_6874
    if let axes = CTFontCopyVariation(font) as? [Int: Double], let value = axes[wght] {
      return UInt16(max(1, min(1000, value.rounded())))
    }
    guard let os2 else { return font.symbolicTraits.contains(.traitBold) ? 700 : 400 }
    return max(1, min(1000, os2.weight))
  }

  /// `usWeightClass` and `usWidthClass`.
  private static func os2(of font: CTFont) -> (weight: UInt16, width: UInt16)? {
    guard let table = CTFontCopyTable(font, CTFontTableTag(kCTFontTableOS2), []) as Data?, table.count >= 8 else {
      return nil
    }
    let bytes = [UInt8](table.prefix(8))
    return (UInt16(bytes[4]) << 8 | UInt16(bytes[5]), UInt16(bytes[6]) << 8 | UInt16(bytes[7]))
  }
}

private extension CTFont {
  var symbolicTraits: CTFontSymbolicTraits { CTFontGetSymbolicTraits(self) }
}
#endif
