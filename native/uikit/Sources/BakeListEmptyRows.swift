import CoreGraphics

/// The rows of a list that are 0 high, as the core wants to know them.
struct BakeListEmptyRuns {
  /// `from, until` for each run of them.
  private(set) var runs: [UInt32] = []
  private(set) var tops: [Float] = []
  /// The rows that are to be measured again.
  private(set) var marked: [UInt32] = []
  /// How many other rows are on the screen.
  private(set) var inView = 0

  /// The height of each row in view is known.
  private(set) var knowsHeights = true
  /// The answer.
  fileprivate var chosen: [UInt32] = []
  /// A run near the screen has no slot.
  fileprivate(set) var isShort = false

  mutating func find(in list: BakeListMetrics, offset: CGFloat) {
    runs.removeAll(keepingCapacity: true)
    tops.removeAll(keepingCapacity: true)
    marked.removeAll(keepingCapacity: true)
    (inView, knowsHeights, isShort) = (0, true, false)
    let end = offset + list.viewportExtent
    for row in 0..<list.itemCount {
      let extent = list.rowExtent(at: row)
      if extent > 0 {
        let top = list.rowOrigin(at: row)
        if top < end && top + extent > offset {
          inView += 1
          if !list.isMeasured(row) { knowsHeights = false }
        }
        continue
      }
      if list.isMarked(row) { marked.append(UInt32(row)) }
      if runs.last != UInt32(row) {
        runs += [UInt32(row), UInt32(row)]
        tops.append(Float(list.rowOrigin(at: row)))
      }
      runs[runs.count - 1] = UInt32(row + 1)
    }
  }
}

/// What JavaScript hears of the empty rows, each thing once: the `listNews…` to bind `listAsksForItems` to.
struct BakeListEmptyNews {
  private var asks = false
  private var toldShort = false

  mutating func next(_ list: BakeListMetrics) -> [Int] {
    var news: [Int] = []
    let asksNow = list.emptyRows > (asks ? 0 : list.shownEmptyRows.count)
    if asksNow != asks { news.append(asksNow ? BakeEventFlagDecoder.listNewsAsk : BakeEventFlagDecoder.listNewsStop) }
    asks = asksNow
    if list.emptyRuns.isShort && !toldShort {
      toldShort = true
      news.append(BakeEventFlagDecoder.listNewsNoSlot)
    }
    return news
  }
}

#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension BakeListMetrics {
  /// The empty rows that get a cell. The core chooses for the whole list, so a scroll does not ask again.
  mutating func chooseEmptyRows(offset: CGFloat, slots: Int) {
    guard emptyRowsChanged else { return }
    emptyRowsChanged = false
    guard emptyRows > 0 else {
      shownEmptyRows.removeAll(keepingCapacity: true)
      emptyRuns = BakeListEmptyRuns()
      return
    }
    // Taken out while it reads the rows, or its arrays would be copied.
    var empty = BakeListEmptyRuns()
    swap(&empty, &emptyRuns)
    empty.find(in: self, offset: offset)
    let limit = max(0, slots - empty.inView)
    let room = empty.tops.count + limit
    if empty.chosen.count < room { empty.chosen = Array(repeating: 0, count: room * 3 / 2) }
    var isShort = false
    let count = bake_native_list_empty_rows(
      empty.runs, empty.tops, empty.tops.count, empty.marked, empty.marked.count,
      Float(offset), Float(viewportExtent), Float(maxScroll), inverted, limit, &empty.chosen, &isShort
    )
    empty.isShort = isShort && empty.knowsHeights
    shownEmptyRows.removeAll(keepingCapacity: true)
    for row in empty.chosen[..<count] { shownEmptyRows.append(Int(row)) }
    swap(&empty, &emptyRuns)
  }
}

/// The cells of the rows that are 0 high, from one layout to the next.
@MainActor
final class BakeListEmptyCells {
  private var told = BakeListEmptyNews()
  private var looksAgain = false

  /// Before JavaScript runs nobody listens, and the news wait.
  func tell(_ list: BakeListMetrics, _ bind: (@MainActor (Int, Int) -> Void)?) {
    guard let bind else { return }
    for news in told.next(list) { bind(BakeEventFlagDecoder.listAsksForItems, news) }
  }

  /// The height of an empty row is certain when JavaScript had its turn, and then other rows get the cells. No
  /// commit has to come for that.
  func lookAgain(
    _ list: BakeListMetrics, _ cells: some Sequence<BakeListSlotCell>, look: @escaping @MainActor () -> Void
  ) {
    guard list.markedRows > 0, !looksAgain, cells.contains(where: { list.isMarked($0.boundRow) }) else { return }
    looksAgain = true
    DispatchQueue.main.async { [weak self] in
      self?.looksAgain = false
      look()
    }
  }
}

/// Tells the core where the slots and the content of a list are, once for each change.
@MainActor
final class BakeListCoreReports {
  /// The core places a slot in page coordinates (client rects, accessibility frames, layout dump,
  /// hit-testing) at the exact content-space origin `(x, y)` reported here (`row < 0` marks unbound).
  var onSlotLayout: (@MainActor (UIView, Int, CGPoint) -> Void)?
  var onContentSize: (@MainActor (CGSize) -> Void)?
  private var reports = BakeListReports()

  func slot(_ view: UIView, row: Int, origin: CGPoint = .zero) {
    let origin = row < 0 ? .zero : origin
    if reports.slotChanged(ObjectIdentifier(view), row: row, origin: origin) { onSlotLayout?(view, row, origin) }
  }

  func forget(_ view: UIView) { reports.forget(ObjectIdentifier(view)) }

  func content(_ size: CGSize) {
    if reports.contentSizeChanged(to: size) { onContentSize?(size) }
  }
}
#endif
