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

  func testReorderNegativeZContentSubviewsReturnsNilWhenNoReorderingNeeded() {
    let item: (CGFloat, Bool) -> BakeHitTestLogic.SubviewOrderItem = {
      BakeHitTestLogic.SubviewOrderItem(zPosition: $0, isDecoration: $1)
    }

    XCTAssertNil(BakeHitTestLogic.reorderNegativeZContentSubviews([]))
    XCTAssertNil(BakeHitTestLogic.reorderNegativeZContentSubviews([item(0, false)]))
    XCTAssertNil(BakeHitTestLogic.reorderNegativeZContentSubviews([item(-1001, true), item(0, false), item(2, false)]))
    // Non-negative content subviews stay in DOM order (e.g. sticky z=10 before body z=0).
    XCTAssertNil(BakeHitTestLogic.reorderNegativeZContentSubviews([item(-1001, true), item(10, false), item(0, false)]))
    // Negative-z content subviews already before first non-negative in ascending order (ties preserved).
    XCTAssertNil(
      BakeHitTestLogic.reorderNegativeZContentSubviews([
        item(-1001, true),
        item(-5, false),
        item(-1, false),
        item(-1, false),
        item(2, false),
        item(0, false),
      ])
    )
  }

  func testReorderNegativeZContentSubviewsMovesNegativeZBeforeNonNegativeAndKeepsDecorationsAtBack() {
    let item: (CGFloat, Bool) -> BakeHitTestLogic.SubviewOrderItem = {
      BakeHitTestLogic.SubviewOrderItem(zPosition: $0, isDecoration: $1)
    }

    // [front(z=2), behindSlider(z=-1)] -> [behindSlider, front]
    XCTAssertEqual(
      BakeHitTestLogic.reorderNegativeZContentSubviews([item(2, false), item(-1, false)]),
      [1, 0]
    )

    // Decorations stay at back; negative-z sorted ascending with DOM ties; non-negative kept in DOM order.
    let items = [
      item(-1001, true),  // 0: padding-box bg decoration
      item(-1000, true),  // 1: border-ring decoration
      item(10, false),    // 2: front positioned card (z=10)
      item(-1, false),    // 3: first negative-z sibling
      item(0, false),     // 4: regular flow sibling (DOM after 2)
      item(-5, false),    // 5: deeper negative-z sibling
      item(-1, false),    // 6: second z=-1 sibling (tie after 3)
    ]
    let order = BakeHitTestLogic.reorderNegativeZContentSubviews(items)
    XCTAssertEqual(order, [0, 1, 5, 3, 6, 2, 4])

    // Applying the reorder once makes a second pass a nil no-op.
    let reordered = order!.map { items[$0] }
    XCTAssertNil(BakeHitTestLogic.reorderNegativeZContentSubviews(reordered))
  }

  func testReorderNegativeZContentSubviewsSortsOutOfOrderNegativeZOnlyContainers() {
    let item: (CGFloat, Bool) -> BakeHitTestLogic.SubviewOrderItem = {
      BakeHitTestLogic.SubviewOrderItem(zPosition: $0, isDecoration: $1)
    }
    let order = BakeHitTestLogic.reorderNegativeZContentSubviews([
      item(-1001, true),
      item(-1, false),
      item(-3, false),
      item(-2, false),
    ])
    XCTAssertEqual(order, [0, 2, 3, 1])
  }
}
