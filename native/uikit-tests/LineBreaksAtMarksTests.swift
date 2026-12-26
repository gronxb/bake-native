#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `가격(<Text>부가세</Text> 포함)` in a box that "가격(" just fits in. The lines are "가격", "(부가", "세 포" and "함)": the "("
/// does not stay behind at the end of the first one, though it has room there. The table of all marks is in `bake-text/corpus/breaks.json`.
@MainActor
final class LineBreaksAtMarksTests: XCTestCase {
  private static let size: CGFloat = 16
  private static let line: CGFloat = 26

  private struct Price {
    let root: BakeNativeRootView
    let doc: OpaquePointer
    let text: OpaquePointer
    let word: OpaquePointer
    let label: BakeText
  }

  private func mount(_ css: String) throws -> Price {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let doc = try XCTUnwrap(root.core)
    let sheet = """
      body { margin: 0 }
      .price { display: block; font-family: system-ui; font-size: 16px; line-height: 26px; width: \(width("가격(") + 2)px; white-space: normal }
      .word { \(css) }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    let text = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(text, "class", 5, "price", 5)
    bake_native_node_insert(bake_native_doc_root(doc), text, nil)
    func add(_ value: String, attribute: String, _ setting: String) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(node, attribute, attribute.utf8.count, setting, setting.utf8.count)
      bake_native_node_set_text(node, value, value.utf8.count)
      bake_native_node_insert(text, node, nil)
      return node
    }
    _ = try add("가격(", attribute: "data-bake-text", "1")
    let word = try add("부가세", attribute: "class", "word")
    bake_native_node_set_handlers(word, UInt32(BAKE_HANDLER_PRESS))
    _ = try add(" 포함)", attribute: "data-bake-text", "1")
    _ = bake_native_doc_commit(doc, 320, 480)
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(text))) as? BakeText)
    label.layoutIfNeeded()
    XCTAssertEqual(label.bounds.height, 4 * Self.line, accuracy: 0.5, "SETUP: four lines")
    return Price(root: root, doc: doc, text: text, word: word, label: label)
  }

  private func width(_ text: String) -> CGFloat {
    (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: Self.size)]).width
  }

  /// The host draws the lines of this text. What a press reaches is where the core has the word.
  func testThePressedWordIsBehindItsBracket() throws {
    let price = try mount("color: red")
    defer { price.root.destroy() }
    let bracket = width("("), second = Float(1.5 * Self.line)
    XCTAssertEqual(bake_native_doc_hit_test(price.doc, Float(bracket / 2), second), price.text, "the bracket")
    XCTAssertEqual(bake_native_doc_hit_test(price.doc, Float(bracket + 4), second), price.word, "the word")
  }

  /// A painted box: the host draws the pieces of the core.
  func testNoBracketIsDrawnAtTheEndOfTheFirstLine() throws {
    let price = try mount("background-color: #ffe08a; border-radius: 4px")
    defer { price.root.destroy() }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: price.label.bounds.size, format: format).image {
      price.label.layer.render(in: $0.cgContext)
    }
    let cg = try XCTUnwrap(image.cgImage)
    let (columns, rows) = (cg.width, cg.height)
    var bytes = [UInt8](repeating: 0, count: columns * rows * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: columns, height: rows, bitsPerComponent: 8, bytesPerRow: columns * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(cg, in: CGRect(x: 0, y: 0, width: columns, height: rows))
    /// Whether the first line has ink from `x` on, up to `end`. Its last rows can have the box of the second line.
    func inked(_ x: Int, _ end: Int) -> Bool {
      (4..<20).contains { y in (x..<end).contains { bytes[(y * columns + $0) * 4 + 3] > 60 } }
    }
    let end = Int(width("가격").rounded(.up))
    XCTAssertTrue(inked(0, end), "SETUP: the first line is drawn")
    XCTAssertFalse(inked(end, columns), "ink behind \"가격\"")
  }
}
#endif
