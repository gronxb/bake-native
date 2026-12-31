#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreGraphics
import UIKit
import XCTest

private let top: UInt32 = 0xffff_0000
private let right: UInt32 = 0xff00_ff00
private let bottom: UInt32 = 0xff00_00ff
private let left: UInt32 = 0xffff_00ff
private let inside: UInt32 = 0xffff_ff00

/// A rounded border with a color per side, in pixels. It is thicker in its corners than at the corner of
/// the padding box, and each side paints its part of that up to the inner curve.
@MainActor
final class BakeBorderJoinsTests: XCTestCase {
  private typealias Pixel = (x: Int, y: Int, argb: UInt32)

  /// One box of 100 x 60 as the core writes it.
  private struct Border {
    let widths: [Float]
    let radii: [Float]
    let joins: [Float]

    /// 10 px on every side, radius 30: the inner curve is a circle of 20, met 20 - 20 / sqrt(2) further in.
    static let equal = Border(
      widths: [10, 10, 10, 10], radii: [30, 30, 30, 30], joins: [Float](repeating: 5.858, count: 8))
    /// The first piece of a broken line: no right side, whose edge the top and the bottom share.
    static let cut = Border(
      widths: [10, 0, 10, 10], radii: [30, 0, 0, 30], joins: [5.858, 5.858, 0, 20, 0, 20, 5.858, 5.858])

    private var sides: [UInt32] {
      [top, right, bottom, left] + widths.map(\.bitPattern)
    }

    private func item(_ tag: UInt32, _ flags: UInt32, _ payload: [UInt32]) -> [UInt32] {
      [tag, flags, 0, 0, 0, 0, Float(100).bitPattern, Float(60).bitPattern] + payload
    }

    /// As a box in a text.
    var inline: [UInt32] {
      let units = widths.map { UInt32($0 * 64) }
      return item(11, (255 << 8) | (0xf << 4) | (1 << 18),
                  [inside, top] + radii.map(\.bitPattern)
                    + [units[0] | (units[2] << 16), units[1] | (units[3] << 16)])
        + item(13, 0, sides) + item(14, 0, joins.map(\.bitPattern))
    }

    /// As the border of the view itself.
    var block: [UInt32] {
      let near = [widths[3], widths[0], widths[1], widths[0], widths[1], widths[2], widths[3], widths[2]]
      let contour = near.enumerated().map { max(0, radii[$0.offset / 2] - $0.element).bitPattern }
      return item(3, 0, radii.flatMap { [$0.bitPattern, $0.bitPattern] })
        + item(1, 4 | (0xf0 << 8), [inside, 0, 0, 0, 0, 0, 0, Float(10).bitPattern])
        + item(2, 0, sides) + item(9, 0, contour) + item(14, 0, joins.map(\.bitPattern))
    }
  }

  private func check(_ view: UIView, _ expected: [Pixel], line: UInt = #line) throws {
    view.layoutIfNeeded()
    let context = try XCTUnwrap(CGContext(
      data: nil, width: 100, height: 60, bitsPerComponent: 8, bytesPerRow: 400,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.translateBy(x: 0, y: 60)
    context.scaleBy(x: 1, y: -1)
    view.layer.render(in: context)
    let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    for (x, y, argb) in expected {
      let at = (y * 100 + x) * 4
      let got = UInt32(pixels[at + 3]) << 24 | UInt32(pixels[at]) << 16 | UInt32(pixels[at + 1]) << 8 | UInt32(pixels[at + 2])
      XCTAssertEqual(String(got, radix: 16), String(argb, radix: 16), "pixel \(x), \(y)", line: line)
    }
  }

  // In each corner one pixel on both sides of the join, all beyond the corner of the padding box (10, 10).
  private let leftCorners: [Pixel] = [
    (14, 12, top), (12, 14, left), (14, 47, bottom), (12, 45, left),
    // Controls: the straight sides, and the inside of the curve.
    (50, 5, top), (5, 30, left), (50, 55, bottom), (19, 19, inside), (19, 40, inside),
  ]
  private let rightCorners: [Pixel] = [
    (85, 12, top), (87, 14, right), (85, 47, bottom), (87, 45, right), (95, 30, right),
  ]
  private let cutEdge: [Pixel] = [(98, 5, top), (98, 55, bottom), (98, 30, inside)]

  private func label(_ border: Border) throws -> BakeText {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 60))
    let boxes = try border.inline.withUnsafeBytes { try XCTUnwrap(BakePaintSpan($0, count: 3)).inlinePaint().boxes }
    XCTAssertEqual(boxes.count, 1)
    label.applyInlinePaint(boxes: boxes, fragments: [])
    return label
  }

  func testTheSidesOfAnInlineBoxReachTheInnerCurve() throws {
    try check(label(.equal), leftCorners + rightCorners)
  }

  func testTheSidesOfAPieceOfABrokenLineReachTheInnerCurve() throws {
    try check(label(.cut), leftCorners + cutEdge)
  }

  func testTheSidesOfAPlainBoxReachTheInnerCurve() throws {
    let services = BakeUIKitHost()
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 60))
    var properties = BakePaintProperties()
    properties.opacity = 1
    try Border.equal.block.withUnsafeBytes {
      let span = try XCTUnwrap(BakePaintSpan($0, count: 5))
      services.nativeHost.applyPaint(span, to: view, properties: properties, index: 0)
    }
    try check(view, leftCorners + rightCorners)
  }
}
#endif
