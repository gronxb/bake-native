@testable import BakeNativeKit
import CoreGraphics
import Foundation
import XCTest

final class BakeDecorationLogicTests: XCTestCase {
  func testClampedViewOpacityAndDisabledLayerActionKeysSuppressImplicitOpacityFlashes() {
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(0.0), 0.0, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(0.5), 0.5, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(1.0), 1.0, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(-0.2), 0.0, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(1.4), 1.0, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(.nan), 1.0, accuracy: 1e-6)
    XCTAssertEqual(BakeDecorationLogic.clampedViewOpacity(.infinity), 1.0, accuracy: 1e-6)

    let keys = Set(BakeDecorationLogic.disabledLayerActionKeys)
    for required in ["opacity", "hidden", "contents", "transform", "bounds", "position"] {
      XCTAssertTrue(keys.contains(required), "disabledLayerActionKeys must suppress implicit action for \(required)")
    }
  }
}
