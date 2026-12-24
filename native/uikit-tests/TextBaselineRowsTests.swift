#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Chromium adds the exact top of the box, the lines above and the ascent, and Skia rounds the sum once to a
/// device pixel, a half towards the bottom of the screen (`SkFont::setBaselineSnap`). Each test measures where
/// the feet of an "H" are drawn.
@MainActor
final class TextBaselineRowsTests: XCTestCase {
  /// The tops are on the 1/64 px grid the core keeps. At 3x they are 0.375, 0.516, 0.75 and 0.938 of a device pixel.
  private static let tops = [10.125, 10.171875, 10.25, 10.3125]

  func testTheFirstLineOfAMountedTextIsOnADevicePixel() throws {
    try checkMountedText(lines: 0..<1)
  }

  func testTheLaterLinesOfAMountedTextAreOnADevicePixel() throws {
    try checkMountedText(lines: 1..<3)
  }

  /// The insets the core sends for a snapped frame, written by hand, so that each scale runs on each device.
  func testEachLineIsRoundedOnceAtTwoAndThreePixelsPerPoint() throws {
    for scale in [2.0, 3.0] {
      // Half a device pixel more than a whole number in each line.
      let lineHeight = 30 + 0.5 / scale
      func draw(_ fraction: Double) throws -> [Double] {
        let label = BakeText(frame: .zero)
        label.contentScaleFactor = CGFloat(scale)
        var meta = bake_text_meta()
        meta.argb = 0xFF00_0000
        meta.font_size = 20
        meta.weight = 700
        meta.line_height = Float(lineHeight)
        meta.inset_top = Float(fraction / scale)
        label.applyFrame(CGRect(x: 0, y: 0, width: 100, height: 100))
        label.applyText("H\nH\nH", meta: meta)
        XCTAssertEqual(label.textScale, scale)
        return try baselines(label, scale: scale)
      }
      let first = try XCTUnwrap(try draw(0).first)
      XCTAssertEqual(first, first.rounded(), accuracy: 0.02, "the control is on a device pixel")
      for step in [-32.0, -21, -1, 1, 21, 31] {
        let fraction = step / 64
        let drawn = try draw(fraction)
        XCTAssertEqual(drawn.count, 3)
        for (line, baseline) in drawn.enumerated() {
          let want = (fraction + Double(line) * lineHeight * scale + 0.5 + 1e-3).rounded(.down) + first
          XCTAssertEqual(baseline, want, accuracy: 0.05, "\(scale)x, the box \(fraction) px off, line \(line + 1)")
        }
      }
    }
  }

  /// The same rule for the pieces that the core placed.
  func testAPlacedPieceIsOnADevicePixel() throws {
    for scale in [2.0, 3.0] {
      for (offset, want) in [(-0.5, 0.0), (-0.25, 0), (0.25, 0), (0.484375, 0), (0.5, 1), (0.75, 1)] {
        let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
        label.contentScaleFactor = CGFloat(scale)
        let baseline = 24 + offset / scale
        label.applyInlinePaint(boxes: [], fragments: [
          BakeInlineTextFragment(
            rect: CGRect(x: 0, y: 4, width: 20, height: 24), runIndex: 0, rtl: false, isEllipsis: false,
            baseline: Float(baseline), ascent: 18, descent: 5, utf16Start: 0, utf16End: 1, line: 0
          ),
        ])
        label.applyInlineRuns([
          BakeInlineRun(
            text: "H", fontFamily: "", argb: 0xFF00_0000, fontSize: 20, weight: 700, italic: false,
            textDecoration: 0, letterSpacing: 0, lineHeight: 26
          ),
        ])
        let drawn = try baselines(label, scale: scale)
        XCTAssertEqual(drawn.count, 1)
        XCTAssertEqual(drawn[0], 24 * scale + want, accuracy: 0.05, "\(scale)x, the baseline \(offset) px off")
      }
    }
  }

  /// A text in a root that starts between two pixels of the window. The rows count from the top of the root.
  private func checkMountedText(lines: Range<Int>) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200.3, width: 200, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    let text = "H\nH\nH"
    bake_native_node_set_text(node, text, text.utf8.count)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let scale = Double(window.screen.scale)
    let lineHeight = 30.5

    func draw(top: Double) throws -> [Double] {
      let css = """
        body { margin: 0 }
        bake-text {
          position: absolute; left: 0; top: \(top)px; width: 100px; color: #000;
          font-family: system-ui; font-size: 20px; font-weight: 700; line-height: \(lineHeight)px;
          white-space: pre-line;
        }
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      _ = bake_native_doc_commit(doc, 200, 200)
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
      let frame = (Double(label.convert(label.bounds, to: root).minY) * scale).rounded()
      return try baselines(label, scale: scale).map { $0 + frame }
    }

    let first = try XCTUnwrap(try draw(top: 0).first)
    XCTAssertEqual(first, first.rounded(), accuracy: 0.02, "the control is on a device pixel")
    for top in Self.tops {
      let drawn = try draw(top: top)
      XCTAssertEqual(drawn.count, 3)
      for line in lines {
        let want = ((top + Double(line) * lineHeight) * scale + 0.5 + 1e-3).rounded(.down) + first
        XCTAssertEqual(drawn[line], want, accuracy: 0.05, "\(scale)x, top \(top), line \(line + 1)")
      }
    }
  }

  /// The baseline of each line in device pixels from the top of the label. The feet of an "H" end on it, and the
  /// alpha of their last row is the part of that row they cover.
  private func baselines(_ label: BakeText, scale: Double) throws -> [Double] {
    XCTAssertNil(label.overflowTextView, "the label draws its text itself")
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = false
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { _ in
      label.draw(label.bounds)
    }
    let cg = try XCTUnwrap(image.cgImage)
    let (w, h) = (cg.width, cg.height)
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    let context = try XCTUnwrap(CGContext(
      data: &rgba, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    let ink: [Double] = (0..<h).map { y in
      var strongest: UInt8 = 0
      for x in 0..<w { strongest = max(strongest, rgba[(y * w + x) * 4 + 3]) }
      return Double(strongest) / 255
    }
    var found: [Double] = []
    for y in 0..<h where ink[y] > 0.02 && (y + 1 == h || ink[y + 1] <= 0.02) {
      found.append(Double(y) + ink[y])
    }
    return found
  }
}
#endif
