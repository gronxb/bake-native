import CBakeNativeRust
import CoreGraphics

/// Each row in view has a slot. A list that has too few names the slots that are not there yet: that asks JavaScript for
/// them. The core says which ones (`list_slot_need.rs`), and is asked only while a row lacks a slot.
struct BakeListSlotNeed {
  /// The number of slots of the last ask.
  private var asked = 0
  /// The slot that each row of it was named for.
  private var named: [Int: Int] = [:]
  /// A height changed, and the cells are still those of before it. The next layout says how many rows are in view.
  var waitsForLayout = false
  /// How often the list asked the core.
  private(set) var questions = 0

  /// The slot that JavaScript makes for `row`, or made.
  func slot(for row: Int) -> Int? { named[row] }

  /// What the core is told of the cells, which are in the order of their rows: the row and its facts for each one.
  static func laidOut(_ cells: [(row: Int, hasSlot: Bool)], in list: BakeListMetrics) -> [UInt32] {
    var laidOut: [UInt32] = []
    laidOut.reserveCapacity(2 * cells.count)
    var run = 0..<0
    for cell in cells {
      var facts = cell.hasSlot ? BAKE_LIST_ROW_HAS_SLOT : 0
      if list.isEmpty(cell.row) {
        facts |= BAKE_LIST_ROW_CLOSED
        if !run.contains(cell.row) {
          run = list.run(of: cell.row)
          facts |= BAKE_LIST_ROW_OTHER_RUN
        }
      }
      laidOut += [UInt32(cell.row), facts]
    }
    return laidOut
  }

  /// The slots to ask for and their rows, the last slot first. `closed` has a row of each closed run near the screen
  /// that has no slot, and `short` is how many of these runs get none of the `slots`.
  mutating func ask(_ laidOut: [UInt32], closed: [Int], short: Int, slots: Int) -> [(slot: Int, row: Int)] {
    questions += 1
    var numbers = [UInt32](repeating: 0, count: laidOut.count + 2 * closed.count)
    let count = bake_native_list_slot_need(
      laidOut, laidOut.count / 2, closed.map(UInt32.init(clamping:)), closed.count, short, slots, asked, &numbers
    )
    if count == 0 { return [] }
    let asks = (0..<count).map { (slot: Int(numbers[2 * $0]), row: Int(numbers[2 * $0 + 1])) }
    asked = asks[0].slot + 1
    named = Dictionary(asks.map { ($0.row, $0.slot) }, uniquingKeysWith: { first, _ in first })
    return asks
  }
}

#if canImport(UIKit)
import UIKit

extension BakeCollectionList {
  /// A row on the screen or a closed run near it has no slot.
  var lacksSlots: Bool { cellsWait || metrics.emptyRuns.isShort }

  func registerSlot(_ slotView: UIView, at index: Int) {
    guard slots.insert(slotView, at: index), metrics.itemCount > 0 else { return }
    if lacksSlots && hasPerformedInitialLoad && !needsReload && slots.index(of: slotView) == slots.count - 1 {
      // The rows that have a slot keep it. The layout gives the new slots to the others.
      if metrics.emptyRows > 0 { metrics.emptyRowsChanged = true }
      setNeedsLayout()
    } else {
      scheduleReload()
    }
  }

  /// It asks when the rows that have a slot have their heights: before that nobody knows how many rows are in view, and
  /// rows that turn out 0 high need none.
  func askForSlots() {
    guard lacksSlots, !slotNeed.waitsForLayout, let onAskForSlot, !slots.isBaked else { return }
    // The next layout gives the new slots to the cells that wait.
    if cellsWait && slots.hasFree { return }
    guard hasPerformedInitialLoad, !needsReload, !metrics.emptyRowsChanged else { return }
    let bound = Set(slotOwners.values.map(\.boundRow).filter { $0 >= 0 })
    if metrics.dynamicHeight && !bound.allSatisfy({ metrics.isMeasured($0) }) { return }
    let cells = visibleCells.compactMap { cell -> (row: Int, hasSlot: Bool)? in
      guard let row = indexPath(for: cell)?.item, row < metrics.itemCount else { return nil }
      return (row, bound.contains(row))
    }
    let asks = slotNeed.ask(
      BakeListSlotNeed.laidOut(cells.sorted { $0.row < $1.row }, in: metrics),
      closed: metrics.emptyRuns.shortRows.filter { !bound.contains($0) }, short: metrics.emptyRuns.short,
      slots: slots.count
    )
    // JavaScript may render at the first bind. The slots that are there then get their rows from the list.
    for ask in asks where ask.slot >= slots.count { onAskForSlot(ask.slot, ask.row) }
  }
}
#endif
