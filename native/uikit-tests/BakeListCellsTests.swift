#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// Which slot is in which cell, without a collection view.
@MainActor
final class BakeListCellsTests: XCTestCase {
  private final class List: BakeListCellSource {
    var isDynamicHeight = true
    var rowCount = 100
    var isLoaded = true
    var visibleCells: [UICollectionViewCell] = []
    func rowPlace(at row: Int) -> CGPoint { CGPoint(x: 0, y: row * 50) }
    var named: [Int: Int] = [:]
    func slotNamed(for row: Int) -> Int? { named[row] }

    /// Only a cell that is off the screen gives its slot away.
    func cellToTakeOver(
      for row: Int, from owners: [ObjectIdentifier: BakeListSlotCell], visible: Set<ObjectIdentifier>
    ) -> BakeListSlotCell? {
      owners.values.first { !visible.contains(ObjectIdentifier($0)) }
    }
  }

  private let list = List()
  private let cells = BakeListCells()
  private let slots = [UIView(), UIView()]
  private var told: [String] = []

  private func start(baked: Bool = false) {
    cells.onBind = { [unowned self] slot, row in told.append("slot \(slot) has row \(row)") }
    cells.onUnbind = { [unowned self] slot in told.append("slot \(slot) has none") }
    if baked { cells.beginAdoption() }
    for (index, slot) in slots.enumerated() { XCTAssertTrue(cells.insert(slot, at: index)) }
  }

  private func cell(row: Int) -> BakeListSlotCell {
    let cell = BakeListSlotCell(frame: CGRect(x: 0, y: 0, width: 100, height: 50))
    list.visibleCells.append(cell)
    show(row, in: cell)
    return cell
  }

  private func show(_ row: Int, in cell: BakeListSlotCell) {
    if let (slot, _) = cells.place(cell, row: row, of: list) { cells.tell(slot: slot, row: row) }
  }

  func testACellKeepsItsSlotAndTellsOnlyANewRow() {
    start()
    let first = cell(row: 0)
    show(0, in: first)
    show(7, in: first)
    XCTAssertTrue(first.hostedSlotView === slots[0])
    XCTAssertEqual(told, ["slot 0 has row 0", "slot 0 has row 7"])
  }

  func testACellOffTheScreenGivesItsSlotAway() {
    start()
    let first = cell(row: 0)
    _ = cell(row: 1)
    list.visibleCells.removeFirst()
    let third = cell(row: 2)
    XCTAssertNil(first.hostedSlotView)
    XCTAssertTrue(third.hostedSlotView === slots[0])
    XCTAssertEqual(told.suffix(2), ["slot 0 has none", "slot 0 has row 2"])
  }

  func testACellWithoutASlotGetsOneWhenAnotherRowLeaves() {
    start()
    let first = cell(row: 0)
    _ = cell(row: 1)
    let third = cell(row: 2)
    XCTAssertNil(third.hostedSlotView)
    XCTAssertFalse(cells.canFill, "every slot has a row")
    list.visibleCells.removeFirst()
    cells.unbindHidden(in: list)
    XCTAssertEqual(first.boundRow, -1)
    XCTAssertTrue(cells.canFill)
    cells.fill(in: list) { show(2, in: $0) }
    XCTAssertEqual(third.boundRow, 2)
    XCTAssertFalse(cells.canFill)
  }

  func testARowTakesTheSlotThatWasMadeForIt() {
    start()
    list.named = [7: 1]
    XCTAssertTrue(cell(row: 7).hostedSlotView === slots[1])
    XCTAssertTrue(cell(row: 8).hostedSlotView === slots[0])
  }

  func testACellWithoutASlotGetsTheNextNewOne() {
    start()
    _ = cell(row: 0)
    _ = cell(row: 1)
    let third = cell(row: 2)
    XCTAssertTrue(cells.isShort)
    XCTAssertFalse(cells.canFill)
    let new = UIView()
    XCTAssertTrue(cells.insert(new, at: 2))
    XCTAssertTrue(cells.canFill)
    cells.fill(in: list) { show(2, in: $0) }
    XCTAssertTrue(third.hostedSlotView === new)
    XCTAssertFalse(cells.isShort)
  }

  func testAFirstScreenKeepsRowAndSlotTogetherAndTellsNobody() {
    start(baked: true)
    let second = cell(row: 1)
    XCTAssertTrue(second.hostedSlotView === slots[1])
    let far = cell(row: 5)
    XCTAssertNil(far.hostedSlotView, "no slot was baked for it")
    XCTAssertEqual(told, [])
    cells.finishAdoption()
    cells.fill(in: list) { show(5, in: $0) }
    XCTAssertTrue(far.hostedSlotView === slots[0])
    XCTAssertEqual(told, ["slot 0 has row 5"])
  }

