#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// The faces of an installed family (also the app's default font), and the one that draws each style.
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
      guard let font = UIFont(name: name, size: 16).map({ $0 as CTFont }) else {
        return BakeNativeFontFace(weight_min: 400, weight_max: 400, slant: 0, width_class: 0, width_percent: 0)
      }
      return Self.face(axes: Self.axes(of: font), os2: Self.os2(of: font), traits: CTFontGetSymbolicTraits(font))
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

  /// The named instances of a variable font share one OS/2 table, so an axis goes before the table and the traits.
  static func face(
    axes: [Int: Double], os2: (weight: UInt16, width: UInt16)?, traits: CTFontSymbolicTraits
  ) -> BakeNativeFontFace {
    let wght = axes[0x7767_6874].map { UInt16(max(1, min(1000, $0.rounded()))) }
    let weight = wght ?? os2.map { max(1, min(1000, $0.weight)) } ?? (traits.contains(.traitBold) ? 700 : 400)
    return BakeNativeFontFace(
      weight_min: weight, weight_max: weight, slant: slant(axes: axes, traits: traits),
      width_class: UInt8(clamping: os2?.width ?? 0), width_percent: Float(axes[0x7764_7468] ?? 0)
    )
  }

  /// 0 upright, 1 italic, 2 oblique. `ital` 0 is roman (OpenType). `slnt` is only an angle: 0 leaves the file's own style.
  private static func slant(axes: [Int: Double], traits: CTFontSymbolicTraits) -> UInt8 {
    let italic = axes[0x6974_616C].map { $0 > 0 } ?? traits.contains(.traitItalic)
    if italic { return 1 }
    return (axes[0x736C_6E74] ?? 0) != 0 ? 2 : 0
  }

  /// The value of every variation axis. CoreText may name only the axes that are not at their default.
  static func axes(of font: CTFont) -> [Int: Double] {
    var values: [Int: Double] = [:]
    for axis in CTFontCopyVariationAxes(font) as? [[String: Any]] ?? [] {
      guard let tag = axis[kCTFontVariationAxisIdentifierKey as String] as? Int else { continue }
      values[tag] = axis[kCTFontVariationAxisDefaultValueKey as String] as? Double
    }
    return values.merging(CTFontCopyVariation(font) as? [Int: Double] ?? [:]) { _, value in value }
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
#endif
