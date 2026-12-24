#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Pages through the core, judged only by the pixels of their views. An optimized build has to draw what a debug build draws,
/// so no test here looks at a decoded value.
@MainActor
final class PaintPixelTests: XCTestCase {
  private struct Pixels {
    let width: Int, height: Int
    let bytes: [UInt8]

    /// Red, green, blue and alpha.
    subscript(x: Int, y: Int) -> [Int] { (0..<4).map { Int(bytes[(y * width + x) * 4 + $0]) } }

    /// Core Animation matches the colors of its layers, so a channel can be some steps off.
    func shows(_ rgb: UInt32, _ x: Int, _ y: Int) -> Bool {
      let p = self[x, y]
      return p[3] > 200 && (0..<3).allSatisfy { abs(p[$0] - Int(rgb >> (16 - 8 * $0) & 255)) < 60 }
    }

    /// The columns with at least one pixel of this color.
    func columns(_ rgb: UInt32, rows: Range<Int>? = nil) -> [Int] {
      (0..<width).filter { x in (rows ?? 0..<height).contains { shows(rgb, x, $0) } }
    }
  }

  private func render(_ view: UIView) throws -> Pixels {
    view.layoutIfNeeded()
    let width = Int(view.bounds.width.rounded(.up)), height = Int(view.bounds.height.rounded(.up))
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    try bytes.withUnsafeMutableBytes { buffer in
      let context = try XCTUnwrap(CGContext(
        data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ))
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: 1, y: -1)
      view.layer.render(in: context)
    }
    return Pixels(width: width, height: height, bytes: bytes)
  }

  /// One node with class `p` in a page, with `texts` as its children. A text without a class is a plain one.
  private func page(_ kind: UInt32, _ css: String, _ texts: [(cls: String, text: String)] = []) throws -> Pixels {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let outer = try XCTUnwrap(bake_native_node_create(doc, kind))
    bake_native_node_set_attr(outer, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), outer, nil)
    for (cls, text) in texts {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      if cls.isEmpty {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      } else {
        bake_native_node_set_attr(node, "class", 5, cls, cls.utf8.count)
      }
      bake_native_node_set_text(node, text, text.utf8.count)
      bake_native_node_insert(outer, node, nil)
    }
    _ = bake_native_doc_commit(doc, 320, 480)
    return try render(bakeMountedView(try XCTUnwrap(bake_native_node_view(outer))))
  }

  func testAWordInABoxIsDrawnWithItsBoxBetweenTheOtherWords() throws {
    let pixels = try page(1, """
      .p { width: 300px; font-size: 16px; line-height: 26px; color: #0000ff }
      .box { background-color: #ffcc00; padding: 2px 6px }
      """, [("", "before "), ("box", "word"), ("", " after")])
    // Half of the space that the 26px line has around the letters is below them. "before" stands on the baseline.
    let last = try XCTUnwrap((0..<26).last { y in (0..<40).contains { pixels.shows(0x0000ff, $0, y) } })
    XCTAssertTrue((17...20).contains(last), "the baseline of the line is at \(last)")
    let box = pixels.columns(0xffcc00), ink = pixels.columns(0x0000ff)
    let left = try XCTUnwrap(box.first, "the box is drawn"), right = try XCTUnwrap(box.last)
    XCTAssertTrue(ink.contains { $0 < left }, "the word before the box")
    XCTAssertTrue(ink.contains { $0 > left && $0 < right }, "the word in the box")
    XCTAssertTrue(ink.contains { $0 > right }, "the word after the box")
    let inside = try XCTUnwrap(ink.first { $0 > left })
    XCTAssertGreaterThanOrEqual(inside - left, 5, "the padding on the left")
  }

  func testABoxWithItsOwnColorOnEachSideShowsAllFour() throws {
    let pixels = try page(1, """
      .p { width: 300px; font-size: 16px; line-height: 30px; color: #000000 }
      .box { padding: 2px 6px; border-style: solid; border-width: 4px;
             border-color: #ff0000 #00ff00 #0000ff #ff00ff }
      """, [("", "before "), ("box", "word"), ("", " after")])
    for color: UInt32 in [0xff0000, 0x00ff00, 0x0000ff, 0xff00ff] {
      XCTAssertFalse(pixels.columns(color).isEmpty, "the side in \(String(color, radix: 16))")
    }
  }

  /// No word has a box here. The core places the "…" and gives it the color of the paragraph. UIKit would give it the color of
  /// the word that is cut.
  private func checkEllipsis(in lastLine: Range<Int>, _ css: String) throws {
    let long = "a very long blue part of a sentence that goes on and on and does not fit in the lines that it has"
    let pixels = try page(1, """
      .p { width: 200px; font-size: 16px; line-height: 26px; color: #ff0000; overflow: hidden; \(css) }
      .word { color: #0000ff }
      """, [("", "One "), ("word", long)])
    let blue = try XCTUnwrap(pixels.columns(0x0000ff, rows: lastLine).last, "the cut word")
    let red = try XCTUnwrap(pixels.columns(0xff0000, rows: lastLine).last, "the ellipsis")
    XCTAssertGreaterThan(red, blue, "the ellipsis comes after the cut word, in the color of the paragraph")
  }

  func testTheEllipsisOfTwoLinesHasTheColorOfTheParagraph() throws {
    try checkEllipsis(in: 26..<52, "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2")
  }

  func testTheEllipsisOfOneLineHasTheColorOfTheParagraph() throws {
    // "One " is red too, so the last red column has to be behind the blue word.
    try checkEllipsis(in: 0..<26, "white-space: nowrap; text-overflow: ellipsis")
  }

  func testAViewWithFourDifferentSidesShowsEachOne() throws {
    let pixels = try page(0, """
      .p { width: 120px; height: 60px; background-color: #ffffff; border-style: solid; border-width: 4px 6px 8px 10px;
           border-color: #ff0000 #00ff00 #0000ff #ff00ff }
      """)
    XCTAssertTrue(pixels.shows(0xff0000, 60, 2), "top \(pixels[60, 2])")
    XCTAssertTrue(pixels.shows(0x00ff00, 117, 30), "right \(pixels[117, 30])")
    XCTAssertTrue(pixels.shows(0x0000ff, 60, 56), "bottom \(pixels[60, 56])")
    XCTAssertTrue(pixels.shows(0xff00ff, 4, 30), "left \(pixels[4, 30])")
    XCTAssertTrue(pixels.shows(0xffffff, 60, 30), "inside \(pixels[60, 30])")
  }

  func testAGradientRunsFromItsFirstToItsLastColor() throws {
    let pixels = try page(0, ".p { width: 100px; height: 40px; background-image: linear-gradient(90deg, #ff0000, #0000ff) }")
    XCTAssertTrue(pixels.shows(0xff0000, 2, 20), "start \(pixels[2, 20])")
    XCTAssertTrue(pixels.shows(0x0000ff, 97, 20), "end \(pixels[97, 20])")
  }

  func testCornersThatAreWiderThanHighAreEllipses() throws {
    let pixels = try page(0, ".p { width: 160px; height: 80px; background-color: #0000ff; border-radius: 50% }")
    // At this height the ellipse starts at x = 27. Round corners, 40px each, start at x = 13.
    XCTAssertEqual(pixels[20, 10][3], 0, "outside of the ellipse")
    XCTAssertTrue(pixels.shows(0x0000ff, 34, 10), "in the ellipse \(pixels[34, 10])")
    XCTAssertTrue(pixels.shows(0x0000ff, 80, 40), "the middle")
  }
}
#endif
