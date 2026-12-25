#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The letters of an Arabic word join, also when a text inside the word has another color. Chromium 159.0.8154.6 draws
/// "محمد" as one part with and without the color (`benchmarks/text-mount/joined` on `test/joined-word-page`).
@MainActor
final class ParagraphJoinedWordTests: XCTestCase {
  private let scale = 3

  func testAColoredPartOfAnArabicWordStaysJoined() throws {
    let plain = try columns(["\u{645}\u{62D}\u{645}\u{62F}"])
    // With a non-joiner at both edges the letters have the forms that separate pieces get.
    let broken = try columns(["\u{645}\u{200C}", "\u{62D}\u{645}", "\u{200C}\u{62F}"])
    XCTAssertEqual(plain.count, 1, "SETUP: the plain word is one part, \(plain)")
    XCTAssertGreaterThan(broken.count, 1, "SETUP: this check sees a broken word, \(broken)")

    let colored = try columns(["\u{645}", "\u{62D}\u{645}", "\u{62F}"])
    XCTAssertEqual(colored.count, 1, "the word with a colored part, \(colored), and the plain one, \(plain)")
    let (first, last) = (try XCTUnwrap(colored.first), try XCTUnwrap(colored.last))
    XCTAssertEqual(first.lowerBound, plain[0].lowerBound, accuracy: 1, "left end")
    XCTAssertEqual(last.upperBound, plain[0].upperBound, accuracy: 1, "right end")
  }

  /// The device columns with ink, as ranges without a gap. The second part is red. One part is a plain text.
  private func columns(_ parts: [String]) throws -> [ClosedRange<Int>] {
    // Smaller than a window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = ".p { width: 300px; font-size: 44px; line-height: 76px; color: #111111 } .b { color: #cc0000 }"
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

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    XCTAssertEqual(label.bounds.height, 76, accuracy: 0.01, "SETUP: one line")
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
    var out: [ClosedRange<Int>] = []
    // Dark and red ink both have little green.
    for x in 0..<width where (0..<height).contains(where: { bytes[($0 * width + x) * 4 + 1] < 128 }) {
      if let last = out.last, last.upperBound == x - 1 {
        out[out.count - 1] = last.lowerBound...x
      } else {
        out.append(x...x)
      }
    }
    return out
  }
}
#endif
