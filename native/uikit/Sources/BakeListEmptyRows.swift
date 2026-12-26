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
  /// Closed runs inside the viewport.
  private(set) var runsInView = 0
  /// The offsets from the one where the last of them comes into the viewport to the one where it leaves.
  private var inViewFrom = CGFloat.infinity
  private var inViewUntil = -CGFloat.infinity
  /// The empty rows whose cell reaches a viewport far, to tell that they grew before the reader is there.
  private(set) var reaching = 0..<0
  /// They do that upwards, from below the viewport.
  private(set) var reachUp = false
  /// The slots may not go round, so which rows reach that far changes with the offset.
  private(set) var isCrowded = false
  fileprivate var chosenAt = CGFloat.nan
  /// A run has more cells than the one that tells when it grows.
  fileprivate var hasMore = false

  /// Only the row that tells when a run grows needs a cell: no height is open, and no run is inside the viewport.
  var rests: Bool { marked.isEmpty && runsInView == 0 }

  /// Whether the choice may be another one at `offset`, with the same heights.
  func dependsOn(offset: CGFloat) -> Bool {
    if offset == chosenAt { return false }
    return isCrowded || (hasMore && (offset < inViewFrom - 0.5 || offset > inViewUntil + 0.5))
  }

  mutating func find(in list: BakeListMetrics, offset: CGFloat) {
    runs.removeAll(keepingCapacity: true)
    tops.removeAll(keepingCapacity: true)
    marked.removeAll(keepingCapacity: true)
    (inView, runsInView, knowsHeights, isShort) = (0, 0, true, false)
    (inViewFrom, inViewUntil) = (.infinity, -.infinity)
    let end = offset + list.viewportExtent
    let (atStart, atEnd) = (offset <= 0.5, list.maxScroll - offset <= 0.5)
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
        let top = list.rowOrigin(at: row)
        tops.append(Float(top))
        if (atStart || top > offset + 0.5) && (atEnd || top < end - 0.5) && top <= end + 0.5 {
          runsInView += 1
          inViewFrom = min(inViewFrom, top - list.viewportExtent)
          inViewUntil = max(inViewUntil, top)
        }
      }
      runs[runs.count - 1] = UInt32(row + 1)
    }
  }

  /// Which runs reach out for the reader, after `find`: the nearest ones that `slots` are left for.
  mutating func findReach(in list: BakeListMetrics, offset: CGFloat, slots: Int) {
    isCrowded = inView + tops.count > slots
    let lower = list.holdsLowerEdge
    reachUp = lower
    guard isCrowded else {
      reaching = 0..<list.itemCount
      return
    }
    var room = slots - inView - runsInView
    let end = offset + list.viewportExtent
    // The rows of an inverted list go up.
    let step = lower && !list.inverted ? 1 : -1
    var run = step > 0 ? 0 : tops.count - 1
    var (from, until) = (Int.max, 0)
    while tops.indices.contains(run) {
      let top = CGFloat(tops[run])
      let distance = lower ? top - end : offset - top
      if distance > list.viewportExtent { break }
      if distance >= -0.5 {
        room -= 1
        if room < 0 { break }
        (from, until) = (min(from, Int(runs[2 * run])), max(until, Int(runs[2 * run + 1])))
      }
      run += step
    }
    reaching = from < until ? from..<until : 0..<0
  }
}

/// Where the cells are. A closed row on the side where the offset goes along with a new height has to grow before the
/// reader scrolls over it, or its content is never seen. So its cell, which shows nothing, reaches one viewport from
/// there towards the reader: UIKit makes it as soon as the row is that near, and no scroll has to move it.
extension BakeListMetrics {
  private func reaches(_ row: Int) -> Bool { isEmpty(row) && emptyRuns.reaching.contains(row) }

  func cellFrame(at row: Int) -> CGRect {
    let frame = rowFrame(at: row)
    return reaches(row) ? stretched(frame, up: emptyRuns.reachUp) : frame
  }

  /// Under the rows, and without touches.
  func cellIndex(at row: Int) -> Int {
    reaches(row) ? (emptyRuns.reachUp ? BakeListCellIndex.reachesUp : BakeListCellIndex.reachesDown) : 0
  }

  /// Calls `body` for each row with a cell in `rect`.
  func forEachCell(in rect: CGRect, _ body: (Int) -> Void) {
    let rows = visibleRowRange(in: rect)
    let near = emptyRows > 0 ? visibleRowRange(in: stretched(rect, up: !emptyRuns.reachUp)) : rows
    for row in near where hasCell(at: row) && (rows.contains(row) || cellFrame(at: row).intersects(rect)) { body(row) }
  }

  private func stretched(_ rect: CGRect, up: Bool) -> CGRect {
    let more = viewportExtent
    var rect = rect
    if horizontal {
      rect.size.width += more
      if up { rect.origin.x -= more }
    } else {
      rect.size.height += more
      if up { rect.origin.y -= more }
    }
    return rect
  }
}

enum BakeListCellIndex {
  static let reachesDown = -1
  static let reachesUp = -2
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
  /// Whether to choose for `offset`. The core chooses for the whole list, so a scroll asks again only in a crowded one, and
  /// when a closed run that has more cells than it needs there left the screen.
  func mustChooseEmptyRows(at offset: CGFloat) -> Bool {
    if emptyRowsChanged { return true }
    guard emptyRows > 0 else { return false }
    return emptyRuns.reachUp != holdsLowerEdge || emptyRuns.dependsOn(offset: offset)
  }

  /// The empty rows that get a cell. False when the cells stay as they are.
  mutating func chooseEmptyRows(offset: CGFloat, slots: Int) -> Bool {
    guard mustChooseEmptyRows(at: offset) else { return false }
    emptyRowsChanged = false
    guard emptyRows > 0 else {
      shownEmptyRows.removeAll(keepingCapacity: true)
      emptyRuns = BakeListEmptyRuns()
      return true
    }
    let (reached, reachedUp) = (emptyRuns.reaching, emptyRuns.reachUp)
    // Taken out while it reads the rows, or its arrays would be copied.
    var empty = BakeListEmptyRuns()
    swap(&empty, &emptyRuns)
    empty.find(in: self, offset: offset)
    empty.findReach(in: self, offset: offset, slots: slots)
    empty.chosenAt = offset
    let limit = empty.rests ? 0 : max(0, slots - empty.inView)
    let room = empty.tops.count + limit
    if empty.chosen.count < room { empty.chosen = Array(repeating: 0, count: room * 3 / 2) }
    var isShort = false
    let count = bake_native_list_empty_rows(
      empty.runs, empty.tops, empty.tops.count, empty.marked, empty.marked.count,
      Float(offset), Float(viewportExtent), Float(maxScroll), inverted, limit, &empty.chosen, &isShort
    )
    empty.hasMore = count > empty.tops.count
    empty.isShort = isShort && empty.knowsHeights && !empty.rests
    let isSame = reached == empty.reaching && reachedUp == empty.reachUp
      && shownEmptyRows.elementsEqual(empty.chosen[..<count]) { $0 == Int($1) }
    if !isSame {
      shownEmptyRows.removeAll(keepingCapacity: true)
      for row in empty.chosen[..<count] { shownEmptyRows.append(Int(row)) }
    }
    swap(&empty, &emptyRuns)
    return !isSame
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