  func testRowsPastTheEndLoseTheirSlots() {
    start()
    let first = cell(row: 3)
    let second = cell(row: 4)
    cells.unbind(from: 4)
    XCTAssertEqual([first.boundRow, second.boundRow], [3, -1])
    XCTAssertEqual(told.last, "slot 1 has none")
  }

  func testARemovedSlotTellsNowOrLeavesItToTheHost() {
    start()
    _ = cell(row: 0)
    let second = cell(row: 1)
    told = []
    XCTAssertEqual(cells.remove(slots[1], tellsLater: true), 1)
    XCTAssertNil(second.hostedSlotView)
    XCTAssertEqual(told, [])
    XCTAssertNil(cells.remove(slots[0], tellsLater: false))
    XCTAssertEqual(told, ["slot 0 has none"])
    XCTAssertTrue(cells.slots.isEmpty)
  }

  func testAHeightCountsOnlyWhenJavaScriptDrewTheRow() {
    start()
    _ = cell(row: 3)
    XCTAssertEqual(cells.measurableRow(of: slots[0], rowCount: list.rowCount), 3)
    XCTAssertNil(cells.measurableRow(of: slots[1], rowCount: list.rowCount), "it has no row")
    let hears = cells.bindWaits(slot: 0, row: 3)
    XCTAssertNil(cells.measurableRow(of: slots[0], rowCount: list.rowCount))
    hears()
    XCTAssertEqual(cells.measurableRow(of: slots[0], rowCount: list.rowCount), 3)
    list.rowCount = 3
    XCTAssertNil(cells.measurableRow(of: slots[0], rowCount: list.rowCount), "the row is gone")
  }

  func testAStaticSlotMeasuresEveryRowUntilOneRowChangesItsHeight() {
    start()
    cells.onBind = nil
    let first = cell(row: 0)
    let slot = slots[0]
    for row in 0..<6 {
      show(row, in: first)
      XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 50), row)
      cells.unbind(first, slotView: slot)
    }
    show(6, in: first)
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 60, fromFrame: true), 6)
    show(7, in: first)
    XCTAssertNil(cells.measurableRow(of: slot, rowCount: 10, extent: 60))
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 50, fromFrame: true), 7)
  }

  func testAnUndrawnRowDoesNotInheritTheRecycledHeight() {
    start()
    cells.onBind = nil
    let first = cell(row: 5)
    let slot = slots[0]
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 12, extent: 60, fromFrame: true), 5)
    cells.unbind(first, slotView: slot)
    show(8, in: first)
    XCTAssertNil(cells.measurableRow(of: slot, rowCount: 12, extent: 60))
    cells.onBind = { _, _ in }
    XCTAssertNil(cells.measurableRow(of: slot, rowCount: 12, extent: 60), "the bind already passed")
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 12, extent: 60, fromFrame: true), 8)
    show(9, in: first)
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 12, extent: 60), 9, "the bind needed no new frame")
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 12, extent: 75), 9)
  }

  func testAQueuedBindCannotUseEvenAReusableHeightUntilDelivery() {
    start()
    cells.onBind = nil
    let first = cell(row: 0)
    let slot = slots[0]
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 100), 0)
    var deliver: (() -> Void)?
    cells.onBind = { [unowned self] index, row in deliver = cells.bindWaits(slot: index, row: row) }
    show(1, in: first)
    XCTAssertNil(cells.measurableRow(of: slot, rowCount: 10, extent: 100))
    deliver?()
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 100), 1)
    XCTAssertEqual(cells.measurableRow(of: slot, rowCount: 10, extent: 120, fromFrame: true), 1)
    cells.onBind = nil
    show(2, in: first)
    XCTAssertNil(cells.measurableRow(of: slot, rowCount: 10, extent: 120))
  }

  func testANewRowIsReadOnce() {
    start()
    _ = cell(row: 0)
    var read: [UIView] = []
    cells.forEachNewSlot { read.append($0) }
    cells.forEachNewSlot { read.append($0) }
    XCTAssertEqual(read, [slots[0]])
    cells.forEachSlot { read.append($0) }
    XCTAssertEqual(read, [slots[0], slots[0]])
  }

  func testTheCoreHearsThePlaceOfEachSlot() {
    start()
    var places: [Int: CGPoint] = [:]
    cells.coreReports.onSlotLayout = { _, row, origin in places[row] = origin }
    _ = cell(row: 3)
    cells.reportPlaces(of: list)
    XCTAssertEqual(places, [3: CGPoint(x: 0, y: 150), -1: .zero])
  }
}
#endif
