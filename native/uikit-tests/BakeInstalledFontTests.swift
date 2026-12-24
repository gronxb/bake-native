#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// Text whose `font-family` names a font of the system is drawn with the file for its weight and style (#937).
@MainActor
final class BakeInstalledFontTests: XCTestCase {
  private let fonts = BakeBundleFonts(rules: [])
  private let system = UIFont.systemFont(ofSize: 16) as CTFont

  override func setUp() async throws {
    BakeFontRegistry.invalidateCaches()
  }

  /// The font that gives the line its height, after checking that the text itself is set in the same one.
  private func drawn(_ family: String, _ weight: UInt16, italic: Bool = false, line: UInt = #line) throws -> CTFont {
    let first = try XCTUnwrap(fonts.firstAvailableFont(
      familiesCSV: family, size: 16, weight: weight, italic: italic, synthesis: bakeFontSynthesisAll, fallbackFont: system
    ), line: line).font
    let built = try XCTUnwrap(fonts.buildAttributedString(
      text: "Hamburg 012", familiesCSV: family, size: 16, weight: weight, italic: italic, synthesis: bakeFontSynthesisAll,
      fallbackFont: system
    ), line: line).attributed
    var range = NSRange()
    let key = NSAttributedString.Key(kCTFontAttributeName as String)
    let text = built.attribute(key, at: 0, effectiveRange: &range) as! CTFont
    XCTAssertEqual(range.length, built.length, "one font for the text", line: line)
    XCTAssertEqual(name(text), name(first), "the text and its line height", line: line)
    return first
  }

  private func name(_ font: CTFont) -> String { CTFontCopyPostScriptName(font) as String }

  /// The control: without a style the regular file is drawn, with and without the fix.
  func testRegular() throws {
    XCTAssertEqual(name(try drawn("Times New Roman", 400)), "TimesNewRomanPSMT")
    XCTAssertEqual(name(try drawn("Helvetica Neue", 400)), "HelveticaNeue")
  }

  func testBold() throws {
    XCTAssertEqual(name(try drawn("Times New Roman", 700)), "TimesNewRomanPS-BoldMT")
  }

  func testItalic() throws {
    XCTAssertEqual(name(try drawn("Times New Roman", 400, italic: true)), "TimesNewRomanPS-ItalicMT")
  }

  func testBoldItalic() throws {
    XCTAssertEqual(name(try drawn("Times New Roman", 700, italic: true)), "TimesNewRomanPS-BoldItalicMT")
  }

  /// `Times` is not in the list of installed families, but CoreText knows the name.
  func testTheOtherNameOfAFamily() throws {
    let traits = CTFontGetSymbolicTraits(try drawn("Times", 700, italic: true))
    XCTAssertTrue(traits.contains(.traitBold), "bold")
    XCTAssertTrue(traits.contains(.traitItalic), "italic")
  }

  /// Times New Roman has the weights 400 and 700.
  func testAWeightThatTheFamilyDoesNotHaveTakesTheNearestByTheCSSRule() throws {
    let asked: [UInt16] = [100, 300, 500, 501, 600, 900]
    let regular = "TimesNewRomanPSMT", bold = "TimesNewRomanPS-BoldMT"
    XCTAssertEqual(try asked.map { name(try drawn("Times New Roman", $0)) }, [regular, regular, regular, bold, bold, bold])
  }

  /// Helvetica Neue has 100, 200, 300, 400, 500 and 700, and condensed files of 700 and 900.
  func testAFamilyWithManyWeightsGivesTheOneOfTheStyle() throws {
    let expected: [(UInt16, String)] = [
      (100, "UltraLight"), (200, "Thin"), (250, "Thin"), (300, "Light"), (450, "Medium"), (500, "Medium"),
      (600, "Bold"), (900, "Bold"),
    ]
    for (weight, style) in expected {
      XCTAssertEqual(name(try drawn("Helvetica Neue", weight)), "HelveticaNeue-\(style)", "\(weight)")
    }
    XCTAssertEqual(name(try drawn("Helvetica Neue", 500, italic: true)), "HelveticaNeue-MediumItalic")
  }

  func testTheWidthIsMeasuredWithTheSameFile() throws {
    let text = "Hamburgefonstiv 0123"
    func measured(_ weight: UInt16) throws -> CGFloat {
      CGFloat(try XCTUnwrap(fonts.measureStyledText(
        familiesCSV: "Times New Roman", text: text, fontSize: 16, weight: weight, italic: false, maxLines: 1, maxW: .infinity,
        scale: 3, defaultFamily: nil, fallbackFont: system
      )).0)
    }
    func width(_ font: String) throws -> CGFloat {
      let font = try XCTUnwrap(UIFont(name: font, size: 16), "SETUP: \(font) is installed")
      return NSAttributedString(string: text, attributes: [.font: font]).size().width
    }
    let regular = try width("TimesNewRomanPSMT"), bold = try width("TimesNewRomanPS-BoldMT")
    XCTAssertGreaterThan(abs(bold - regular), 2, "SETUP: the files are told apart by their width")
    XCTAssertEqual(try measured(400), regular, accuracy: 1)
    XCTAssertEqual(try measured(700), bold, accuracy: 1)
  }

  func testDigitsOfOneWidthKeepTheStyle() throws {
    let font = try XCTUnwrap(fonts.firstAvailableFont(
      familiesCSV: "Helvetica Neue", size: 16, weight: 700, italic: false, synthesis: bakeFontSynthesisAll,
      fallbackFont: system, fontVariantNumeric: BakeFontVariantNumeric.tabularNums
    )).font
    XCTAssertEqual(name(font), "HelveticaNeue-Bold")
  }

  func testAFamilyThatIsNotInstalledIsLeftOut() throws {
    XCTAssertFalse(fonts.hasCustomMatch(familiesCSV: "No Such Family", defaultFamily: nil, text: "a"))
    XCTAssertEqual(name(try drawn("No Such Family, Times New Roman", 700)), "TimesNewRomanPS-BoldMT")
  }

  /// An app can register a font after a text already asked for it, and take it away again.
  func testAFontThatTheAppRegistersLaterAndTakesAway() throws {
    let family = "Bake Parity Sans"
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
    let font = try XCTUnwrap(CGDataProvider(url: file as CFURL).flatMap { CGFont($0) })
    XCTAssertTrue(UIFont.fontNames(forFamilyName: family).isEmpty, "SETUP: not registered yet")
    XCTAssertEqual(name(try drawn("\(family), Times New Roman", 700)), "TimesNewRomanPS-BoldMT")
    CTFontManagerRegisterGraphicsFont(font, nil)
    defer { CTFontManagerUnregisterGraphicsFont(font, nil) }
    XCTAssertEqual(name(try drawn("\(family), Times New Roman", 700)), "BakeParitySans-Bold")
    CTFontManagerUnregisterGraphicsFont(font, nil)
    XCTAssertEqual(name(try drawn("\(family), Times New Roman", 700)), "TimesNewRomanPS-BoldMT")
  }
}
#endif
