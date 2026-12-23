#if canImport(UIKit)
@testable import BakeNativeKit
import SwiftUI
import UIKit
import XCTest

/// The control of `RootFontsLifetimeTests`: the same steps, but the test holds the fonts of every root.
extension RootFontsLifetimeTests {
  func testCloseWhileDrawingFontsHeld() throws {
    var held: [BakeBundleFonts] = []
    try stress(deleteFiles: true) { held.append(BakeBundleFontsTable.shared.open($0)) }
    XCTAssertFalse(held.isEmpty)
  }
}
#endif
