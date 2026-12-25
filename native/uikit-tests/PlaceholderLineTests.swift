#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A `line-height` smaller than the font's own line makes the content box of a field lower than the line UIKit lays out.
/// CSS draws the letters in full there, at their size, over the padding. The same field without vertical padding has
/// room for the whole line around the same middle, so its letters are the expected ones.
@available(iOS 17.0, *)
@MainActor
final class PlaceholderLineTests: XCTestCase {
  private static let size = CGSize(width: 240, height: 36)
  private static let scale: CGFloat = 3
  private static let letters = "Hgjpq"

  private struct Ink {
    var left = Int.max, top = Int.max, right = -1, bottom = -1
    var width: Int { right - left + 1 }
  }

  private func field(padding: Float, value: String) -> BakeTextInput {
    let field = BakeTextInput(frame: CGRect(origin: .zero, size: Self.size))
    var meta = bake_text_meta()
    meta.font_size = 16
    meta.weight = 400
    meta.argb = 0xFF00_0000
    (meta.inset_top, meta.inset_right, meta.inset_bottom, meta.inset_left) = (padding, 12, padding, 12)
    field.applyTextStyle(meta)
    field.applyPlaceholderColor(0xFF00_0000)
    field.applyControl(value: value, disabled: false, placeholderText: Self.letters)
    return field
  }

  private func ink(padding: Float, value: String, text category: UIContentSizeCategory) throws -> Ink {
    let window = UIWindow(frame: CGRect(origin: .zero, size: Self.size))
    window.backgroundColor = .white
    window.traitOverrides.preferredContentSizeCategory = category
    let field = field(padding: padding, value: value)
    window.addSubview(field)
    window.isHidden = false
    defer { window.isHidden = true }
    window.layoutIfNeeded()
    XCTAssertEqual(field.traitCollection.preferredContentSizeCategory, category, "SETUP: the text size")
    XCTAssertEqual(field.font?.pointSize, 16, "SETUP: the font size")

    let width = Int(Self.size.width * Self.scale), height = Int(Self.size.height * Self.scale)
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    try pixels.withUnsafeMutableBytes { bytes in
      let context = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ))
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: Self.scale, y: -Self.scale)
      window.layer.render(in: context)
    }
    var ink = Ink()
    for y in 0..<height {
      for x in 0..<width where pixels[(y * width + x) * 4] < 128 {
        ink.left = min(ink.left, x)
        ink.right = max(ink.right, x)
        ink.top = min(ink.top, y)
        ink.bottom = max(ink.bottom, y)
      }
    }
    XCTAssertGreaterThan(ink.right, 0, "SETUP: letters are drawn")
    return ink
  }

  private func check(value: String, _ category: UIContentSizeCategory) throws {
    let line = try XCTUnwrap(field(padding: 0, value: value).font).lineHeight
    XCTAssertGreaterThan(line, 12, "SETUP: the line is taller than the content box of 12 px")
    XCTAssertLessThan(line, Self.size.height, "SETUP: the line has room without padding")
    let whole = try ink(padding: 0, value: value, text: category)
    let low = try ink(padding: 12, value: value, text: category)
    XCTAssertEqual(low.width, whole.width, accuracy: 1, "the letters keep their size")
    XCTAssertEqual(low.top, whole.top, accuracy: 1, "the top of the letters")
    XCTAssertEqual(low.bottom, whole.bottom, accuracy: 1, "the bottom of the letters")
  }

  func testAPlaceholderTallerThanItsContentBoxIsDrawnInFull() throws {
    try check(value: "", .large)
  }

  func testAPlaceholderTallerThanItsContentBoxKeepsItsSizeInLargeText() throws {
    try check(value: "", .accessibilityLarge)
  }

  func testAValueTallerThanItsContentBoxIsDrawnInFull() throws {
    try check(value: Self.letters, .large)
  }

  func testAValueTallerThanItsContentBoxKeepsItsSizeInLargeText() throws {
    try check(value: Self.letters, .accessibilityLarge)
  }
}
#endif
