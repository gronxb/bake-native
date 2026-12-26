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

  /// One view with class `p` in a page.
  private func page(_ css: String) throws -> Pixels {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let outer = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_set_attr(outer, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), outer, nil)
    _ = bake_native_doc_commit(doc, 320, 480)
    return try render(bakeMountedView(try XCTUnwrap(bake_native_node_view(outer))))
  }

  func testAViewWithFourDifferentSidesShowsEachOne() throws {
    let pixels = try page("""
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
    let pixels = try page(".p { width: 100px; height: 40px; background-image: linear-gradient(90deg, #ff0000, #0000ff) }")
    XCTAssertTrue(pixels.shows(0xff0000, 2, 20), "start \(pixels[2, 20])")
    XCTAssertTrue(pixels.shows(0x0000ff, 97, 20), "end \(pixels[97, 20])")
  }
}
#endif
