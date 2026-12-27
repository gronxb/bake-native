@testable import BakeNativeKit
import CoreText
import Foundation
import XCTest

/// The host text measure against Chromium. Expected values are what Chromium reports for the same
/// font (tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf, `white-space: nowrap`,
/// getBoundingClientRect), launched as parity5 launches it (`--force-device-scale-factor=<scale>`,
/// tests/e2e/parity5/web.ts).
final class TextMeasureTests: XCTestCase {
  private func parityFont(_ size: CGFloat) throws -> CTFont {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")
    let descs = try XCTUnwrap(CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor])
    return CTFontCreateWithFontDescriptor(try XCTUnwrap(descs.first), size, nil)
  }

  private func measure(_ text: String, _ size: CGFloat, scale: Double) throws -> (Double, Double) {
    let font = try parityFont(size)
    let attr = CFAttributedStringCreate(nil, text as CFString, [kCTFontAttributeName: font] as CFDictionary)!
    let w = BakeTextMeasure.width(advance: BakeTextMeasure.advance(CTLineCreateWithAttributedString(attr)), scale: scale)
    return (w, BakeTextMeasure.lineHeight(font, scale: scale))
  }

  /// Chromium: (text, font size, scale, width, height).
  private let chromium: [(String, CGFloat, Double, Double, Double)] = [
    ("Enabled", 14, 1, 53.75, 20),
    ("Components", 14, 1, 84.015625, 20),
    ("Enabled", 12, 1, 46.0625, 17),
    ("Enabled", 18, 1, 69.09375, 26),
    ("Enabled", 14, 2, 53.7421875, 20),
    ("Components", 14, 2, 84.0078125, 20),
    ("Enabled", 12, 2, 46.0625, 17.5),
    ("Enabled", 14, 3, 53.739585876464844, 20.33333396911621),
    ("Components", 14, 3, 84.01042175292969, 20.33333396911621),
    ("Enabled", 12, 3, 46.0625, 17.33333396911621),
    ("Ag", 14, 3, 16.40625, 20.33333396911621),
  ]

  func testWidthAndLineHeightMatchChromium() throws {
    for (text, size, scale, w, h) in chromium {
      let (mw, mh) = try measure(text, size, scale: scale)
      // Chromium's DOMRect is float: compare at its precision.
      XCTAssertEqual(Float(mw), Float(w), "\(text) \(size)px @\(scale)x width")
      XCTAssertEqual(Float(mh), Float(h), "\(text) \(size)px @\(scale)x height")
    }
  }

  /// The core cuts a word by the sums of these numbers, so all of them together are the width it measured.
  func testTheAdvancesOfTheUnitsAddUpToTheWidth() throws {
    let font = try parityFont(15)
    func advances(_ text: String) -> [Float] {
      let attr = CFAttributedStringCreate(nil, text as CFString, [kCTFontAttributeName: font] as CFDictionary)!
      var units = [Float](repeating: 0, count: text.utf16.count)
      units.withUnsafeMutableBufferPointer { BakeTextMeasure.addAdvances(of: CTLineCreateWithAttributedString(attr), to: $0) }
      return units
    }
    let texts = ["R0001,degnapens.com/bagekapan", "AVATAR.To/Ty,1171,11.74", "office/affluent", "a😀b", "éá"]
    for text in texts {
      let sum = advances(text).reduce(0) { $0 + Double($1) }
      for scale in [1.0, 2, 3] {
        let width = try measure(text, 15, scale: scale).0
        let added = BakeTextMeasure.width(advance: sum, scale: scale)
        XCTAssertEqual(added, width, accuracy: 1 / 64 / scale + 1e-6, "\(text) @\(scale)x")
      }
    }
    // The first unit has the advance of the whole group: "ffi" is one glyph of the font, and an emoji has two units.
    XCTAssertEqual(advances("office").map { $0 > 0 }, [true, true, false, false, true, true])
    XCTAssertEqual(advances("a😀b").map { $0 > 0 }, [true, true, false, true])
    // The kerning with the next letter belongs to the letter before it.
    XCTAssertLessThan(advances("AV")[0], advances("A")[0])
  }

  /// Calibration: the measure this replaced (ceil(advance) + 1, ceil(font line height)) is not
  /// Chromium's, so the check above must reject it.
  func testTheOldWholePixelMeasureIsRejected() throws {
    let font = try parityFont(14)
    let attr = CFAttributedStringCreate(nil, "Enabled" as CFString, [kCTFontAttributeName: font] as CFDictionary)!
    let old = ceil(BakeTextMeasure.advance(CTLineCreateWithAttributedString(attr))) + 1
    XCTAssertNotEqual(Float(old), Float(53.739585876464844))
    let oldLine = ceil(Double(CTFontGetAscent(font) + CTFontGetDescent(font) + CTFontGetLeading(font)))
    XCTAssertNotEqual(Float(oldLine), Float(20.33333396911621))
    XCTAssertEqual(BakeTextMeasure.width(advance: 0, scale: 3), 0)
  }
}
