#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// Where the pieces of a joined word start. The core asks for the width of the letters before a piece with a zero-width
/// joiner behind them. That joiner must add no width, and must not send the letters to another font: a font without a
/// sign for it could be passed over, and the letters would have the widths of another one.
@MainActor
final class JoinedWordPlacesTests: XCTestCase {
  private static let words = [
    ["\u{645}", "\u{62D}", "\u{645}", "\u{62F}"], ["\u{628}", "\u{633}", "\u{64A}", "\u{637}"],
  ]
  private static let size: CGFloat = 44
  private static let scale = 3

  func testInTheFontOfTheSystem() throws {
    try check(family: "", font: bakeFont(size: Self.size, weight: 400) as CTFont)
  }

  func testInAnAppFont() throws {
    try checkAppFont(hasJoiner: true) { $0 }
  }

  func testInAnAppFontWithoutASignForTheJoiner() throws {
    try checkAppFont(hasJoiner: false, Self.withoutJoiner)
  }

  /// The pieces of each word against the places of its letters in Core Text's line of the whole word.
  private func check(family: String, font: CTFont) throws {
    for letters in Self.words {
      let word = letters.joined()
      let text = NSAttributedString(string: word, attributes: [kCTFontAttributeName as NSAttributedString.Key: font])
      let line = CTLineCreateWithAttributedString(text)
      let width = CTLineGetTypographicBounds(line, nil, nil, nil)
      let apart = letters.reduce(0.0) { sum, letter in
        let one = NSAttributedString(string: letter, attributes: [kCTFontAttributeName as NSAttributedString.Key: font])
        return sum + CTLineGetTypographicBounds(CTLineCreateWithAttributedString(one), nil, nil, nil)
      }
      XCTAssertGreaterThan(abs(apart - width), 1, "SETUP: joined letters have other widths, \(word)")
      // From the left: the last letter first.
      let want = letters.indices.reversed().map { at -> (Double, Double) in
        let start = Double(CTLineGetOffsetForStringIndex(line, at, nil))
        let end = at + 1 == letters.count ? 0 : Double(CTLineGetOffsetForStringIndex(line, at + 1, nil))
        return (end, start - end)
      }
      let pieces = try pieces(letters, family: family)
      print("JoinedWordPlaces, \(family.isEmpty ? "system" : family), \(word): \(pieces), Core Text \(want)")
      XCTAssertEqual(pieces.count, want.count, "\(word): one piece for each letter")
      for (got, want) in zip(pieces, want) {
        XCTAssertEqual(got.x, want.0, accuracy: 0.1, "\(word): the place of a letter")
        XCTAssertEqual(got.width, want.1, accuracy: 0.1, "\(word): the width of a letter")
      }
      XCTAssertEqual(pieces.reduce(0) { $0 + $1.width }, width, accuracy: 0.1, "\(word): all pieces are the word")
    }
  }

  /// The place and the width of each piece from the core, from left to right. The box is as wide as its text.
  private func pieces(_ letters: [String], family: String) throws -> [(x: Double, width: Double)] {
    // Smaller than a window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(Self.scale)
    bake_native_doc_set_environment(doc, 0, Float(Self.scale), 0, "en", 2)
    let font = family.isEmpty ? "" : "font-family: \(family);"
    let css = ".p { position: absolute; \(font) font-size: \(Int(Self.size))px; line-height: 76px } .b { color: #cc0000 }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    for (i, text) in letters.enumerated() {
      let part = try XCTUnwrap(bake_native_node_create(doc, 1))
      let name = i % 2 == 1 ? "b" : ""
      bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    _ = bake_native_doc_commit(doc, 300, 120)
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    let fragments = try XCTUnwrap(label.inlinePaint, "SETUP: pieces from the core").fragments
    return fragments.map { (Double($0.rect.minX), Double($0.rect.width)) }.sorted { $0.0 < $1.0 }
  }

  private func checkAppFont(hasJoiner: Bool, _ change: (Data) throws -> Data) throws {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: dir, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    let source = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/e2e/parity5/fonts/BakeParityArabic-Regular.ttf")
    let bytes = try change(Data(contentsOf: source))
    try bytes.write(to: dir.appendingPathComponent("Arabic.ttf"))
    let entry: [String: Any] = ["family": "Arabic", "weight": "400", "sources": [["url": "Arabic.ttf"]]]
    try JSONSerialization.data(withJSONObject: ["fonts": [entry]]).write(to: dir.appendingPathComponent("manifest.json"))
    BakeBundleFonts.use(BakeBundleFontsTable().open(dir))
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }

    let descriptor = try XCTUnwrap(CTFontManagerCreateFontDescriptorFromData(bytes as CFData), "SETUP: the font")
    let font = CTFontCreateWithFontDescriptor(descriptor, Self.size, nil)
    var letters: [UniChar] = [0x645, 0x200D]
    var glyphs: [CGGlyph] = [0, 0]
    _ = CTFontGetGlyphsForCharacters(font, &letters, &glyphs, 2)
    XCTAssertNotEqual(glyphs[0], 0, "SETUP: the font has the letters")
    XCTAssertEqual(glyphs[1] != 0, hasJoiner, "SETUP: the sign for the joiner")
    try check(family: "Arabic", font: font)
  }

  /// The font without signs for U+200C and U+200D: the part of its `cmap` from U+200C to U+200F starts at U+200E.
  private static func withoutJoiner(_ font: Data) throws -> Data {
    var bytes = [UInt8](font)
    func short(_ at: Int) -> Int { Int(bytes[at]) << 8 | Int(bytes[at + 1]) }
    func long(_ at: Int) -> Int { short(at) << 16 | short(at + 2) }
    let tables = (0..<short(4)).map { 12 + 16 * $0 }
    let cmap = long(try XCTUnwrap(tables.first { Array(bytes[$0..<$0 + 4]) == Array("cmap".utf8) }) + 8)
    for table in Set((0..<short(cmap + 2)).map { cmap + long(cmap + 8 + 8 * $0) }) {
      XCTAssertEqual(short(table), 4, "SETUP: the format of the table")
      let doubled = short(table + 6)
      let starts = table + 16 + doubled
      let part = try XCTUnwrap(stride(from: starts, to: starts + doubled, by: 2).first { short($0) == 0x200C })
      (bytes[part], bytes[part + 1]) = (0x20, 0x0E)
    }
    return Data(bytes)
  }
}
#endif
