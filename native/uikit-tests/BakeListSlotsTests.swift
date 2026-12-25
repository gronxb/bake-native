import XCTest
@testable import BakeNativeKit

final class BakeListSlotsTests: XCTestCase {
  private final class Slot {}

  func testBakedSlotsKeepTheirIndicesUntilRecyclingStarts() {
    var pool = BakeListSlots<Slot>()
    pool.beginAdoption()
    let slots = (0..<4).map { _ in Slot() }
    for (i, slot) in slots.enumerated() { pool.insert(slot, at: i) }
    for row in [3, 0, 2, 1, 0] { XCTAssertTrue(pool.take(for: row) === slots[row]) }
    XCTAssertNil(pool.take(for: 4))
    pool.finishAdoption { $0 === slots[0] || $0 === slots[3] }
    XCTAssertTrue(pool.take(for: 73) === slots[1])
    pool.finishAdoption { _ in false }
    XCTAssertTrue(pool.take(for: 74) === slots[2])
    XCTAssertNil(pool.take(for: 75))
  }

  func testRegistrationKeepsIndicesAndFreeSlotsInSync() {
    var pool = BakeListSlots<Slot>()
    let a = Slot(), b = Slot(), c = Slot()
    pool.insert(a, at: -1)
    pool.insert(c, at: 1)
    pool.insert(b, at: 1)
    pool.insert(c, at: 0)
    XCTAssertEqual(pool.index(of: c), 2)
    pool.remove(b)
    XCTAssertNil(pool.index(of: b))
    XCTAssertEqual(pool.index(of: c), 1)
    XCTAssertTrue(pool.take(for: 0) === a)
    XCTAssertTrue(pool.take(for: 1) === c)
    XCTAssertNil(pool.take(for: 2))
  }

  func testASlotHasTheRowThatJavaScriptLastHeardOf() {
    var pool = BakeListSlots<Slot>()
    let slots = (0..<3).map { _ in Slot() }
    for slot in slots { pool.insert(slot, at: -1) }
    XCTAssertTrue(pool.hasRow(1, in: slots[1]), "made with the row of its own number")
    XCTAssertFalse(pool.hasRow(35, in: slots[1]), "a list that opens at its end")
    pool.tell(slots[1], row: 35)
    XCTAssertTrue(pool.hasRow(35, in: slots[1]), "the same row comes back")
    XCTAssertFalse(pool.hasRow(1, in: slots[1]))
    pool.dropRows(from: 36)
    XCTAssertTrue(pool.hasRow(35, in: slots[1]))
    pool.dropRows(from: 35)
    XCTAssertTrue(pool.hasRow(1, in: slots[1]), "its row went")
    pool.tell(slots[1], row: 7)
    pool.remove(slots[1])
    pool.insert(slots[1], at: 1)
    XCTAssertTrue(pool.hasRow(1, in: slots[1]), "a slot that is made again")
  }
}
