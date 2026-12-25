#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// A print, not a check, and never to land: the fonts of the words of `ParagraphJoinedWordTests`, with and without the
/// step that gives a label its font family (`applyEffects`). It asserts only that something was printed.
@MainActor
final class JoinedWordFontPrintTests: XCTestCase {
  func testPrintTheFontsOfBothWords() throws {
    for (name, parts) in [("plain", ["\u{645}\u{62D}\u{645}\u{62F}"]), ("coloured", ["\u{645}", "\u{62D}\u{645}", "\u{62F}"])] {
      for effects in [false, true] {
        let title = "FONTS \(name), \(effects ? "with" : "without") applyEffects:"
        // Absolute: the box is as wide as the core measured the text.
        try printWord(parts, "position: absolute", effects: effects, title)
      }
    }
  }

  private func printWord(_ parts: [String], _ style: String, effects: Bool, _ title: String) throws {
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = 3
    bake_native_doc_set_environment(doc, 0, 3, 0, "en", 2)
    let css = ".p { font-size: 44px; line-height: 76px; color: #111111; \(style) } .b { color: #cc0000 }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    if parts.count == 1 {
      bake_native_node_set_text(paragraph, parts[0], parts[0].utf8.count)
    }
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    for (i, text) in parts.enumerated() where parts.count > 1 {
      let part = try XCTUnwrap(bake_native_node_create(doc, 1))
      let name = i == 1 ? "b" : ""
      bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    _ = bake_native_doc_commit(doc, 300, 120)
    if effects { root.host.applyEffects(doc: try XCTUnwrap(root.doc)) }

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    let font = try XCTUnwrap(label.font)
    print(title, "families of the label \"\(label.customFontFamilyCSV)\", label.font \(font.fontName) \(font.pointSize),",
          "styled runs \(label.hasStyledRuns), inline paint \(label.hasInlinePaint)")
    print(title, "the core measured \(label.bounds.width) pt, \(label.bounds.width * 3) device px")

    // What the label draws: its own Core Text string for one text, and UILabel's string for runs.
    let drawn: NSAttributedString
    if label.hasStyledRuns {
      drawn = try XCTUnwrap(label.attributedText)
    } else {
      let meta = try XCTUnwrap(label.lastMeta)
      drawn = label.makeCoreTextAttributedString(label.rawText, meta: meta, fallbackFont: font, baseAttrs: [.font: font]).attr
    }
    drawn.enumerateAttributes(in: NSRange(location: 0, length: drawn.length)) { attributes, range, _ in
      let said = attributes.map { key, value in "\(key.rawValue)=\((value as? UIFont).map { "\($0.fontName) \($0.pointSize)" } ?? "\(value)")" }
      print(title, "attributes at \(range.location)+\(range.length):", said.sorted().joined(separator: "; "))
    }

    let line = CTLineCreateWithAttributedString(drawn)
    let runs = try XCTUnwrap(CTLineGetGlyphRuns(line) as? [CTRun])
    XCTAssertFalse(runs.isEmpty)
    for run in runs {
      let count = CTRunGetGlyphCount(run)
      var glyphs = [CGGlyph](repeating: 0, count: count)
      var advances = [CGSize](repeating: .zero, count: count)
      CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
      CTRunGetAdvances(run, CFRange(location: 0, length: 0), &advances)
      let attributes = CTRunGetAttributes(run) as NSDictionary
      let used = attributes[kCTFontAttributeName as String] as! CTFont
      print(title, "run font \(CTFontCopyPostScriptName(used)) \(CTFontGetSize(used)), glyphs \(glyphs),",
            "advances \(advances.map { ($0.width * 1000).rounded() / 1000 })")
    }
    let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
    print(title, "line \(CTLineGetTypographicBounds(line, nil, nil, nil)) pt, ink \(ink.minX * 3) to \(ink.maxX * 3) device px")
  }
}
#endif
