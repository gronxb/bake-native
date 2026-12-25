import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit

/// How many rows a far scroll binds. UIKit moves the offset in steps, and a late frame makes a large one.
/// Package tests run no UIKit animation, so this makes the largest step there is.
final class BakeListFarScrollTests: XCTestCase {
  @MainActor
  func testAStepOverAllRowsBindsOnlyTheRowsItArrivesAt() {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 40, y: 120, width: 300, height: 200)
    for _ in 0..<12 { list.registerSlot(UIView(), at: -1) }
    var binds: [Int] = []
    list.setBindHandlers(onBind: { _, row in binds.append(row) }, onUnbind: nil)
    list.setListConfig(itemCount: 1040, itemHeight: 50)
    list.layoutIfNeeded()
    XCTAssertFalse(binds.isEmpty, "SETUP: the first rows are bound")

    binds.removeAll()
    list.setContentOffset(CGPoint(x: 0, y: 1040 * 50 - 200), animated: false)
    list.layoutIfNeeded()
    XCTAssertTrue(binds.contains(1039))
    XCTAssertLessThanOrEqual(binds.count, 17, "bound \(binds.count) rows: \(binds.prefix(20))")
  }
}
#endif
