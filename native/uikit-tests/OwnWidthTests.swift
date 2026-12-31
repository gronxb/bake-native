#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// A word in a box of exactly its own width stays on one line, with this host's own measure (#532). `own_width.rs` and
/// `OwnWidthTest.kt` are the same check. The row of the app font is a guard: it is green without the repair of #532 too.
@MainActor
final class OwnWidthTests: XCTestCase {
  private static let words = ["Mina", "Kim", "extraordinary"]
  private static let sizes = (90...200).map { Double($0) / 10 }

  /// Lays out each word at each size in a box as wide as the word, and asks the host again for the lines in that box.
  /// Returns the words that need more than one line, and prints each word that the host finds wider than its box.
  private func boxes(fonts: BakeBundleFonts? = nil, family: String, scale: Double, unbounded: @MainActor (String, Double) throws -> Float,
                     lines: @MainActor (String, Double, Float) throws -> Float) throws -> [String] {
    let root = BakeNativeRootView(frame: .zero)
    root.host.fonts.bundle = fonts
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let rules = Self.sizes.indices.map { ".s\($0) { font-size: \(Self.sizes[$0])px }" }.joined(separator: " ")
    let css = """
      bake-container { position: absolute; display: flex; flex-direction: column; align-items: flex-start }
      bake-text { width: max-content; line-height: 20px; \(family) } \(rules)
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let column = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_insert(bake_native_doc_root(doc), column, nil)
    var nodes: [(word: String, size: Double, node: OpaquePointer)] = []
    for (index, size) in Self.sizes.enumerated() {
      for word in Self.words {
        let node = try XCTUnwrap(bake_native_node_create(doc, 1))
        let name = "s\(index)"
        bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
        bake_native_node_set_text(node, word, word.utf8.count)
        bake_native_node_insert(column, node, nil)
        nodes.append((word, size, node))
      }
    }
    _ = bake_native_doc_commit(doc, 390, 844)

    var wrong: [String] = []
    var twice = 0, wider = 0, broken = 0
    for (word, size, node) in nodes {
      var box = bake_frame()
      bake_native_node_get_rect(node, &box)
      XCTAssertTrue(box.w > 5 && box.w < 200, "SETUP: \(word) at \(size)px is \(box.w)px wide")
      // The box in layout units (1/64 device px). Two roundings to `Float`, first the length and then the inverse of the
      // scale, can give one step of `Float` more than one rounding does. The rule is here so that the sample stays the
      // same when the host changes.
      let units = (Double(box.w) * scale * 64).rounded()
      let roundedTwice = Float(units / 64) * (1 / Float(scale)) > Float(units / 64 / scale)
      let host = try unbounded(word, size)
      let hostLines = try lines(word, size, box.w)
      let layoutLines = box.h / 20
      twice += roundedTwice ? 1 : 0
      wider += host > box.w ? 1 : 0
      broken += layoutLines != 1 || hostLines != 1 ? 1 : 0
      let row = "\(word) \(size)px at \(scale) \(family): the host's width \(host), box \(box.w), "
        + "one-line way left: \(host > box.w ? "yes" : "no"), lines: \(layoutLines) in layout, \(hostLines) by the host"
      if host > box.w || layoutLines != 1 || hostLines != 1 { print("OWN WIDTH", row) }
      if layoutLines != 1 || hostLines != 1 { wrong.append(row) }
    }
    print("OWN WIDTH at \(scale) \(family): \(nodes.count) words, \(twice) of them in the sample of two roundings,",
      "\(wider) wider than their box, \(broken) broken")
    XCTAssertGreaterThan(nodes.count - twice, 0, "SETUP: no control at \(scale)")
    if ![1, 2].contains(scale) { XCTAssertGreaterThan(twice, 0, "SETUP: no width of the sample at \(scale)") }
    return wrong
  }

  private static let scales = [1, 1.25, 1.5, 2, 2.625, 3]

  func testAWordInTheSystemFontIsOnOneLineInABoxOfItsOwnWidth() throws {
    let wrong = try Self.scales.flatMap { scale -> [String] in
      let host = BakeUIKitHost()
      host.textScale = CGFloat(scale)
      @MainActor func measure(_ word: String, _ size: Double, _ width: Float) -> (Float, Float) {
        host.measureDefaultFontText(
          word, fontSize: Float(size), weight: 400, italic: false, maxLines: 0, maxW: width, fontVariantNumeric: 0
        )
      }
      return try boxes(family: "font-family: system-ui", scale: scale, unbounded: { measure($0, $1, .infinity).0 }) {
        measure($0, $1, $2).1 / measure($0, $1, .infinity).1
      }
    }
    XCTAssertTrue(wrong.isEmpty, "\(wrong.count) words are broken:\n\(wrong.joined(separator: "\n"))")
  }

  func testAWordInAnAppFontIsOnOneLineInABoxOfItsOwnWidth() throws {
    let fonts = try loadFontManifest([("Probe", "400")])
    let wrong = try Self.scales.flatMap { scale -> [String] in
      @MainActor func measure(_ word: String, _ size: Double, _ width: Float) throws -> (Float, Float) {
        try XCTUnwrap(fonts.measureStyledText(
          familiesCSV: "Probe", text: word, fontSize: CGFloat(Float(size)), weight: 400, italic: false, maxLines: 0,
          maxW: width, scale: scale, defaultFamily: nil,
          fallbackFont: BakeRootFonts.unopened.font(size: CGFloat(Float(size)), weight: 400) as CTFont
        ))
      }
      return try boxes(fonts: fonts, family: "font-family: Probe", scale: scale, unbounded: { try measure($0, $1, .infinity).0 }) {
        try measure($0, $1, $2).1 / measure($0, $1, .infinity).1
      }
    }
    XCTAssertTrue(wrong.isEmpty, "\(wrong.count) words are broken:\n\(wrong.joined(separator: "\n"))")
  }
}
#endif
