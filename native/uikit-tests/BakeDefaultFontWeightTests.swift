#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// The app's default font draws every weight with the file that Chromium draws it with.
@MainActor
final class BakeDefaultFontWeightTests: XCTestCase {
  private struct Record: Decodable {
    struct Family: Decodable {
      let faces: [Int]
      let drawn: [Int]
    }
    let asked: [UInt16]
    let families: [Family]
  }

  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let family = "Bake Parity Sans"
  private static let styles = [400: "Regular", 500: "Medium", 700: "Bold"]

  private var registered: [CGFont] = []

  override func tearDown() async throws {
    for font in registered { CTFontManagerUnregisterGraphicsFont(font, nil) }
    registered = []
    BakeFontRegistry.setDefaultFamily(nil)
  }

  private func register(_ weights: [Int]) throws {
    for font in registered { CTFontManagerUnregisterGraphicsFont(font, nil) }
    registered = try weights.map { weight in
      let file = "tests/e2e/parity5/fonts/BakeParitySans-\(Self.styles[weight]!).ttf"
      let provider = try XCTUnwrap(CGDataProvider(url: Self.repository.appendingPathComponent(file) as CFURL))
      let font = try XCTUnwrap(CGFont(provider))
      CTFontManagerRegisterGraphicsFont(font, nil)
      return font
    }
    BakeFontRegistry.setDefaultFamily(Self.family)
    let names = Set(weights.map { "BakeParitySans-\(Self.styles[$0]!)" })
    XCTAssertEqual(Set(UIFont.fontNames(forFamilyName: Self.family)), names, "SETUP: only these files")
  }

  private func record() throws -> Record {
    let file = Self.repository.appendingPathComponent("native/rust/crates/bake-text/corpus/font-weights.json")
    return try JSONDecoder().decode(Record.self, from: Data(contentsOf: file))
  }

  func testDefaultFamilyTakesTheFaceTheCSSRulePicks() throws {
    let record = try record()
    for family in record.families {
      try register(family.faces)
      let drawn = record.asked.map { BakeRootFonts.unopened.font(size: 16, weight: $0).fontName }
      XCTAssertEqual(drawn, family.drawn.map { "BakeParitySans-\(Self.styles[$0]!)" }, "\(family.faces)")
    }
  }

  /// An app that animates the weight, with and without a default family.
  func testEveryWeightDoesNotGrowTheCachesWithoutLimit() throws {
    for faces in [[], [400, 700]] {
      if faces.isEmpty { BakeFontRegistry.setDefaultFamily(nil) } else { try register(faces) }
      var most = 0
      for weight in 1...1000 {
        _ = BakeRootFonts.unopened.ctAttributes(size: 16, weight: UInt16(weight))
        most = max(most, BakeFontRegistry.cachedFonts)
      }
      XCTAssertEqual(most, 512, "\(faces)")
    }
  }

  func testTheCoreIsAskedOncePerWeightAndNeverWhileDrawingMoreText() throws {
    let record = try record()
    try register([400, 700])
    for size in [16, 16, 24] as [CGFloat] {
      for weight in record.asked { _ = BakeRootFonts.unopened.font(size: size, weight: weight) }
      XCTAssertEqual(BakeFontRegistry.defaultFaces?.questions, record.asked.count, "size \(size)")
    }
  }

  /// Two installed files have weight 700, and iOS names the files of a family in an order of its own.
  func testACondensedFileNeverReplacesTheNormalOne() throws {
    let files = ["HelveticaNeue", "HelveticaNeue-Bold", "HelveticaNeue-CondensedBold"]
    for name in files { _ = try XCTUnwrap(UIFont(name: name, size: 16), "SETUP: \(name) is installed") }
    for names in [files, files.reversed()] {
      var faces = BakeDefaultFontFaces(names: names)
      XCTAssertEqual(faces.name(weight: 700, italic: false), "HelveticaNeue-Bold", "\(names)")
      XCTAssertEqual(faces.name(weight: 400, italic: false), "HelveticaNeue", "\(names)")
    }
  }

  /// "Bold" and "Condensed Bold" of one variable file differ on the `wdth` axis only.
  func testACondensedInstanceNeverReplacesTheNormalOne() {
    let bold = [100.0, 75.0].map { width in
      BakeDefaultFontFaces.face(
        axes: [0x7767_6874: 700, 0x7764_7468: width], os2: (weight: 400, width: 5), traits: .traitBold
      )
    }
    XCTAssertEqual(bold.map(\.weight_min), [700, 700])
    XCTAssertEqual(bakeMatchFontFaces(bold, weight: 700, italic: false).first, 0, "the normal one is first")
    XCTAssertEqual(bakeMatchFontFaces(bold.reversed(), weight: 700, italic: false).first, 1, "the normal one is last")
  }

