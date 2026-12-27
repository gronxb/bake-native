import CoreGraphics
import XCTest
@testable import BakeNativeKit

/// Which slots a list asks JavaScript for. It has 3.
final class BakeListSlotNeedTests: XCTestCase {
  /// `run` is the closed rows, one run.
  private func ask(
    _ need: inout BakeListSlotNeed, _ rows: [Int], run: Set<Int> = [], closed: [Int] = [], short: Int = 0
  ) -> [[Int]] {
    let laidOut = rows.flatMap { row -> [UInt32] in [UInt32(row), run.contains(row) ? 2 : 0] }
    return need.ask(laidOut, closed: closed, short: short, slots: 3).map { [$0.slot, $0.row] }
  }

  func testTheLastSlotComesFirstAndOneNeedIsAskedForOnce() {
    var need = BakeListSlotNeed()
    XCTAssertEqual(ask(&need, []), [])
    XCTAssertEqual(ask(&need, [3, 4, 5]), [[5, 5], [4, 4], [3, 3]])
    XCTAssertEqual(ask(&need, [3, 4, 5]), [])
    XCTAssertEqual(ask(&need, [7, 8]), [], "not more slots than before")
    XCTAssertEqual([3, 4, 5, 7].map { need.slot(for: $0) }, [3, 4, 5, nil])
    XCTAssertEqual(ask(&need, [7, 8, 9, 10]), [[6, 10], [5, 9], [4, 8], [3, 7]], "a larger view")
    XCTAssertEqual(need.slot(for: 7), 3)
  }

  func testAClosedRunNearTheScreenNeedsASlotToo() {
    var need = BakeListSlotNeed()
    XCTAssertEqual(ask(&need, [3], closed: [40, 60], short: 2), [[5, 60], [4, 40], [3, 3]])
    need = BakeListSlotNeed()
    XCTAssertEqual(ask(&need, [3, 40], run: [40], closed: [40, 60], short: 2), [[5, 60], [4, 40], [3, 3]], "row 40 counts once")
  }

  func testAListHasNoMoreSlotsThanNumbers() {
    var need = BakeListSlotNeed()
    let asks = ask(&need, Array(3..<100_000))
    XCTAssertEqual(asks.count, 0xffff - 1 - 3)
    XCTAssertEqual(asks.first, [0xffff - 2, 0xffff - 2])
    XCTAssertEqual(ask(&need, Array(3..<100_001)), [])
  }

  /// Rows 2 to 5 and 7 to 8 are closed.
  func testAClosedRunLacksOneSlotHoweverManyCellsItHas() {
    var list = BakeListMetrics()
    list.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
    list.syncConfig(itemCount: 10, itemHeight: 50, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0)
    for row in [2, 3, 4, 5, 7, 8] { list.recordMeasuredExtent(row: row, extent: 0, currentScrollOffset: 0) }
    var runs = BakeListEmptyRuns()
    runs.find(in: list)
    list.emptyRuns = runs
    list.emptyRowsChanged = false
    func lacking(_ cells: [Int], without: Set<Int>) -> [Int] {
      var need = BakeListSlotNeed()
      let laidOut = BakeListSlotNeed.laidOut(cells.map { (row: $0, hasSlot: !without.contains($0)) }, in: list)
      return need.ask(laidOut, closed: [], short: 0, slots: 3).map(\.row).reversed()
    }
    XCTAssertEqual(lacking([0, 1, 2, 4, 6, 7], without: [1, 4]), [1], "row 2 has one")
    XCTAssertEqual(lacking([0, 1, 2, 4, 6, 7], without: [1, 2, 4, 7]), [1, 2, 7])
    XCTAssertEqual(lacking([2, 7], without: [2, 7]), [2, 7], "the row between them has no cell")
  }
}
