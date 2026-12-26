#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Giving a part of a text another color alone moves no letter: the kerning goes on over the edge of the color.
@MainActor
final class SeamKerningTests: XCTestCase {
  private let scale = 3

  private struct Pair {
    let first: String
    let second: String
    let spacing: Int
    /// The width of the text with a red second part in Chromium 159.0.8154.6: Arial at 44px, December 2026.
    let chromium: CGFloat
    /// The same with `font-kerning: none`.
    let withoutKerning: CGFloat
  }

  private let pairs = [
    Pair(first: "A", second: "V", spacing: 0, chromium: 55.45, withoutKerning: 58.70),
    Pair(first: "T", second: "o", spacing: 0, chromium: 46.48, withoutKerning: 51.36),
    Pair(first: "L", second: "T", spacing: 0, chromium: 48.11, withoutKerning: 51.36),
    Pair(first: "A", second: "V", spacing: 2, chromium: 59.45, withoutKerning: 62.70),
    Pair(first: "A", second: "V", spacing: -1, chromium: 53.45, withoutKerning: 56.70),
    Pair(first: "P", second: ".", spacing: 2, chromium: 39.92, withoutKerning: 45.58),
    Pair(first: "x ", second: "A", spacing: 2, chromium: 67.16, withoutKerning: 69.58),
  ]

  func testTheBoxIsAsWideAsInChromium() throws {
    for pair in pairs {
      let name = "\(pair.first)|\(pair.second), letter-spacing \(pair.spacing)px"
      XCTAssertGreaterThan(pair.withoutKerning - pair.chromium, 1, "SETUP: \(name) has kerning")
      let whole = try drawn([pair.first + pair.second], pair.spacing)
      XCTAssertEqual(whole.box, pair.chromium, accuracy: 0.5, "SETUP: \(name) in one color")
      let parts = try drawn([pair.first, pair.second], pair.spacing)
      XCTAssertEqual(parts.box, pair.chromium, accuracy: 0.5, "\(name) in two colors")
    }
  }

  /// The first and the last column with ink. One more or less is the smoothing of an edge.
  func testTheLettersStandWhereTheyStandInOneColor() throws {
    for pair in pairs {
      let name = "\(pair.first)|\(pair.second), letter-spacing \(pair.spacing)px"
      let whole = try drawn([pair.first + pair.second], pair.spacing)
      let parts = try drawn([pair.first, pair.second], pair.spacing)
      XCTAssertEqual(parts.ink.lowerBound, whole.ink.lowerBound, accuracy: 1, "\(name): left end")
      XCTAssertEqual(parts.ink.upperBound, whole.ink.upperBound, accuracy: 1, "\(name): right end")
    }
  }

  /// The width of the box in points, and the device columns from the first to the last with ink. The second part is red.
  private func drawn(_ parts: [String], _ spacing: Int) throws -> (box: CGFloat, ink: ClosedRange<Int>) {
    // Smaller than a window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = """
      .p { position: absolute; font-family: Arial; font-size: 44px; line-height: 76px; color: #111111;
        letter-spacing: \(spacing)px }
      .b { color: #cc0000 }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    if parts.count == 1 {
      bake_native_node_set_text(paragraph, parts[0], parts[0].utf8.count)
    } else {
      for (i, text) in parts.enumerated() {
        let part = try XCTUnwrap(bake_native_node_create(doc, 1))
        let name = i == 1 ? "b" : ""
        bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
        bake_native_node_set_text(part, text, text.utf8.count)
        bake_native_node_insert(paragraph, part, nil)
      }
    }
    _ = bake_native_doc_commit(doc, 300, 120)
    // As the root view does after a commit: it gives a label of one text its font family.
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    label.contentScaleFactor = CGFloat(scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = true
    let blank = try columns(of: label, format, withText: false)
    XCTAssertEqual(blank, [], "SETUP: a picture without the text is white to its edges")
    let ink = try columns(of: label, format, withText: true)
    return (label.bounds.width, try XCTUnwrap(ink.first)...(try XCTUnwrap(ink.last)))
  }

  /// The device columns with ink.
  private func columns(of label: BakeText, _ format: UIGraphicsImageRendererFormat, withText: Bool) throws -> [Int] {
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
      UIColor.white.setFill()
      // A width that is no whole number of device pixels gets one more column.
      context.fill(label.bounds.insetBy(dx: -1, dy: -1))
      if withText { label.drawText(in: label.bounds) }
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    // Dark and red ink both have little green.
    return (0..<width).filter { x in (0..<height).contains { bytes[($0 * width + x) * 4 + 1] < 128 } }
  }
}
#endif