  /// The upright and the slanted instance of one variable file differ on `slnt` or `ital` only.
  func testASlantedInstanceDrawsItalicTextOnly() {
    for (axis, slanted) in [(0x736C_6E74, -10.0), (0x6974_616C, 1.0)] {
      let faces = [0, slanted].map { value in
        BakeDefaultFontFaces.face(axes: [0x7767_6874: 400, axis: value], os2: (weight: 400, width: 5), traits: [])
      }
      for (italic, wanted) in [(false, 0), (true, 1)] {
        let first = bakeMatchFontFaces(faces, weight: 400, italic: italic).first
        let reversed = bakeMatchFontFaces(faces.reversed(), weight: 400, italic: italic).first
        XCTAssertEqual(first, wanted, "axis \(String(axis, radix: 16)), italic \(italic)")
        XCTAssertEqual(reversed, 1 - wanted, "axis \(String(axis, radix: 16)), italic \(italic), reversed")
      }
    }
  }

  func testABoldInstanceIsToldByItsAxis() {
    let faces = [400.0, 700.0].map { weight in
      BakeDefaultFontFaces.face(axes: [0x7767_6874: weight], os2: (weight: 400, width: 5), traits: [])
    }
    for (weight, wanted) in [(400, 0), (700, 1)] {
      XCTAssertEqual(bakeMatchFontFaces(faces, weight: weight, italic: false).first, wanted, "\(weight)")
      XCTAssertEqual(bakeMatchFontFaces(faces.reversed(), weight: weight, italic: false).first, 1 - wanted, "\(weight)")
    }
  }

  /// `ital` decides alone. `slnt` is only an angle, so 0 leaves the file's own style.
  func testTheItalicTraitCountsUnlessTheItalAxisSaysRoman() {
    let slnt = 0x736C_6E74
    let ital = 0x6974_616C
    let cases: [(axes: [Int: Double], traits: CTFontSymbolicTraits, slant: UInt8)] = [
      ([slnt: 0], .traitItalic, 1), ([slnt: -10], .traitItalic, 1), ([ital: 0], .traitItalic, 0),
      ([ital: 0, slnt: -10], [], 2), ([ital: 0, slnt: -10], .traitItalic, 2), ([ital: 1, slnt: -10], [], 1)
    ]
    for (axes, traits, slant) in cases {
      let face = BakeDefaultFontFaces.face(axes: axes, os2: nil, traits: traits)
      XCTAssertEqual(face.slant, slant, "\(axes), italic trait \(traits.contains(.traitItalic))")
    }
  }

  func testWithoutAxesTheTableAndTheTraitsDescribeTheFace() {
    let file = BakeDefaultFontFaces.face(axes: [:], os2: (weight: 600, width: 3), traits: .traitItalic)
    XCTAssertEqual([file.weight_min, file.weight_max], [600, 600])
    XCTAssertEqual([file.slant, file.width_class], [1, 3])
    XCTAssertEqual(file.width_percent, 0)
    XCTAssertEqual(BakeDefaultFontFaces.face(axes: [:], os2: nil, traits: .traitBold).weight_min, 700)
  }

  func testAnAxisAtItsDefaultValueIsRead() throws {
    let file = Self.repository.appendingPathComponent("native/rust/crates/bake-text/corpus/fonts/face/BakeFaceVar.ttf")
    let descriptors = try XCTUnwrap(CTFontManagerCreateFontDescriptorsFromURL(file as CFURL) as? [CTFontDescriptor])
    let font = CTFontCreateWithFontDescriptor(try XCTUnwrap(descriptors.first), 16, nil)
    XCTAssertEqual(BakeDefaultFontFaces.axes(of: font), [0x7767_6874: 400])
  }

  func testAnAppFontAsksTheCoreOncePerWeight() throws {
    let record = try record()
    let fonts = BakeBundleFonts(rules: [400, 700].enumerated().map { order, weight in
      let file = "tests/e2e/parity5/fonts/BakeParitySans-\(Self.styles[weight]!).ttf"
      return BakeFontFaceRule(
        family: "Asked Once", familyLower: "asked once",
        weightMin: weight, weightMax: weight, italic: false,
        unicodeRanges: [], fileURL: Self.repository.appendingPathComponent(file), isVariable: false, order: order
      )
    })
    let system = UIFont.systemFont(ofSize: 16) as CTFont
    for size in [16, 16, 24] as [CGFloat] {
      let drawn = record.asked.map { weight in
        fonts.firstAvailableFont(
          familiesCSV: "Asked Once", size: size, weight: weight, italic: false,
          synthesis: bakeFontSynthesisAll, fallbackFont: system
        ).map { CTFontCopyPostScriptName($0.font) as String }
      }
      let expected = try XCTUnwrap(record.families.first { $0.faces == [400, 700] }).drawn
      XCTAssertEqual(drawn, expected.map { "BakeParitySans-\(Self.styles[$0]!)" }, "size \(size)")
      XCTAssertEqual(fonts.questions, record.asked.count, "size \(size)")
    }
  }
}
#endif
