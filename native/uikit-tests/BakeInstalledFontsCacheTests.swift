#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

@MainActor
final class BakeInstalledFontsCacheTests: XCTestCase {
  func testTheCoreIsAskedOncePerStyle() throws {
    var fonts = BakeInstalledFonts()
    for size in [16, 16, 24] as [CGFloat] {
      for weight in [400, 700] as [UInt16] {
        let font = try XCTUnwrap(fonts.font("Times New Roman", size: size, weight: weight, italic: false))
        XCTAssertEqual(CTFontGetSize(font), size)
      }
    }
    XCTAssertEqual(fonts.questions, 2)
  }
}
#endif
