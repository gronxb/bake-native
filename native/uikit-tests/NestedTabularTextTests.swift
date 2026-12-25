#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `font-variant-numeric` chooses the digits of a paragraph. It changes nothing else of the parts in it, and it
/// stays when a part gets another text.
@MainActor
final class NestedTabularTextTests: XCTestCase {
  private let scale = 3

  func testABoldPartStaysBoldWithTabularDigits() throws {
    // A joined word too: it is drawn as one text, also when the core draws the pieces of other paragraphs.
    for parts in [["Total ", "|1188|", " won"], ["\u{645}", "\u{62D}\u{645}", "\u{62F}"]] {
      for numeric in ["normal", "tabular-nums"] {
        let regular = try ink(parts, numeric, weight: 400).amount
        let bold = try ink(parts, numeric, weight: 700).amount
        XCTAssertGreaterThan(regular, 100, "SETUP: the part is drawn, \(parts), \(numeric)")
        XCTAssertGreaterThan(bold / regular, 1.15, "bold ink / regular ink of the part, \(parts), \(numeric)")
      }
    }
  }

  func testTabularDigitsKeepOneWidthAfterAPartGetsAnotherText() throws {
    func ends(_ numeric: String) throws -> [Int] {
      try ["|1111|", "|8888|"].map { try ink(["a ", "|0000|", ""], numeric, weight: 700, then: $0).last }
    }
    let normal = try ends("normal")
    XCTAssertGreaterThan(normal[1] - normal[0], 10, "SETUP: 1 and 8 have two widths without tabular-nums")
    let tabular = try ends("tabular-nums")
    XCTAssertEqual(tabular[0], tabular[1], accuracy: 1, "the right end of |1111| and of |8888|, in device px")
  }

  /// What is drawn of the middle part: covered device pixels, and the last column with ink. The other parts are white
  /// on white. `then` replaces the text of the part after the first commit. The root is smaller than a window and away
  /// from its corner.
  private func ink(
    _ parts: [String], _ numeric: String, weight: Int, then: String? = nil
  ) throws -> (amount: Double, last: Int) {
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = """
      .p { position: absolute; font-family: system-ui; font-size: 32px; line-height: 60px; color: #ffffff;
        font-variant-numeric: \(numeric) }
      .b { color: #cc0000; font-weight: \(weight) }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    var middle: OpaquePointer?
    for (i, text) in parts.enumerated() where !text.isEmpty {
      let part = try XCTUnwrap(bake_native_node_create(doc, 1))
      if i == 1 {
        bake_native_node_set_attr(part, "class", 5, "b", 1)
        middle = part
      }
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    // As the root view does after a commit: `font-variant-numeric` reaches the label with the effects.
    func commit() throws {
      _ = bake_native_doc_commit(doc, 300, 120)
      root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    }
    try commit()
    if let then {
      bake_native_node_set_text(try XCTUnwrap(middle), then, then.utf8.count)
      try commit()
    }
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    label.contentScaleFactor = CGFloat(scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
      UIColor.white.setFill()
      context.fill(label.bounds)
      label.drawText(in: label.bounds)
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    var (amount, last) = (0.0, -1)
    for x in 0..<width {
      for y in 0..<height {
        let green = bytes[(y * width + x) * 4 + 1]
        amount += Double(255 - green) / 255
        if green < 128 { last = x }
      }
    }
    return (amount, last)
  }
}
#endif
