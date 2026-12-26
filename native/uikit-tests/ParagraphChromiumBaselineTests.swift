#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A text with a word in another color stands as high in its line as in Chromium (#1097). CSS puts half of the space
/// that `line-height` adds above the letters and half below; `UILabel` puts all of it above.
///
/// Chromium 159.0.8154.6 drew this page, with `BakeParitySans-Regular.ttf` beside it:
///
///     <!doctype html><meta charset="utf-8"><style>@font-face{font-family:Probe;src:url(BakeParitySans-Regular.ttf)}
///     body{margin:0;background:#fff}.p{font:20px/32px Probe;color:#111111;position:absolute;left:8px;top:70px;white-space:pre}
///     .b{color:#cc0000}</style><div class="p">before <span class="b">word</span> after</div>
///
///     chrome-headless-shell --headless=new --hide-scrollbars --no-first-run --user-data-dir=<dir> --force-device-scale-factor=<2 or 3>
///       --window-size=400,500 --virtual-time-budget=3000 --screenshot=<file> file://<dir>/baseline.html
///
/// The dark ink (r, g and b below 61) and the red ink both end 49 device rows below the top of the line at scale 2, and
/// 74 at scale 3: 24.5 and 24.67 px.
@MainActor
final class ParagraphChromiumBaselineTests: XCTestCase {
  func testAColoredWordStandsWhereChromiumPutsIt() throws {
    for (scale, foot) in [(2, 49), (3, 74)] {
      let (dark, red) = try feet(scale: scale)
      // One device row: Core Text and Skia smooth the edge of a letter differently. UILabel was about five points off.
      XCTAssertEqual(try XCTUnwrap(dark, "SETUP: dark ink"), foot, accuracy: 1, "dark ink, scale \(scale)")
      XCTAssertEqual(try XCTUnwrap(red, "SETUP: red ink"), foot, accuracy: 1, "red ink, scale \(scale)")
    }
  }

  /// The device rows from the top of the line to the end of the dark and of the red ink.
  private func feet(scale: Int) throws -> (dark: Int?, red: Int?) {
    BakeBundleFonts.use(try loadFontManifest([("Probe", "400")]))
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }
    // Smaller than a window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 120))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = ".p { font-family: Probe; font-size: 20px; line-height: 32px; color: #111111 } .b { color: #cc0000 }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    for (text, name) in [("before ", ""), ("word", "b"), (" after", "")] {
      let part = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    _ = bake_native_doc_commit(doc, 240, 120)

    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    XCTAssertEqual(label.bounds.height, 32, accuracy: 0.01, "SETUP: one line")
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
    func foot(_ isInk: (UInt8, UInt8, UInt8) -> Bool) -> Int? {
      (0..<height).last { row in
        (0..<width).contains { column in
          let at = (row * width + column) * 4
          return isInk(bytes[at], bytes[at + 1], bytes[at + 2])
        }
      }.map { $0 + 1 }
    }
    return (foot { $0 < 61 && $1 < 61 && $2 < 61 }, foot { $0 > 150 && $1 < 61 && $2 < 61 })
  }
}
#endif
