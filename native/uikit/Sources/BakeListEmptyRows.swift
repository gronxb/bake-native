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

/// What JavaScript hears of the empty rows, each thing once: the rows to bind `listAsksForItems` to.
struct BakeListEmptyNews {
  private var asks = false
  private var toldShort = false

  mutating func next(_ list: BakeListMetrics) -> [Int] {
    var news: [Int] = []
    let asksNow = list.emptyRows > (asks ? 0 : list.shownEmptyRows.count)
    if asksNow != asks { news.append(asksNow ? 0 : 1) }
    asks = asksNow
    if list.emptyRuns.isShort && !toldShort {
      toldShort = true
      news.append(2)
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

/// Tells the core where the slots and the content of a list are, once for each change.
@MainActor
final class BakeListCoreReports {
  /// The core places a slot in page coordinates (client rects, accessibility frames, layout dump,
  /// hit-testing) at the exact content-space origin `(x, y)` reported here (`row < 0` marks unbound).
  var onSlotLayout: (@MainActor (UIView, Int, CGPoint) -> Void)?
  var onContentSize: (@MainActor (CGSize) -> Void)?
  private var slotLayouts: [ObjectIdentifier: (row: Int, origin: CGPoint)] = [:]
  private var contentSize = CGSize(width: -1, height: -1)

  func slot(_ view: UIView, row: Int, origin: CGPoint = .zero) {
    let origin = row < 0 ? .zero : origin
    if let last = slotLayouts[ObjectIdentifier(view)], last.row == row,
       abs(last.origin.x - origin.x) <= 0.01, abs(last.origin.y - origin.y) <= 0.01
    { return }
    slotLayouts[ObjectIdentifier(view)] = (row, origin)
    onSlotLayout?(view, row, origin)
  }

  func forget(_ view: UIView) { slotLayouts[ObjectIdentifier(view)] = nil }

  func content(_ size: CGSize) {
    guard abs(size.width - contentSize.width) > 0.01 || abs(size.height - contentSize.height) > 0.01 else { return }
    contentSize = size
    onContentSize?(size)
  }
}
#endif
