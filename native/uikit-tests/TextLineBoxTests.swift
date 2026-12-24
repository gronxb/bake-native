#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// CSS Inline 3: the first line starts at the top of the content box, however high the box is.
@MainActor
final class TextLineBoxTests: XCTestCase {
  func testOneLineStaysAtTheTopOfAStretchedBox() throws {
    for lineHeight: Float in [20, 0] {
      for direction: UInt8 in [0, 1] {
        let own = try inkRows("Hxg", height: 20, lineHeight: lineHeight, direction: direction)
        let stretched = try inkRows("Hxg", height: 60, lineHeight: lineHeight, direction: direction)
        XCTAssertEqual(stretched, own, "line height \(lineHeight), direction \(direction)")
      }
    }
  }

  func testTwoLinesStartAtTheTopOfAStretchedBox() throws {
    XCTAssertEqual(
      try inkRows("Hxg\nHxg", height: 80, lineHeight: 20), try inkRows("Hxg\nHxg", height: 40, lineHeight: 20)
    )
  }

  /// The first and the last pixel row with ink at 2x, from the top of the box. It draws what UIKit shows: the
  /// label inside its box, and the overlay that paints for it when a line is as high as the font (`normal`).
  private func inkRows(_ text: String, height: CGFloat, lineHeight: Float, direction: UInt8 = 0) throws -> [Int] {
    let scale: CGFloat = 2
    let label = BakeText(frame: .zero)
    label.contentScaleFactor = scale
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 14
    meta.weight = 400
    meta.line_height = lineHeight
    meta.direction = direction
    label.applyFrame(CGRect(x: 0, y: 0, width: 200, height: height))
    label.applyText(text, meta: meta)
    let lines = text.contains("\n") ? 2 : 1
    let frame = label.overflowTextView.map { "\($0.frame)" } ?? "none"
    print("LINE-BOX lines=\(lines) line-height=\(Int(lineHeight)) box=\(Int(height)) direction=\(direction) "
      + "overlay=\(label.overflowTextView != nil) frame=\(frame)")

    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    // Room above and below the box, so that ink outside it counts too.
    let margin: CGFloat = 10
    let size = CGSize(width: label.bounds.width, height: height + 2 * margin)
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let context = renderer.cgContext
      context.translateBy(x: 0, y: margin)
      context.saveGState()
      context.clip(to: label.bounds)
      label.draw(label.bounds)
      context.restoreGState()
      if let overlay = label.overflowTextView {
        context.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
        context.clip(to: overlay.bounds)
        overlay.draw(overlay.bounds)
      }
    }
    let cg = try XCTUnwrap(image.cgImage)
    let (w, h) = (cg.width, cg.height)
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    let context = try XCTUnwrap(CGContext(
      data: &rgba, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    let rows = (0..<h).filter { y in (0..<w).contains { rgba[(y * w + $0) * 4 + 3] > 40 } }
    let top = Int(margin * scale)
    return [try XCTUnwrap(rows.first, "no ink") - top, try XCTUnwrap(rows.last) - top]
  }
}
#endif
