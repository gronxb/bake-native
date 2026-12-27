import CoreGraphics

/// Each row in view has a slot. A list that has too few asks JavaScript for more: it names the slots that are not
/// there yet for the rows that lack one, the last slot first, which says how many there have to be. One need is asked
/// for once, however long the render takes.
struct BakeListSlotNeed {
  /// The next number has its own meaning.
  static let mostSlots = BakeEventFlagDecoder.listAsksForItems - 1

  /// The number of slots of the last ask.
  private var asked = 0
  /// The slot that each row of it was named for.
  private var named: [Int: Int] = [:]

  /// The slot that JavaScript makes for `row`, or made.
  func slot(for row: Int) -> Int? { named[row] }

  /// The rows without a slot in `cells`, which are in the order of their rows: each one with a height, and one of each
  /// closed run that has none at all. `runs` is how many of them are closed.
  static func lacking(
    _ cells: [(row: Int, hasSlot: Bool)], in list: BakeListMetrics
  ) -> (rows: [Int], runs: Int) {
    var (rows, runs) = ([Int](), 0)
    var next = 0
    while next < cells.count {
      let cell = cells[next]
      next += 1
      guard list.isEmpty(cell.row) else {
        if !cell.hasSlot { rows.append(cell.row) }
        continue
      }
      let run = list.run(of: cell.row)
      var hasSlot = cell.hasSlot
      while next < cells.count, run.contains(cells[next].row) {
        hasSlot = hasSlot || cells[next].hasSlot
        next += 1
      }
      if !hasSlot {
        rows.append(cell.row)
        runs += 1
      }
    }
    return (rows, runs)
  }

  /// The slots to ask for and their rows, the last slot first. `closed` has a row of each closed run near the screen
  /// that has no slot, and `short` is how many of these runs get none of the `slots`.
  mutating func ask(
    _ lacking: (rows: [Int], runs: Int), closed: [Int], short: Int, slots: Int
  ) -> [(slot: Int, row: Int)] {
    let offScreen = max(0, short - lacking.runs)
    let total = min(slots + lacking.rows.count + offScreen, Self.mostSlots)
    guard total > max(slots, asked) else { return [] }
    asked = total
    let rows = lacking.rows + closed.filter { !lacking.rows.contains($0) }.prefix(offScreen)
    let asks = zip(slots..<total, rows).map { (slot: $0, row: $1) }
    named = Dictionary(asks.map { ($0.row, $0.slot) }, uniquingKeysWith: { first, _ in first })
    return asks.reversed()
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
    guard lacksSlots, let onAskForSlot, !slots.isBaked else { return }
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
      BakeListSlotNeed.lacking(cells.sorted { $0.row < $1.row }, in: metrics),
      closed: metrics.emptyRuns.shortRows.filter { !bound.contains($0) }, short: metrics.emptyRuns.short,
      slots: slots.count
    )
    // JavaScript may render at the first bind. The slots that are there then get their rows from the list.
    for ask in asks where ask.slot >= slots.count { onAskForSlot(ask.slot, ask.row) }
  }
}
#endif
