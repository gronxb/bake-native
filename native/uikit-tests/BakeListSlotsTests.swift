import XCTest
@testable import BakeNativeKit

final class BakeListSlotsTests: XCTestCase {
  private final class Slot {}

  func testARecycledFrameNeedsANewBindOrMeasurement() {
    var pool = BakeListSlots<Slot>()
    let slot = Slot()
    pool.insert(slot, at: 0)
    XCTAssertTrue(pool.accepts(slot, row: 0, extent: 50, fresh: false))
    XCTAssertTrue(pool.accepts(slot, row: 5, extent: 50, fresh: false), "the slot still has its initial size")
    XCTAssertTrue(pool.accepts(slot, row: 5, extent: 60, fresh: false))
    pool.insert(Slot(), at: 0)
    XCTAssertFalse(pool.accepts(slot, row: 8, extent: 60, fresh: false))
    XCTAssertFalse(pool.accepts(slot, row: 8, extent: 60, fresh: false), "a second read is still stale")
    XCTAssertTrue(pool.accepts(slot, row: 8, extent: 60, fresh: true), "equal rows")
    XCTAssertTrue(pool.accepts(slot, row: 8, extent: 60, fresh: false))
    XCTAssertTrue(pool.accepts(slot, row: 9, extent: 45, fresh: false), "a later frame")
    pool.remove(slot)
    pool.insert(slot, at: 0)
    XCTAssertTrue(pool.accepts(slot, row: 10, extent: 45, fresh: false))
  }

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

  func testARowGetsTheSlotThatWasMadeForIt() {
    var pool = BakeListSlots<Slot>()
    let slots = (0..<4).map { _ in Slot() }
    for (i, slot) in slots.enumerated() { pool.insert(slot, at: i) }
    XCTAssertTrue(pool.take(for: 9, named: 2) === slots[2])
    XCTAssertTrue(pool.take(for: 10, named: 2) === slots[0], "another row has it")
    XCTAssertTrue(pool.take(for: 11, named: 7) === slots[1], "it is not there")
    XCTAssertTrue(pool.hasFree)
    XCTAssertTrue(pool.take(for: 12) === slots[3])
    XCTAssertFalse(pool.hasFree)
  }

  func testASlotWaitsUntilJavaScriptHearsOfItsLastBind() throws {
    var pool = BakeListSlots<Slot>()
    let slots = (0..<3).map { _ in Slot() }
    for slot in slots { pool.insert(slot, at: -1) }
    XCTAssertFalse(pool.isWaiting(slots[1]))
    let first = try XCTUnwrap(pool.wait(at: 1, row: 7))
    XCTAssertTrue(first === slots[1])
    _ = pool.wait(at: 1, row: 8)
    pool.told(first, row: 7)
    XCTAssertTrue(pool.isWaiting(slots[1]), "row 8 still waits")
    XCTAssertFalse(pool.isWaiting(slots[2]))
    pool.remove(slots[0])
    pool.told(first, row: 8)
    XCTAssertFalse(pool.isWaiting(slots[1]), "also when the slot has another number now")
    _ = pool.wait(at: 0, row: 9)
    pool.remove(slots[1])
    pool.insert(slots[1], at: 0)
    XCTAssertFalse(pool.isWaiting(slots[1]), "a slot that is made again")
    XCTAssertNil(pool.wait(at: 5, row: 1))
  }
}
