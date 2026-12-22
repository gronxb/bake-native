#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

@MainActor
final class SnappedMultilineTests: XCTestCase {
  // Only the last word of line two can put ink in the rightmost eighth.
  // Scan both lines to stay independent of the bitmap's vertical orientation.
  private func hasFinalWord(_ label: BakeText, scale: CGFloat) throws -> Bool {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { _ in
      label.draw(label.bounds)
    }
    let cg = try XCTUnwrap(image.cgImage)
    let width = cg.width
    let height = cg.height
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    for y in 0..<height {
      for x in (width * 7 / 8)..<width where gray[y * width + x] < 160 { return true }
    }
    return false
  }

  func testForcedBreakSurvivesSnappingTheTwoEdgesOfAnExactFit() throws {
    let longest = "after a forced break"
    for scale: CGFloat in [2, 3] {
      // Choose a real font advance with a fractional device pixel on this OS.
      // A font update must not silently remove the shrinking-edge case.
      let label = BakeText(frame: CGRect(x: 0, y: 0, width: 240, height: 48))
      label.contentScaleFactor = scale
      var advance: CGFloat = 0
      for step in 0..<32 {
        label.applyTextForTesting("wraps\n" + longest, fontSize: 16 + Float(step) / 32, lineHeight: 24)
        let font = try XCTUnwrap(label.font)
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: longest, attributes: [.font: font]))
        advance = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) * scale
        if (0.4...0.9).contains(advance - floor(advance)) { break }
      }
      XCTAssertTrue((0.4...0.9).contains(advance - floor(advance)))
      func render(_ x: CGFloat, pixels: CGFloat) throws -> Bool {
        label.frame = CGRect(x: x, y: 0, width: pixels / scale, height: 48)
        return try hasFinalWord(label, scale: scale)
      }
      XCTAssertTrue(try render(0, pixels: ceil(advance)))
      XCTAssertFalse(try render(0, pixels: floor(advance) - 20 * scale))
      var shrank = false
      for x: CGFloat in [101.878, 101.125, 101.375, 101 + 0.51 / scale, 101 + 0.49 / scale] {
        let left = (x * scale).rounded()
        let right = (x * scale + advance).rounded()
        shrank = shrank || right - left < advance
        XCTAssertTrue(try render(left / scale, pixels: right - left),
                      "Missing break at x=\(x), scale=\(scale), advance=\(advance), width=\(right - left)")
      }
      XCTAssertTrue(shrank)
    }
  }
}
#endif
