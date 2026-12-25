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

  /// A box that takes its width from the text has room for the joined word, so nothing of it is cut.
  func testAColoredWordHasRoomInABoxOfItsOwnWidth() throws {
    for clamp in ["", "; -webkit-line-clamp: 1; overflow: hidden"] {
      let css = "position: absolute" + clamp
      let plain = try columns(["\u{645}\u{62D}\u{645}\u{62F}"], css)
      XCTAssertEqual(plain.count, 1, "SETUP: the plain word is one part, \(plain)\(clamp)")
      let colored = try columns(["\u{645}", "\u{62D}\u{645}", "\u{62F}"], css)
      XCTAssertEqual(colored.count, 1, "the word with a colored part, \(colored), and the plain one, \(plain)\(clamp)")
      let (first, last) = (try XCTUnwrap(colored.first), try XCTUnwrap(colored.last))
      XCTAssertEqual(first.lowerBound, plain[0].lowerBound, accuracy: 1, "left end\(clamp)")
      XCTAssertEqual(last.upperBound, plain[0].upperBound, accuracy: 1, "right end\(clamp)")
    }
  }

  /// Beside a joined word a Latin word in two colors is drawn from the same attributed string. The core measured its
  /// parts apart, so Core Text must not kern over the edge of the color: the line would not fit its box.
  func testALatinWordInTwoColorsBesideAJoinedWordIsAsWideAsItsBox() throws {
    func widths(_ latin: [String]) throws -> (box: CGFloat, drawn: CGFloat) {
      let (root, label) = try mount(["\u{645}", "\u{62D}\u{645}\u{62F}"] + latin, "position: absolute", red: [1, 3])
      defer { root.destroy() }
      XCTAssertNil(label.inlinePaint, "SETUP: no pieces from the core")
      return (label.bounds.width, try XCTUnwrap(label.attributedText).size().width)
    }
    for (first, second) in [("A", "V"), ("T", "o"), ("L", "T")] {
      let whole = try widths([" " + first + second])
      let parts = try widths([" " + first, second])
      XCTAssertEqual(whole.drawn, whole.box, accuracy: 0.5, "SETUP: \(first)\(second) as one part")
      XCTAssertGreaterThan(abs(parts.box - whole.box), 1, "SETUP: \(first)\(second) has kerning")
      XCTAssertEqual(parts.drawn, parts.box, accuracy: 0.5, "\(first)\(second) in two colors")
    }
  }

  /// The box of a joined word with a colored part has the width that the word is drawn with. Its two parts measured
  /// alone have the letter forms of a word's end and start, and another width.
  func testAColoredWordAloneIsAsWideAsItsBox() throws {
    let (root, label) = try mount(["\u{645}", "\u{62D}\u{645}\u{62F}"], "position: absolute")
    defer { root.destroy() }
    XCTAssertNil(label.inlinePaint, "SETUP: no pieces from the core")
    let text = try XCTUnwrap(label.attributedText)
    XCTAssertEqual(text.length, 4, "SETUP: the word alone")
    let apart = [NSRange(location: 0, length: 1), NSRange(location: 1, length: 3)]
      .map { text.attributedSubstring(from: $0).size().width }.reduce(0, +)
    XCTAssertGreaterThan(abs(text.size().width - apart), 1, "SETUP: the parts alone have another width")
    XCTAssertEqual(text.size().width, label.bounds.width, accuracy: 0.5, "the two parts alone: \(apart)")
  }

  /// The core cannot break one word, so it cuts nothing in a box that is too narrow. UILabel cuts the word there, and
  /// has to draw the sign of the clamp.
  func testAWordThatUILabelCutsEndsInTheSignOfTheClamp() throws {
    let css = "width: 40px; -webkit-line-clamp: 1; overflow: hidden"
    let (root, label) = try mount(["\u{645}", "\u{62D}\u{645}", "\u{62F}"], css)
    defer { root.destroy() }
    XCTAssertNil(label.inlinePaint, "SETUP: no pieces from the core")
    let text = try XCTUnwrap(label.attributedText)
    XCTAssertGreaterThan(text.size().width, label.bounds.width, "SETUP: the joined word is wider than its box")
    XCTAssertEqual(label.lineBreakMode, .byTruncatingTail)
    text.enumerateAttribute(.paragraphStyle, in: NSRange(location: 0, length: text.length)) { value, range, _ in
      XCTAssertEqual((value as? NSParagraphStyle)?.lineBreakMode, .byTruncatingTail, "the text at \(range)")
    }
  }

  /// The device columns with ink, as ranges without a gap. The second part is red. One part is a plain text.
  private func columns(_ parts: [String], _ style: String = "width: 300px") throws -> [ClosedRange<Int>] {
    let (root, label) = try mount(parts, style)
    defer { root.destroy() }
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

  /// A paragraph of `parts` in a root that is smaller than a window and away from its corner.
  private func mount(_ parts: [String], _ style: String, red: Set<Int> = [1]) throws -> (BakeNativeRootView, BakeText) {
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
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
      let name = red.contains(i) ? "b" : ""
      bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    _ = bake_native_doc_commit(doc, 300, 120)
    // As the root view does after a commit: it gives a label of one text its font family.
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    XCTAssertEqual(label.bounds.height, 76, accuracy: 0.01, "SETUP: one line")
    return (root, label)
  }
}
#endif
