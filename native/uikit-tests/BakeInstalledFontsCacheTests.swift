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

  /// An app can make names as it runs. Only the last ones are kept, and a name that is asked again costs nothing.
  func testTheNamesOfNoFontDoNotAddUp() {
    var fonts = BakeInstalledFonts()
    var most = 0
    for number in 0..<500 {
      XCTAssertFalse(fonts.isOfTheApp("No Such Font \(number)"))
      most = max(most, fonts.knownNames)
    }
    XCTAssertLessThanOrEqual(most, 64)
    let before = fonts.knownNames
    XCTAssertFalse(fonts.isOfTheApp("No Such Font 499"))
    XCTAssertGreaterThan(before, 0)
    XCTAssertEqual(fonts.knownNames, before)
  }
}
#endif
