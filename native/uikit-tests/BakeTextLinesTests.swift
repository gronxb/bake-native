@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import XCTest
#if canImport(UIKit)
import UIKit
#endif

final class BakeTextLinesTests: XCTestCase {
  @MainActor
  func testFontScaleContentAndLifetime() {
    let cache = BakeTextLines()
    func source(_ text: String, _ size: CGFloat) -> NSAttributedString {
      let font = CTFontCreateWithName("Helvetica" as CFString, size, nil)
      return NSAttributedString(string: text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
    }
    let value = source("office", 16)
    weak var first: BakeTextLines.Paragraph? = cache.paragraph(value, scale: 1)
    XCTAssertTrue(first === cache.paragraph(source("office", 16), scale: 1))
    XCTAssertFalse(first === cache.paragraph(value, scale: 2))
    XCTAssertFalse(first === cache.paragraph(source("office", 18), scale: 1))
    XCTAssertFalse(first === cache.paragraph(source("other", 16), scale: 1))
    XCTAssertEqual(cache.shapeCount, 4)
    cache.clear()
    XCTAssertNil(first)
  }

  #if canImport(UIKit)
  @MainActor
  func testMeasureOverflowAndDrawShareOneLine() {
    let host = BakeUIKitHost()
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 32))
    host.textScale = CGFloat(label.textScale)
    label.fonts = host.fonts
    let cache = host.fonts.current.lines
    cache.clear()
    defer { cache.clear() }
    let before = cache.shapeCount
    let text = "AV office"
    _ = host.measureDefaultFontText(text, fontSize: 16, weight: 400, italic: false, maxLines: 1, maxW: 200, fontVariantNumeric: 0)
    var meta = bake_text_meta()
    meta.font_size = 16
    meta.weight = 400
    meta.max_lines = 1
    meta.argb = 0xFF123456
    label.applyText(text, meta: meta)
    _ = UIGraphicsImageRenderer(size: label.bounds.size).image { renderer in
      XCTAssertTrue(label.drawCoreText(in: label.bounds, ctx: renderer.cgContext))
    }
    XCTAssertEqual(cache.shapeCount - before, 1)
  }
  #endif
}
