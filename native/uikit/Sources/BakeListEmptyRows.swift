import CoreGraphics

/// The rows of a list that are 0 high. `find` looks through all rows, when others are empty. A scroll only calls
/// `look`, which looks at the rows on the screen and at the runs next to them.
struct BakeListEmptyRuns {
  /// `from, until` for each run of them.
  private(set) var runs: [UInt32] = []
  /// Where each run was when the core was asked.
  private(set) var tops: [Float] = []
  /// The rows that are to be measured again.
  private(set) var marked: [UInt32] = []

  /// How many other rows are on the screen.
  private(set) var inView = 0
  /// How many runs are.
  private(set) var runsInView = 0
  /// The height of each row in view is known.
  private(set) var knowsHeights = true
  /// The empty rows whose cell reaches a viewport far, to tell that they grew before the reader is there.
  private(set) var reaching = 0..<0
  /// They do that upwards, from below the viewport.
  private(set) var reachUp = false

  /// A run near the screen has no slot.
  fileprivate(set) var isShort = false
  /// One row of each run near the screen while `isShort`, and how many of these runs get no slot.
  fileprivate(set) var shortRows: [Int] = []
  fileprivate(set) var short = 0
  /// The answer of the core, and room to sort it.
  fileprivate var chosen: [UInt32] = []
  /// From which run and until which one they are up to a viewport away.
  fileprivate var near: [UInt32] = [0, 0]
  fileprivate var speakers: [Int] = []
  fileprivate var extra: [Int] = []

  /// Only the row that tells when a run grows needs a cell: no height is open, and no run is inside the viewport.
  var rests: Bool { marked.isEmpty && runsInView == 0 }

  mutating func find(in list: BakeListMetrics) {
    runs.removeAll(keepingCapacity: true)
    tops.removeAll(keepingCapacity: true)
    marked.removeAll(keepingCapacity: true)
    reaching = 0..<0
    for row in 0..<list.itemCount where list.isEmpty(row) {
      if !list.isMeasured(row) { marked.append(UInt32(row)) }
      if runs.last != UInt32(row) {
        runs += [UInt32(row), UInt32(row)]
        tops.append(Float(list.rowOrigin(at: row)))
      }
      runs[runs.count - 1] = UInt32(row + 1)
    }
  }

  /// What is on the screen, and which runs reach out for the reader: the nearest ones that `slots` are left for.
  /// `rows` are those on the screen, without the runs at its edges.
  mutating func look(at rows: Range<Int>, in list: BakeListMetrics, offset: CGFloat, slots: Int) {
    var row = rows.lowerBound
    (inView, knowsHeights) = (0, true)
    while row < rows.upperBound {
      if list.isEmpty(row) {
        row = run(of: row).upperBound
        continue
      }
      inView += 1
      if !list.isMeasured(row) { knowsHeights = false }
      row += 1
    }

    // The runs before `first` are in front of the rows on the screen, and those from `last` on behind them.
    let count = runs.count / 2
    let (first, last) = (firstRun(from: rows.lowerBound), firstRun(from: rows.upperBound))
    runsInView = last - first
    if first > 0 && isInView(first - 1, in: list, offset) { runsInView += 1 }
    if last < count && isInView(last, in: list, offset) { runsInView += 1 }

    reachUp = list.holdsLowerEdge
    // The rows of an inverted list go up.
    let step = reachUp && !list.inverted ? 1 : -1
    let end = offset + list.viewportExtent
    var room = slots - inView - runsInView
    var next = step > 0 ? last : first - 1
    var near = 0..<0
    // How many runs are near and get no slot. More than three do not matter.
    var missing = 0
    while next >= 0 && next < count && missing < 3 {
      let run = Int(runs[2 * next])..<Int(runs[2 * next + 1])
      let top = list.rowOrigin(at: run.lowerBound)
      if (reachUp ? top - end : offset - top) > list.viewportExtent { break }
      next += step
      if room > 0 {
        near = near.isEmpty ? run : min(near.lowerBound, run.lowerBound)..<max(near.upperBound, run.upperBound)
        room -= 1
      } else {
        missing += 1
      }
    }
    // The room changes by two runs while one section scrolls by, and each change of `reaching` is a layout.
    let all = 0..<list.itemCount
    if room >= 0 && missing == 0 {
      reaching = all
    } else if !(reaching == all && room >= 0 && missing < 3) && !holds(near) {
      reaching = near
    }
  }

