#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// A code box: a text with line breaks in a horizontal scroller, as wide as its longest line. The core breaks it only
/// at the line breaks, so iOS must draw these three lines too. The page is a card, away from the window's corner and
/// narrower than the text.
@MainActor
final class CodeBoxLinesTests: XCTestCase {
  private static let lines = ["export function visit(request) {", "  return request.path;", "}"]
  private static let origin = CGPoint(x: 60, y: 200)
  private static let size = CGSize(width: 200, height: 120)
  private static let lineHeight: CGFloat = 20
  private static let scale: CGFloat = 3

  func testTheLongestLineOfColouredPartsKeepsItsLastWord() throws {
    try check("coloured parts", [
      ("export function", "red"), (" visit(request) ", nil), ("{", "blue"), ("\n  return request.path;\n}", nil),
    ])
  }

  func testTheLongestLineOfOnePlainTextKeepsItsLastWord() throws {
    try check("one text", [(Self.lines.joined(separator: "\n"), nil)])
  }

  /// One part is the text of the paragraph itself; a part with a class is a `Text` in it, one without is a string.
  private func check(_ name: String, _ parts: [(text: String, color: String?)]) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(origin: Self.origin, size: Self.size))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = Self.scale
    bake_native_doc_set_environment(doc, 0, Float(Self.scale), 0, "en", 2)
    // The scroller does not grow, so the text is not stretched. Without `flex-shrink: 0` the text shrinks to the card
    // and wraps there, as in a browser.
    let css = """
      body { margin: 0 }
      .scroller { overflow: scroll; flex-direction: row }
      .code { font-family: Menlo; font-size: 13px; line-height: 20px; color: black }
      .code { white-space: pre-wrap; flex-shrink: 0 }
      .red { color: red }
      .blue { color: blue }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")

    func add(_ tag: UInt32, _ name: String?, _ text: String?, to parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      if let name {
        bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      } else {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      }
      if let text { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let scroller = try add(3, "scroller", nil, to: bake_native_doc_root(doc))
    let plain = parts.count == 1 ? parts[0].text : nil
    let code = try add(1, "code", plain, to: scroller)
    if plain == nil {
      for part in parts { _ = try add(1, part.color, part.text, to: code) }
    }
    _ = bake_native_doc_commit(doc, Float(Self.size.width), Float(Self.size.height))

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(code))) as? BakeText)
    label.layoutIfNeeded()
    let corner = label.convert(CGPoint.zero, to: nil)
    XCTAssertEqual(corner.x, Self.origin.x, accuracy: 0.5, "SETUP: the root is away from the window's corner")
    XCTAssertEqual(corner.y, Self.origin.y, accuracy: 0.5, "SETUP: the root is away from the window's corner")

    // Menlo gives every character the same width.
    let font = try XCTUnwrap(UIFont(name: "Menlo", size: 13), "SETUP: Menlo is installed") as CTFont
    let attributed = NSAttributedString(string: Self.lines[0], attributes: [.font: font])
    let width = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attributed), nil, nil, nil))
    let cell = width / CGFloat(Self.lines[0].count)
    XCTAssertEqual(label.bounds.width, width, accuracy: 1, "SETUP: \(name): the box has the width of the longest line")
    XCTAssertEqual(label.bounds.height, 60, accuracy: 0.5, "SETUP: \(name): the core has three lines")

    let ink = try (0..<3).map { try inkOfLine($0, in: label) }
    print("CodeBoxLines, \(name): box \(label.bounds.size), Core Text \(width), ink \(ink)")
    // Each line starts and ends in the cells of its first and last letter.
    XCTAssertTrue(ink[0].minX < cell && ink[0].maxX > width - cell, "\(name): line 1 has its last {: \(ink[0])")
    XCTAssertTrue(
      ink[1].minX > 2 * cell - 1 && ink[1].maxX > CGFloat(Self.lines[1].count - 1) * cell,
      "\(name): line 2 is the one after the first line break: \(ink[1])"
    )
    // Higher than a small letter, and nothing beside it.
    XCTAssertTrue(ink[2].height > 10 && ink[2].maxX < cell + 0.5, "\(name): line 3 is }: \(ink[2])")
  }

  /// The box around what is drawn in the line box `index`, in points; empty when nothing is.
  private func inkOfLine(_ index: Int, in label: BakeText) throws -> CGRect {
    let size = CGSize(width: ceil(label.bounds.width) + 8, height: Self.lineHeight)
    let (width, height) = (Int(size.width * Self.scale), Int(size.height * Self.scale))
    var bytes = [UInt8](repeating: 255, count: width * height * 4)
    try bytes.withUnsafeMutableBytes { pixels in
      let context = try XCTUnwrap(CGContext(
        data: pixels.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ))
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: Self.scale, y: -Self.scale)
      context.translateBy(x: 0, y: -CGFloat(index) * Self.lineHeight)
      UIGraphicsPushContext(context)
      defer { UIGraphicsPopContext() }
      // The overlay draws instead of the label when ink needs room outside the box.
      for view in [label, label.overflowTextView].compactMap({ $0 as UIView? }) {
        let corner = view.convert(CGPoint.zero, to: label)
        context.saveGState()
        context.translateBy(x: corner.x, y: corner.y)
        view.draw(view.bounds)
        context.restoreGState()
      }
    }
    var (left, top, right, bottom) = (width, height, 0, 0)
    for y in 0..<height {
      for x in 0..<width {
        let pixel = (y * width + x) * 4
        // Red, blue and black letters on white.
        guard bytes[pixel..<(pixel + 3)].min()! < 128 else { continue }
        (left, top) = (min(left, x), min(top, y))
        (right, bottom) = (max(right, x + 1), max(bottom, y + 1))
      }
    }
    guard right > 0 else { return .zero }
    return CGRect(
      x: CGFloat(left) / Self.scale, y: CGFloat(top) / Self.scale,
      width: CGFloat(right - left) / Self.scale, height: CGFloat(bottom - top) / Self.scale
    )
  }
}
#endif
