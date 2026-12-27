import CBakeNativeRust
import CoreGraphics

/// Each row in view has a slot. A list that has too few names the slots that are not there yet: that asks JavaScript for
/// them. The core says which ones (`list_slot_need.rs`). It is asked only while a row lacks a slot, and once for the same
/// rows.
struct BakeListSlotNeed {
  /// The number of slots of the last ask.
  private var asked = 0
  /// The slot that each row of it was named for.
  private var named: [Int: Int] = [:]
  /// A height changed, and the cells are still those of before it. The next layout says how many rows are in view.
  var waitsForLayout = false
  /// How often the list asked the core.
  private(set) var questions = 0

  /// The row and its facts for each cell, then the closed runs and the other numbers.
  private var facts: [UInt32] = []
  /// The facts of the last question. The two take turns, so a layout needs no new memory for them.
  private var answered: [UInt32] = []
  /// The closed run of the last closed cell.
  private var run = 0..<0

  /// The slot that JavaScript makes for `row`, or made.
  func slot(for row: Int) -> Int? { named[row] }

  /// Whether more slots can be needed than the list asked for. `bare` is how many cells have no slot.
  func canGrow(bare: Int, short: Int, slots: Int) -> Bool { slots + bare + short > max(slots, asked) }

  mutating func startLook() {
    facts.removeAll(keepingCapacity: true)
    run = 0..<0
  }

  /// The next cell, in the order of the rows. `closedRun` is the run of a row that is 0 high.
  mutating func visit(_ row: Int, hasSlot: Bool, closedRun: Range<Int>?) {
    var fact = hasSlot ? BAKE_LIST_ROW_HAS_SLOT : 0
    if let closedRun {
      fact |= BAKE_LIST_ROW_CLOSED
      if closedRun != run { fact |= BAKE_LIST_ROW_OTHER_RUN }
      run = closedRun
    }
    facts.append(UInt32(row))
    facts.append(fact)
  }

  /// After the last `visit`: the slots to ask for and their rows, the last slot first. `closed` has a row of each closed
  /// run near the screen, `bound` the rows that have a slot, and `short` of these runs get none of the `slots`.
  mutating func ask(closed: [Int], bound: Set<Int>, short: Int, slots: Int) -> [(slot: Int, row: Int)] {
    let cells = facts.count / 2
    for row in closed where !bound.contains(row) { facts.append(UInt32(row)) }
    let runs = facts.count - 2 * cells
    facts.append(UInt32(cells))
    facts.append(UInt32(short))
    facts.append(UInt32(slots))
    if facts == answered { return [] }
    swap(&facts, &answered)
    questions += 1
    var numbers = [UInt32](repeating: 0, count: 2 * (cells + runs))
    let before = asked
    let count = answered.withUnsafeBufferPointer { facts in
      bake_native_list_slot_need(
        facts.baseAddress!, cells, facts.baseAddress! + 2 * cells, runs, short, slots, before, &numbers
      )
    }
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
  var lacksSlots: Bool { cells.isShort || metrics.emptyRuns.isShort }

  func registerSlot(_ slotView: UIView, at index: Int) {
    guard cells.insert(slotView, at: index), metrics.itemCount > 0 else { return }
    if lacksSlots && hasPerformedInitialLoad && !needsReload && cells.slots.index(of: slotView) == registeredSlotCount - 1 {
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
    guard lacksSlots, !slotNeed.waitsForLayout, let onAskForSlot, !cells.slots.isBaked else { return }
    // The next layout gives the new slots to the cells that wait.
    if cells.isShort && cells.slots.hasFree { return }
    guard hasPerformedInitialLoad, !needsReload, !metrics.emptyRowsChanged else { return }
    let shown = visibleCells
    let bare = shown.reduce(0) { count, cell in
      guard let cell = cell as? BakeListSlotCell, cell.hostedSlotView != nil, cell.boundRow >= 0 else { return count + 1 }
      return count
    }
    let short = metrics.emptyRuns.short
    guard slotNeed.canGrow(bare: bare, short: short, slots: registeredSlotCount) else { return }
    let bound = Set(cells.owners.values.map(\.boundRow).filter { $0 >= 0 })
    if metrics.dynamicHeight && !bound.allSatisfy({ metrics.isMeasured($0) }) { return }
    slotNeed.startLook()
    for row in shown.compactMap({ indexPath(for: $0)?.item }).sorted() where row < metrics.itemCount {
      let closedRun = metrics.isEmpty(row) ? metrics.run(of: row) : nil
      slotNeed.visit(row, hasSlot: bound.contains(row), closedRun: closedRun)
    }
    let asks = slotNeed.ask(closed: metrics.emptyRuns.shortRows, bound: bound, short: short, slots: registeredSlotCount)
    // JavaScript may render at the first bind. The slots that are there then get their rows from the list.
    for ask in asks where ask.slot >= registeredSlotCount { onAskForSlot(ask.slot, ask.row) }
  }
}
#endif
