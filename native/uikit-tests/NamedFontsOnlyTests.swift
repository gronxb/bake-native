#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// CSS Fonts 4, font matching: a character takes the first family of `font-family` that has it, then the app's default
/// font, then the system's fonts. A font of the app that the list does not name is never used, also not for an icon.
@MainActor
final class NamedFontsOnlyTests: XCTestCase {
  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let latin = repository.appendingPathComponent("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf")
  private static let hebrew = repository.appendingPathComponent("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf")
  private static let hebrewFamily = "Bake Parity Hebrew"
  private static let icon = "\u{E001}"
  private static let word = "\u{05D0}\u{05D7}\u{05D3}"
  /// A font of the system without a Hebrew letter.
  private static let systemFamily = "Menlo"

  private var bundle: URL!
  private var registered: CGFont?
  private var defaultBefore: String?

  override func setUp() async throws {
    defaultBefore = BakeFontRegistry.defaultFamily
    bundle = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    try Self.iconFont().write(to: bundle.appendingPathComponent("icons.ttf"))
    let font = try XCTUnwrap(CGDataProvider(url: Self.hebrew as CFURL).flatMap { CGFont($0) })
    XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
    registered = font
    BakeFontRegistry.invalidateCaches()
  }

  /// A copy of the Latin font whose only character is U+E001, drawn with the glyph 5 of the file.
  private static func iconFont() throws -> Data {
    var bytes = [UInt8](try Data(contentsOf: latin))
    func number(_ at: Int) -> Int { bytes[at..<(at + 4)].reduce(0) { $0 << 8 | Int($1) } }
    let tables = Int(bytes[4]) << 8 | Int(bytes[5])
    let cmap = try XCTUnwrap((0..<tables).map { 12 + 16 * $0 }.first { bytes[$0..<($0 + 4)].elementsEqual("cmap".utf8) })
    let table = number(cmap + 8)
    // One subtable of format 12 with one group.
    let short = [0, 1, 3, 10, 0, 12, 12, 0].flatMap { [UInt8($0 >> 8), UInt8($0 & 255)] }
    let long = [28, 0, 1, 0xE001, 0xE001, 5].flatMap { value in [24, 16, 8, 0].map { UInt8(value >> $0 & 255) } }
    bytes.replaceSubrange(table..<(table + 40), with: short + long)
    bytes.replaceSubrange((cmap + 12)..<(cmap + 16), with: [0, 0, 0, 40])
    return Data(bytes)
  }

  override func tearDown() async throws {
    if let registered { CTFontManagerUnregisterGraphicsFont(registered, nil) }
    BakeFontRegistry.setDefaultFamily(defaultBefore)
    try FileManager.default.removeItem(at: bundle)
  }

  private func fonts() -> BakeBundleFonts {
    BakeBundleFonts(rules: [
      BakeFontFaceRule(
        family: "Latin", familyLower: "latin", weightMin: 400, weightMax: 400, italic: false, unicodeRanges: [],
        fileURL: Self.latin, isVariable: false, order: 0
      ),
      BakeFontFaceRule(
        family: "Icons", familyLower: "icons", weightMin: 400, weightMax: 400, italic: false, unicodeRanges: [],
        fileURL: bundle.appendingPathComponent("icons.ttf"), isVariable: false, order: 1
      ),
    ])
  }

  /// The families that CoreText draws `text` with, as a text with this list and this default font has them.
  private func drawn(_ text: String, _ families: String, default defaultFamily: String?) -> [String] {
    BakeFontRegistry.setDefaultFamily(defaultFamily)
    let fonts = fonts()
    let fallback = BakeRootFonts.unopened.font(size: 16, weight: 400)
    var line = NSAttributedString(string: text, attributes: [.font: fallback])
    if fonts.hasCustomMatch(familiesCSV: families, defaultFamily: defaultFamily, text: text),
       let built = fonts.buildAttributedString(
         text: text, familiesCSV: families, size: 16, weight: 400, italic: false, synthesis: bakeFontSynthesisAll,
         fallbackFont: fallback as CTFont
       ) {
      line = built.attributed
    }
    return names(line)
  }