  /// Whether `reaching` has the runs of `near` and at most two more.
  private func holds(_ near: Range<Int>) -> Bool {
    func count(_ rows: Range<Int>) -> Int { firstRun(from: rows.upperBound) - firstRun(from: rows.lowerBound) }
    return (near.isEmpty || (reaching.lowerBound <= near.lowerBound && reaching.upperBound >= near.upperBound))
      && count(reaching) <= count(near) + 2
  }

  /// The row of the run of `row` that is nearest to the viewport.
  fileprivate func nearest(to row: Int, in list: BakeListMetrics, offset: CGFloat) -> Int {
    let run = self.run(of: row)
    let top = list.rowOrigin(at: row)
    let edge = BakeListMetrics.viewEdge
    let fromEnd = list.inverted ? top >= offset + list.viewportExtent - edge : top <= offset + edge
    return fromEnd ? run.upperBound - 1 : run.lowerBound
  }

  private func isInView(_ run: Int, in list: BakeListMetrics, _ offset: CGFloat) -> Bool {
    list.isInView(list.rowOrigin(at: Int(runs[2 * run])), offset: offset)
  }

  /// The first run at `row` or behind it.
  private func firstRun(from row: Int) -> Int {
    var (from, until) = (0, runs.count / 2)
    while from < until {
      let middle = (from + until) / 2
      if runs[2 * middle] < row { from = middle + 1 } else { until = middle }
    }
    return from
  }

  /// The run that `row` is in. Only that row, when the run is not known yet.
  func run(of row: Int) -> Range<Int> {
    let index = firstRun(from: row + 1) - 1
    if index >= 0, row < runs[2 * index + 1] { return Int(runs[2 * index])..<Int(runs[2 * index + 1]) }
    return row..<row + 1
  }
}

/// Where the cells are. A closed row on the side where the offset goes along with a new height has to grow before the
/// reader scrolls over it, or its content is never seen. So its cell, which shows nothing, reaches one viewport from
/// there towards the reader: UIKit makes it as soon as the row is that near, and no scroll has to move it.
extension BakeListMetrics {
  /// How many empty rows have a cell.
  var emptyRowsWithCell: Int { shownEmptyRows.count + extraEmptyRows.count }

  /// Whether the cell of `row` is one more than its run needs to tell that it grew.
  func isExtra(_ row: Int) -> Bool {
    let place = extraEmptyRows.firstPlace(from: row)
    return place < extraEmptyRows.count && extraEmptyRows[place] == row
  }

  func hasCell(at row: Int) -> Bool {
    !isEmpty(row) || shownEmptyRows.contains(row) || extraEmptyRows.contains(row)
  }

  private func reaches(_ row: Int) -> Bool { isEmpty(row) && emptyRuns.reaching.contains(row) }

  func cellFrame(at row: Int) -> CGRect {
    let frame = rowFrame(at: row)
    return reaches(row) ? stretched(frame, up: emptyRuns.reachUp) : frame
  }

  /// Under the rows, and without touches.
  func cellIndex(at row: Int) -> Int {
    reaches(row) ? (emptyRuns.reachUp ? BakeListCellIndex.reachesUp : BakeListCellIndex.reachesDown) : 0
  }

  /// Calls `body` for each row with a cell in `rect`. It does not look at the closed rows without one.
  func forEachCell(in rect: CGRect, _ body: (Int) -> Void) {
    if let masonryLayout {
      masonryLayout.forEachItem(in: rect.minY, maxY: rect.maxY, body)
      return
    }
    let rows = rowsWithHeight(in: rect)
    guard emptyRows > 0 else {
      for row in rows { body(row) }
      return
    }
    forEachRowWithHeight(in: rows, body)
    let (at, near) = (withRuns(rows), withRuns(rowsWithHeight(in: stretched(rect, up: !emptyRuns.reachUp))))
    func add(_ closed: [Int]) {
      var place = closed.firstPlace(from: near.lowerBound)
      while place < closed.count, closed[place] < near.upperBound {
        let row = closed[place]
        if isEmpty(row) && (at.contains(row) || cellFrame(at: row).intersects(rect)) { body(row) }
        place += 1
      }
    }
    add(shownEmptyRows)
    add(extraEmptyRows)
  }

