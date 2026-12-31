#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class NestedTextTests: XCTestCase {
  func testWrappedAttributedTextAndPressTargets() throws {
    try checkWrappedAttributedTextAndPressTargets("font-family: system-ui")
  }

  /// Without `font-family` the font is Times, which has other widths, so words sit in other places.
  func testWrappedAttributedTextAndPressTargetsInTimes() throws {
    try checkWrappedAttributedTextAndPressTargets("")
  }

  private func checkWrappedAttributedTextAndPressTargets(_ family: String) throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let css = """
      body { margin: 0 }
      .paragraph { \(family); display: block; font-size: 16px; line-height: 26px; width: 148px; white-space: normal }
      .accent { font-weight: 700; font-style: italic; color: red; text-decoration: underline }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let outer = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(outer, "class", 5, "paragraph", 9)
    bake_native_node_insert(bake_native_doc_root(doc), outer, nil)
    func child(_ value: String, accent: Bool) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      if accent {
        bake_native_node_set_attr(node, "class", 5, "accent", 6)
        bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS))
      } else {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      }
      bake_native_node_set_text(node, value, value.utf8.count)
      bake_native_node_insert(outer, node, nil)
      return node
    }
    _ = try child("Hello  ", accent: false)
    let inner = try child(" a long bold phrase", accent: true)
    _ = try child(" world", accent: false)
    _ = bake_native_doc_commit(doc, 320, 480)
    let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(outer)))
    let label = try XCTUnwrap(view as? BakeText)
    label.layoutIfNeeded()
    let value = try XCTUnwrap(label.attributedText)
    XCTAssertEqual(value.string, "Hello a long bold phrase world")
    let attributes = value.attributes(at: 8, effectiveRange: nil)
    XCTAssertEqual(attributes[.foregroundColor] as? UIColor, bakeColor(0xffff0000))
    XCTAssertEqual(attributes[.underlineStyle] as? Int, NSUnderlineStyle.single.rawValue)
    XCTAssertEqual((attributes[.paragraphStyle] as? NSParagraphStyle)?.minimumLineHeight, 26)
    XCTAssertNil(value.attribute(.underlineStyle, at: value.length - 1, effectiveRange: nil))
    XCTAssertEqual(label.bounds.height, 52, accuracy: 0.5)
    XCTAssertEqual(bake_native_doc_hit_test(doc, 55, 13), inner)
    XCTAssertEqual(bake_native_doc_hit_test(doc, 5, 39), inner)
    XCTAssertEqual(bake_native_doc_hit_test(doc, 5, 13), outer)
    XCTAssertEqual(bake_native_doc_hit_test(doc, 98, 39), outer)

    let image = UIGraphicsImageRenderer(size: label.bounds.size).image { _ in label.drawText(in: label.bounds) }
    let cg = try XCTUnwrap(image.cgImage)
    let width = cg.width
    let height = cg.height
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    for row in 0..<2 {
      let start = width * height * 2 * row
      XCTAssertTrue(stride(from: start, to: start + width * height * 2, by: 4).contains {
        bytes[$0] > 100 && bytes[$0 + 1] < 30 && bytes[$0 + 2] < 30
      }, "Missing red glyphs on line \(row + 1)")
    }
  }
}
#endif
