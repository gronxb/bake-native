import CoreGraphics
import XCTest
@testable import BakeNativeKit

final class BakeHitTestLogicTests: XCTestCase {
  func testPartitionFrontToBackSeparatesNonNegativeAndNegativeWithReverseDomTies() {
    let empty = BakeHitTestLogic.partitionFrontToBack(zPositions: [])
    XCTAssertEqual(empty, .init(nonNegative: [], negative: []))

    // DOM: [front(0), behindRange(-1), topBadge(2), midOverlay(0), deepNeg(-5)]
    let order = BakeHitTestLogic.partitionFrontToBack(zPositions: [0, -1, 2, 0, -5])
    XCTAssertEqual(order.nonNegative, [2, 3, 0])
    XCTAssertEqual(order.negative, [1, 4])
    XCTAssertEqual(BakeHitTestLogic.orderFrontToBack(zPositions: [0, -1, 2, 0, -5]), [2, 3, 0, 1, 4])
  }

  func testPartitionFrontToBackBreaksEqualNegativeZTiesInReverseDomOrder() {
    let order = BakeHitTestLogic.partitionFrontToBack(zPositions: [-1, -2, -1])
    XCTAssertEqual(order.nonNegative, [])
    XCTAssertEqual(order.negative, [2, 0, 1])
    XCTAssertEqual(BakeHitTestLogic.orderFrontToBack(zPositions: [-1, -2, -1]), [2, 0, 1])
  }
}