  func forEachRowWithHeight(in rows: Range<Int>, _ body: (Int) -> Void) {
    var row = rows.lowerBound
    while row < rows.upperBound {
      if isEmpty(row) {
        row = run(of: row).upperBound
      } else {
        body(row)
        row += 1
      }
    }
  }

  /// `rows` with the empty rows next to them. All rows, when each one is empty.
  private func withRuns(_ rows: Range<Int>) -> Range<Int> {
    if emptyRows == itemCount { return 0..<itemCount }
    if rows.isEmpty { return rows }
    let from = isEmpty(rows.lowerBound - 1) ? run(of: rows.lowerBound - 1).lowerBound : rows.lowerBound
    return from..<(isEmpty(rows.upperBound) ? run(of: rows.upperBound).upperBound : rows.upperBound)
  }

  func run(of row: Int) -> Range<Int> {
    // Until the next choice the runs are the old ones.
    emptyRowsChanged ? row..<row + 1 : emptyRuns.run(of: row)
  }

  func viewport(at offset: CGFloat) -> CGRect {
    CGRect(origin: horizontal ? CGPoint(x: offset, y: 0) : CGPoint(x: 0, y: offset), size: CGSize(width: viewportWidth, height: viewportHeight))
  }

  /// Whether a closed run at `top` is inside the viewport. One at its edge is not, unless the list ends there.
  func isInView(_ top: CGFloat, offset: CGFloat) -> Bool {
    let end = offset + viewportExtent
    return (offset <= 0.5 || top > offset + 0.5) && top <= end + 0.5 && (maxScroll - offset <= 0.5 || top < end - 0.5)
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

extension [Int] {
  /// The place of the first row at `row` or behind it, in rows that are in order.
  fileprivate func firstPlace(from row: Int) -> Int {
    var (from, until) = (0, count)
    while from < until {
      let middle = (from + until) / 2
      if self[middle] < row { from = middle + 1 } else { until = middle }
    }
    return from
  }
}

enum BakeListCellIndex {
  static let reachesDown = -1
  static let reachesUp = -2
}

/// What JavaScript hears of the empty rows, each thing once: the `listNews…` to bind `listAsksForItems` to.
struct BakeListEmptyNews {
  private var asks = false

  mutating func next(_ list: BakeListMetrics) -> Int? {
    let asksNow = list.emptyRows > (asks ? 0 : list.emptyRowsWithCell)
    if asksNow == asks { return nil }
    asks = asksNow
    return asksNow ? BakeEventFlagDecoder.listNewsAsk : BakeEventFlagDecoder.listNewsStop
  }
}

#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension BakeListMetrics {
  /// The empty rows that get a cell. The core chooses for the whole list when other rows are empty, so a scroll does
  /// not ask it. False when the cells stay as they are.
  mutating func chooseEmptyRows(offset: CGFloat, slots: Int) -> Bool {
    if emptyRows == 0 && !emptyRowsChanged { return false }
    let rows = rowsWithHeight(in: viewport(at: offset))
    // Taken out while it reads the rows, or its arrays would be copied.
    var empty = BakeListEmptyRuns()
    swap(&empty, &emptyRuns)
    let reached = (empty.reaching, empty.reachUp)
    let isOther = emptyRowsChanged ? askCore(&empty, rows, offset, slots) : follow(&empty, rows, offset, slots)
    swap(&empty, &emptyRuns)
    return isOther || reached != (emptyRuns.reaching, emptyRuns.reachUp)
  }

  /// After a scroll. A closed run that left the screen needs only the cell that tells when it grows.
  private mutating func follow(_ empty: inout BakeListEmptyRuns, _ rows: Range<Int>, _ offset: CGFloat, _ slots: Int) -> Bool {
    empty.look(at: rows, in: self, offset: offset, slots: slots)
    if extraEmptyRows.isEmpty || needs(extraEmptyRows, empty, offset) { return false }
    for row in extraEmptyRows {
      let run = empty.run(of: row)
      let nearest = empty.nearest(to: row, in: self, offset: offset)
      let place = shownEmptyRows.firstPlace(from: run.lowerBound)
      if place < shownEmptyRows.count, run.contains(shownEmptyRows[place]) {
        shownEmptyRows[place] = nearest
      }
    }
    extraEmptyRows.removeAll(keepingCapacity: true)
    return true
  }

  /// Whether a run needs more cells than the one that tells when it grows: one inside the viewport, not at its edge.
  private func needs(_ extra: [Int], _ empty: BakeListEmptyRuns, _ offset: CGFloat) -> Bool {
    !empty.marked.isEmpty || extra.contains { isInView(rowOrigin(at: $0), offset: offset) }
  }

  private mutating func askCore(_ empty: inout BakeListEmptyRuns, _ rows: Range<Int>, _ offset: CGFloat, _ slots: Int) -> Bool {
    emptyRowsChanged = false
    guard emptyRows > 0 else {
      shownEmptyRows.removeAll(keepingCapacity: true)
      extraEmptyRows.removeAll(keepingCapacity: true)
      empty = BakeListEmptyRuns()
      return true
    }
    empty.find(in: self)
    empty.look(at: rows, in: self, offset: offset, slots: slots)
    let limit = empty.rests ? 0 : max(0, slots - empty.inView)
    let room = empty.tops.count + limit
    if empty.chosen.count < room { empty.chosen = Array(repeating: 0, count: room * 3 / 2) }
    let count = bake_native_list_empty_rows(
      empty.runs, empty.tops, empty.tops.count, empty.marked, empty.marked.count,
      Float(offset), Float(viewportExtent), Float(maxScroll), inverted, Float(Self.viewEdge), limit, &empty.chosen, &empty.near
    )
    let lack = Int(empty.near[1]) - Int(empty.near[0]) - limit
    empty.isShort = lack > 0 && empty.knowsHeights && !empty.rests
    empty.short = empty.isShort ? lack : 0
    empty.shortRows.removeAll(keepingCapacity: true)
    // Each run has one row then, in its place.
    if empty.isShort {
      for run in Int(empty.near[0])..<Int(empty.near[1]) { empty.shortRows.append(Int(empty.chosen[run])) }
    }

    empty.speakers.removeAll(keepingCapacity: true)
    empty.extra.removeAll(keepingCapacity: true)
    var place = 0
    for run in empty.tops.indices {
      let from = place
      while place < count, empty.chosen[place] < empty.runs[2 * run + 1] { place += 1 }
      if from == place { continue }
      let nearest = empty.nearest(to: Int(empty.runs[2 * run]), in: self, offset: offset)
      let speaker = empty.chosen[place - 1] == nearest ? place - 1 : from
      empty.speakers.append(Int(empty.chosen[speaker]))
      for other in from..<place where other != speaker { empty.extra.append(Int(empty.chosen[other])) }
    }
    // The core counts a run at the edge as in view. The next step of a scroll would take these cells away again.
    if !needs(empty.extra, empty, offset) { empty.extra.removeAll(keepingCapacity: true) }
    if empty.speakers == shownEmptyRows && empty.extra == extraEmptyRows { return false }
    swap(&empty.speakers, &shownEmptyRows)
    swap(&empty.extra, &extraEmptyRows)
    return true
  }
}

/// The cells of the rows that are 0 high, from one layout to the next.
@MainActor
final class BakeListEmptyCells {
  private var told = BakeListEmptyNews()
  private var looksAgain = false

  /// Before JavaScript runs nobody listens, and the news wait.
  func tell(_ list: BakeListMetrics, _ bind: (@MainActor (Int, Int) -> Void)?) {
    guard let bind, let news = told.next(list) else { return }
    bind(BakeEventFlagDecoder.listAsksForItems, news)
  }

  /// A height that a layout read is certain when JavaScript had its turn. No commit has to come for that: a slot whose
  /// row looks as before brings none. Then other rows get the cells of empty ones, and a list that `lacksSlots` asks.
  func lookAgain(
    _ list: BakeListMetrics, _ cells: some Sequence<BakeListSlotCell>, lacksSlots: Bool, look: @escaping @MainActor () -> Void
  ) {
    let waits = lacksSlots && list.dynamicHeight
    guard waits || list.markedRows > 0, !looksAgain, cells.contains(where: {
      list.isMarked($0.boundRow) || (waits && $0.boundRow >= 0 && !list.isMeasured($0.boundRow))
    }) else { return }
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
