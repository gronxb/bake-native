#if canImport(UIKit)
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// CSS `font-size` is exact. The size of a font must not depend on which sizes were used before it.
final class FontSizeCacheTests: XCTestCase {
  @MainActor override func setUp() async throws {
    BakeFontRegistry.setDefaultFamily(nil)
  }

  @MainActor override func tearDown() async throws {
    BakeFontRegistry.setDefaultFamily(nil)
  }

  private static let near: [CGFloat] = [16.125, 16.2, 16.25, 16.3]

  @MainActor func testEachSizeIsExactInAnyOrder() {
    for sizes in [Self.near, Self.near.reversed()] {
      BakeFontRegistry.setDefaultFamily(nil)
      for size in sizes {
        XCTAssertEqual(bakeFont(size: size, weight: 400).pointSize, size, accuracy: 0.001, "order \(sizes)")
      }
    }
  }

  @MainActor func testMeasuringAttributesKeepTheirSize() {
    for sizes in [Self.near, Self.near.reversed()] {
      BakeFontRegistry.setDefaultFamily(nil)
      for size in sizes {
        let (font, attributes) = bakeCTFontAttrs(size: size, weight: 400)
        XCTAssertEqual(font.pointSize, size, accuracy: 0.001, "order \(sizes)")
        let measured = (attributes as NSDictionary)[kCTFontAttributeName as String] as! CTFont
        XCTAssertEqual(CTFontGetSize(measured), size, accuracy: 0.001, "order \(sizes)")
      }
    }
  }

  /// Calibration: the cache still works, and sizes a quarter point apart were always separate.
  @MainActor func testTheSameSizeIsTheSameFont() {
    XCTAssertTrue(bakeFont(size: 16.25, weight: 400) === bakeFont(size: 16.25, weight: 400))
    XCTAssertEqual(bakeFont(size: 16.5, weight: 400).pointSize, 16.5)
    XCTAssertEqual(bakeFont(size: 16.75, weight: 400).pointSize, 16.75)
  }
}
#endif
