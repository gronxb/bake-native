#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A paragraph with a bold part sits at the same height as one without (#970). The space that `line-height`
/// adds goes half above and half below the text (CSS Inline 3, "leading"), whatever draws it.
@MainActor
final class ParagraphBaselineTests: XCTestCase {
  private static let scale: CGFloat = 3

  /// The lowest row with a dark pixel, in px, of `x x` in lines `line` px high. An x has a flat foot, so this is
  /// the baseline of the last line. `bold`: the style of the second x, nil for a text without a part.
  private func baseline(size: Int, line: Int, width: Int, bold: String?) throws -> Int {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    // Smaller than the window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    let sheet = """
      body { margin: 0 }
      .text { font-family: system-ui; font-size: \(size)px; line-height: \(line)px; width: \(width)px; color: black }
      .bold { font-weight: 700; \(bold ?? "") }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    let text = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(text, "class", 5, "text", 4)
    bake_native_node_insert(bake_native_doc_root(doc), text, nil)
    if bold == nil {
      bake_native_node_set_text(text, "x x", 3)
    } else {
      for (value, name, attribute) in [("x ", "data-bake-text", "1"), ("x", "class", "bold")] {
        let part = try XCTUnwrap(bake_native_node_create(doc, 1))
        bake_native_node_set_attr(part, name, name.utf8.count, attribute, attribute.utf8.count)
        bake_native_node_set_text(part, value, value.utf8.count)
        bake_native_node_insert(text, part, nil)
      }
    }
    _ = bake_native_doc_commit(doc, 240, 200)
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(text))) as? BakeText)
    label.layoutIfNeeded()
    XCTAssertEqual(label.bounds.height, CGFloat(line * (width < 20 ? 2 : 1)), accuracy: 0.5)
    return try XCTUnwrap(lowestDarkRow(label), "nothing is drawn")
  }

  private func lowestDarkRow(_ label: BakeText) throws -> Int? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = Self.scale
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { _ in
      label.drawText(in: label.bounds)
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    return (0..<height).last { row in
      stride(from: row * width * 4, to: (row + 1) * width * 4, by: 4).contains { bytes[$0 + 3] > 150 && bytes[$0] < 60 }
    }
  }

  private func check(size: Int, line: Int, width: Int = 100, bold: String = "") throws {
    let plain = try baseline(size: size, line: line, width: width, bold: nil)
    let mixed = try baseline(size: size, line: line, width: width, bold: bold)
    // Where `UILabel` puts the last line by itself: all the space that `line-height` adds or takes is above the text.
    let descent = -UIFont.systemFont(ofSize: CGFloat(size)).descender
    let above = CGFloat(line * (width < 20 ? 2 : 1)) - descent
    let label = Int((above * Self.scale).rounded()) - 1
    // One device pixel: the edge of the two weights may fall on another side of it.
    XCTAssertLessThanOrEqual(
      abs(mixed - plain), 1,
      "\(size) px in \(line) px: \(mixed), not \(plain), in 1/\(Self.scale) px. UILabel alone: about \(label)")
  }

  /// 0.67 px too low before the core placed the parts.
  func testABoldPartInALowLine() throws { try check(size: 15, line: 20) }

  /// 3 px too low before, on the second line too.
  func testABoldPartInAHighLine() throws { try check(size: 16, line: 26) }

  /// The line is lower than the font, so the space is negative and `UILabel` puts the text too high.
  func testABoldPartInALineLowerThanItsFont() throws {
    XCTAssertGreaterThan(UIFont.systemFont(ofSize: 16).lineHeight, 14, "SETUP: the font is higher than the line")
    try check(size: 16, line: 14)
  }

  func testABoldPartOnTheSecondLine() throws { try check(size: 16, line: 26, width: 14) }

  /// The control: a part with a background is placed by the core already.
  func testABoldPartWithABackground() throws { try check(size: 16, line: 26, bold: "background: yellow") }
}
#endif
