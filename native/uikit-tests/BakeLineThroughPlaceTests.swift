#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Where a line-through of a 40 px text is painted, read from the pixels (#442).
/// Chromium 159 confirmed the rule of the expected numbers in 114 of 114 lines (docs/design/text-line-through.md).
@MainActor
final class BakeLineThroughPlaceTests: XCTestCase {
  private let size = CGSize(width: 200, height: 50)

  /// Whether a pixel is dark: columns and rows in device pixels.
  private struct Picture {
    let width: Int
    let height: Int
    let bytes: [UInt8]
    func dark(_ x: Int, _ y: Int) -> Bool { bytes[(y * width + x) * 4] < 128 }
  }

  private func picture(decoration: UInt8, cut: Bool) throws -> (picture: Picture, scale: Int, ascent: CGFloat) {
    let label = BakeText(frame: CGRect(origin: .zero, size: size))
    var meta = bake_text_meta()
    meta.font_size = 40
    meta.weight = 400
    meta.line_height = 50
    meta.argb = 0xff00_0000
    meta.text_decoration = decoration
    if cut {
      meta.max_lines = 1
      meta.text_overflow = 1
    }
    label.applyText("H\u{a0}\u{a0}\u{a0}H" + (cut ? " and more than there is room for" : ""), meta: meta)
    XCTAssertEqual(label.clampedPrefix != nil, cut, "whether the text ends in an ellipsis")
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(label.textScale)
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      UIColor.white.setFill()
      renderer.fill(CGRect(origin: .zero, size: size))
      label.draw(label.bounds)
      if let overlay = label.overflowTextView {
        renderer.cgContext.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
        overlay.draw(overlay.bounds)
      }
    }
    let source = try XCTUnwrap(image.cgImage)
    var bytes = [UInt8](repeating: 0, count: source.width * source.height * 4)
    let copy = try XCTUnwrap(CGContext(
      data: &bytes, width: source.width, height: source.height, bitsPerComponent: 8, bytesPerRow: source.width * 4,
      space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    copy.draw(source, in: CGRect(x: 0, y: 0, width: source.width, height: source.height))
    // The one that placed the baseline. UIKit's own number for the system font is another one.
    let font = try XCTUnwrap(label.font) as CTFont
    let ascent = CGFloat(BakeTextMeasure.metrics(font, scale: label.textScale).ascent)
    return (Picture(width: source.width, height: source.height, bytes: bytes), Int(label.textScale), ascent)
  }

  func testALineThroughIsWhereChromiumPutsIt() throws { try check(cut: false) }

  func testALineThroughOfACutTextIsWhereChromiumPutsIt() throws { try check(cut: true) }

  private func check(cut: Bool) throws {
    let (plain, scale, ascent) = try picture(decoration: 0, cut: cut)
    let letter = (0..<plain.height).last { y in (0..<30 * scale).contains { plain.dark($0, y) } }
    let baseline = CGFloat(try XCTUnwrap(letter, "the text was not drawn") + 1) / CGFloat(scale)
    // The middle of the gap in "H   H", clear of both letters.
    let gap = 45 * scale
    XCTAssertFalse((0..<plain.height).contains { plain.dark(gap, $0) }, "the gap has ink without a line")

    let struck = try picture(decoration: 2, cut: cut).picture
    let rows = (0..<struck.height).filter { struck.dark(gap, $0) }
    let first = try XCTUnwrap(rows.first, "no line was drawn"), last = try XCTUnwrap(rows.last)

    let thickness: CGFloat = 40 / 10
    let top = floor((baseline - ascent).rounded() + 2 * ascent / 3 - thickness / 2 + 0.5)
    let seen = "baseline \(baseline), ascent \(ascent), scale \(scale)"
    XCTAssertEqual(CGFloat(first) / CGFloat(scale), top, accuracy: 0.01, "top (\(seen))")
    XCTAssertEqual(CGFloat(last - first + 1) / CGFloat(scale), thickness, accuracy: 0.01, "thickness (\(seen))")
  }
}
#endif