  private func names(_ text: NSAttributedString) -> [String] {
    let runs = CTLineGetGlyphRuns(CTLineCreateWithAttributedString(text)) as! [CTRun]
    var names: [String] = []
    for run in runs {
      let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String] as! CTFont
      let name = CTFontCopyFamilyName(font) as String
      if names.last != name { names.append(name) }
    }
    return names
  }

  func testTheControlTheFontIsUsedWhenItIsNamed() {
    XCTAssertEqual(drawn(Self.word, "Latin, \(Self.hebrewFamily)", default: nil), [Self.hebrewFamily])
  }

  func testAFontThatIsNotNamedIsNotUsedByTheDefaultFont() {
    XCTAssertFalse(drawn(Self.word, "", default: Self.systemFamily).contains(Self.hebrewFamily))
  }

  func testAFontThatIsNotNamedIsNotUsedByAnotherFont() {
    for defaultFamily in [nil, Self.systemFamily] {
      XCTAssertFalse(drawn(Self.word, "Latin", default: defaultFamily).contains(Self.hebrewFamily), "\(defaultFamily ?? "none")")
    }
  }

  func testAFontNamedAfterTheDefaultOneIsUsed() {
    let families = "\(Self.systemFamily), \(Self.hebrewFamily)"
    XCTAssertTrue(
      fonts().hasCustomMatch(familiesCSV: families, defaultFamily: Self.systemFamily, text: Self.word), "the list is asked"
    )
    XCTAssertEqual(drawn(Self.word, families, default: Self.systemFamily), [Self.hebrewFamily])
    XCTAssertEqual(drawn("AV", families, default: Self.systemFamily), [Self.systemFamily])
  }

  /// The first font is one of the system, and the second one was registered by the app.
  func testAFontNamedAfterASystemFontIsUsed() {
    for first in [Self.systemFamily, "monospace"] {
      XCTAssertEqual(drawn(Self.word, "\(first), \(Self.hebrewFamily)", default: nil), [Self.hebrewFamily], first)
    }
  }

  func testTheDefaultFontComesAfterTheNamedOnes() {
    for families in ["Latin", Self.systemFamily, "monospace"] {
      XCTAssertEqual(drawn(Self.word, families, default: Self.hebrewFamily), [Self.hebrewFamily], families)
    }
    XCTAssertFalse(drawn("AV", "Latin", default: Self.hebrewFamily).contains(Self.hebrewFamily))
  }

  /// `system-ui` is a font like the others: an app font behind it draws what it lacks. The usual lists stay as they are.
  func testAFontNamedAfterTheSystemsFontIsUsed() {
    XCTAssertNotEqual(drawn(Self.icon, "Icons", default: nil), drawn(Self.icon, "system-ui", default: nil), "SETUP: one look")
    for first in ["system-ui", "sans-serif", "-apple-system", "\(Self.systemFamily), system-ui"] {
      for defaultFamily in [nil, Self.systemFamily] {
        XCTAssertEqual(
          drawn(Self.icon, "\(first), Icons", default: defaultFamily), drawn(Self.icon, "Icons", default: nil),
          "\(first), \(defaultFamily ?? "none")"
        )
        XCTAssertEqual(drawn("AV", "\(first), Icons", default: defaultFamily), drawn("AV", first, default: defaultFamily), first)
      }
    }
    XCTAssertFalse(fonts().hasCustomMatch(familiesCSV: "system-ui, Icons", defaultFamily: nil, text: "AV"), "ASCII asks nothing")
    for list in ["-apple-system, \"Segoe UI\", \"Helvetica Neue\"", "system-ui, sans-serif", "system-ui, monospace"] {
      XCTAssertFalse(fonts().hasCustomMatch(familiesCSV: list, defaultFamily: nil, text: "\u{AD6D}"), list)
    }
  }

  /// `system-ui` names the system's font, whatever the app's default font is. On Android it does the same.
  func testTheSystemsFontIsNotTheDefaultOne() {
    let system = names(NSAttributedString(string: "AV", attributes: [.font: UIFont.systemFont(ofSize: 16)]))
    XCTAssertNotEqual(system, [Self.systemFamily], "SETUP: one look")
    for list in ["system-ui", "sans-serif", "-apple-system", "system-ui, sans-serif", "No Such Font, system-ui", "system-ui, \(Self.systemFamily)"] {
      XCTAssertEqual(drawn("AV", list, default: nil), system, "\(list), no default font")
      XCTAssertEqual(drawn("AV", list, default: Self.systemFamily), system, list)
    }
    XCTAssertEqual(drawn("AV", "\(Self.systemFamily), system-ui", default: Self.systemFamily), [Self.systemFamily], "named first")
    XCTAssertEqual(drawn("AV", "No Such Font", default: Self.systemFamily), [Self.systemFamily], "no font of the list")
    for list in ["system-ui", "system-ui, sans-serif", "No Such Font"] {
      XCTAssertFalse(fonts().hasCustomMatch(familiesCSV: list, defaultFamily: nil, text: "AV"), "\(list): nothing is looked at")
    }
  }

  /// Bold, italic and digits of one width: the same font as a text has in an app without a default font.
  func testTheSystemsFontKeepsItsStyleBesideADefaultOne() throws {
    let digits = BakeFontVariantNumeric.supportedMask
    for (weight, italic, numeric) in [(400, false, 0), (700, false, 0), (400, true, 0), (400, false, digits)] as [(UInt16, Bool, UInt8)] {
      BakeFontRegistry.setDefaultFamily(nil)
      let want = BakeRootFonts.unopened.font(size: 16, weight: weight, italic: italic, fontVariantNumeric: numeric)
      BakeFontRegistry.setDefaultFamily(Self.systemFamily)
      let built = try XCTUnwrap(fonts().firstAvailableFont(
        familiesCSV: "system-ui", size: 16, weight: weight, italic: italic, synthesis: bakeFontSynthesisAll,
        fallbackFont: BakeRootFonts.unopened.font(size: 16, weight: weight, italic: italic, fontVariantNumeric: numeric) as CTFont,
        fontVariantNumeric: numeric
      ))
      func look(_ font: UIFont) -> String {
        "\(font.fontName) \(font.pointSize) \(NSAttributedString(string: "AV 1.17", attributes: [.font: font]).size().width)"
      }
      XCTAssertEqual(look(built.font as UIFont), look(want), "\(weight) \(italic) \(numeric)")
    }
  }

  /// A font that the app registered counts after the system's font, too.
  func testARegisteredFontNamedAfterTheSystemsFontIsUsed() {
    XCTAssertTrue(
      fonts().hasCustomMatch(familiesCSV: "system-ui, \(Self.hebrewFamily)", defaultFamily: nil, text: Self.word)
    )
  }

  /// Behind a bold font of the app the system's Korean is bold too, and it is the one of a text in the system font.
  func testTheSystemsFontHasTheWeightOfTheText() throws {
    BakeFontRegistry.setDefaultFamily(nil)
    let bold = BakeBundleFonts(rules: [
      BakeFontFaceRule(
        family: "Bold", familyLower: "bold", weightMin: 700, weightMax: 700, italic: false, unicodeRanges: [],
        fileURL: Self.latin, isVariable: false, order: 0
      ),
    ])
    func drawn(_ line: NSAttributedString) throws -> String {
      let runs = CTLineGetGlyphRuns(CTLineCreateWithAttributedString(line)) as! [CTRun]
      let attributes = CTRunGetAttributes(try XCTUnwrap(runs.first)) as NSDictionary
      return CTFontCopyPostScriptName(attributes[kCTFontAttributeName as String] as! CTFont) as String
    }
    func system(_ weight: UInt16) throws -> String {
      try drawn(NSAttributedString(string: "\u{AD6D}", attributes: [.font: BakeRootFonts.unopened.font(size: 16, weight: weight)]))
    }
    XCTAssertNotEqual(try system(400), try system(700), "SETUP: the system has one weight")
    let built = try XCTUnwrap(bold.buildAttributedString(
      text: "\u{AD6D}", familiesCSV: "Bold", size: 16, weight: 700, italic: false, synthesis: bakeFontSynthesisAll,
      fallbackFont: BakeRootFonts.unopened.font(size: 16, weight: 700) as CTFont
    ))
    XCTAssertEqual(try drawn(built.attributed), try system(700))
  }

  /// Joiners and variation signs stay with the character before them.
  func testASequenceOfEmojiIsNotSplit() {
    let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
    for families in ["Latin, \(Self.hebrewFamily)", "\(Self.systemFamily), \(Self.hebrewFamily)"] {
      XCTAssertEqual(drawn(family, families, default: Self.systemFamily), ["Apple Color Emoji"], families)
    }
  }

  /// UIKit draws a field in one font, whose fallbacks are the other fonts of the list and the default font.
  func testAFieldTakesTheSameFonts() {
    func drawn(_ families: String, default defaultFamily: String?) -> [String] {
      BakeFontRegistry.setDefaultFamily(defaultFamily)
      let font = fonts().fieldFont(
        familiesCSV: families, size: 16, weight: 400, italic: false, synthesis: bakeFontSynthesisAll,
        defaultFamily: defaultFamily, fallbackFont: BakeRootFonts.unopened.font(size: 16, weight: 400) as CTFont
      )
      return names(NSAttributedString(string: Self.word, attributes: [.font: font as UIFont]))
    }
    XCTAssertEqual(drawn("Latin, \(Self.hebrewFamily)", default: nil), [Self.hebrewFamily], "named")
    XCTAssertEqual(drawn("Latin", default: Self.hebrewFamily), [Self.hebrewFamily], "the default font")
    XCTAssertEqual(
      drawn("\(Self.systemFamily), \(Self.hebrewFamily)", default: Self.systemFamily), [Self.hebrewFamily], "after the default font"
    )
    XCTAssertFalse(drawn("Latin", default: Self.systemFamily).contains(Self.hebrewFamily), "not named")
  }

  /// The core gets the width of the fonts that draw the text.
  func testTheWidthIsTheOneOfTheFontThatDraws() throws {
    BakeFontRegistry.setDefaultFamily(Self.hebrewFamily)
    let measured = try XCTUnwrap(fonts().measureStyledText(
      familiesCSV: "Latin", text: Self.word, fontSize: 16, weight: 400, italic: false, maxLines: 1, maxW: .infinity, scale: 3,
      defaultFamily: Self.hebrewFamily, fallbackFont: BakeRootFonts.unopened.font(size: 16, weight: 400) as CTFont
    )).0
    let own = NSAttributedString(string: Self.word, attributes: [.font: try XCTUnwrap(UIFont(name: "BakeParityHebrew-Regular", size: 16))])
    XCTAssertEqual(CGFloat(measured), own.size().width, accuracy: 0.5)
  }
}
#endif
