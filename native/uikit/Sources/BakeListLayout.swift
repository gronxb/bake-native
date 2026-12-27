import CoreGraphics
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Feature flags for `<List>`, matching `BAKE_LIST_FLAG_*` in `bake_core.h`.
internal struct BakeListFlags: OptionSet, Hashable, Sendable {
  let rawValue: UInt32

  static let dynamicHeight = BakeListFlags(rawValue: 1 << 0)
  static let stickyToBottom = BakeListFlags(rawValue: 1 << 1)
  static let alignToEnd = BakeListFlags(rawValue: 1 << 2)
  static let inverted = BakeListFlags(rawValue: 1 << 3)
  static let masonry = BakeListFlags(rawValue: 1 << 4)

  var isMasonry: Bool { contains(.masonry) }
  var numColumns: Int { Int(((rawValue >> 5) & 0x3f) + 1) }

  static func masonryFlags(columns: Int, dynamicHeight: Bool = true) -> BakeListFlags {
    let cols = UInt32(max(1, min(64, columns)) - 1)
    var raw = BakeListFlags.masonry.rawValue | (cols << 5)
    if dynamicHeight { raw |= BakeListFlags.dynamicHeight.rawValue }
    return BakeListFlags(rawValue: raw)
  }
}

/// Scroll event payload emitted by `BakeCollectionList` to JS (`events.js`).
internal struct BakeListScrollEvent: Equatable, Sendable {
  let x: CGFloat
  let y: CGFloat
  let contentWidth: CGFloat
  let contentHeight: CGFloat
  let viewportWidth: CGFloat
  let viewportHeight: CGFloat
  let isAtEnd: Bool

  /// Nothing that a listener could see changed.
  func isClose(to other: BakeListScrollEvent) -> Bool {
    let pairs = [
      (x, other.x), (y, other.y), (contentWidth, other.contentWidth), (contentHeight, other.contentHeight),
      (viewportWidth, other.viewportWidth), (viewportHeight, other.viewportHeight),
    ]
    return isAtEnd == other.isAtEnd && pairs.allSatisfy { abs($0 - $1) <= 0.01 }
  }
}

/// Fenwick tree (Binary Indexed Tree) storing per-row extent deltas from `defaultExtent`.
///
/// - Fixed-height mode (`dynamic == false`): O(1) prefix sums, zero per-row storage.
/// - Dynamic-height mode (`dynamic == true`): O(log N) prefix sums and height updates,
///   O(log^2 N) offset lookup, and exact incremental extension on streaming appends.
internal struct BakeHeightIndex: Sendable {
  private(set) var count: Int
  private(set) var defaultExtent: Double
  private(set) var dynamic: Bool
  private var deltas: [Double]
  /// Whether a row was measured. Its height may be equal to the estimate.
  private var measured: [Bool]
  private var bit: [Double]
  /// How many rows are 0 high.
  private(set) var emptyRows = 0
  /// How many of them are to be measured again.
  private(set) var markedRows = 0
  /// The rows that are 0 high are others than before, or are to be measured again.
  var emptyRowsChanged = false

  init(count: Int = 0, defaultExtent: CGFloat = 64.0, dynamic: Bool = false) {
    let n = max(0, count)
    let dh = max(1.0, Double(defaultExtent))
    self.count = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    if dynamic {
      self.deltas = Array(repeating: 0.0, count: n)
      self.measured = Array(repeating: false, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
    } else {
      self.deltas = []
      self.measured = []
      self.bit = []
    }
  }

  func rowExtent(_ row: Int) -> CGFloat {
    guard dynamic, row >= 0, row < count else {
      return CGFloat(defaultExtent)
    }
    return CGFloat(height(row))
  }

  #if DEBUG
  /// How many rows were looked at, for the tests.
  nonisolated(unsafe) static var looks = 0
  #endif

  private func height(_ row: Int) -> Double {
    #if DEBUG
    Self.looks += 1
    #endif
    let height = defaultExtent + deltas[row]
    return height <= 0 ? 0 : max(1.0, height)
  }

  func isEmpty(_ row: Int) -> Bool { emptyRows > 0 && (0..<count).contains(row) && height(row) == 0 }

  /// These rows may have another height now. One that is 0 high may have no cell to say so: it is measured again.
  mutating func measureAgain(_ rows: Range<Int>) {
    guard emptyRows > 0 else { return }
    for row in rows.clamped(to: 0..<count) where measured[row] && height(row) == 0 {
      measured[row] = false
      markedRows += 1
      emptyRowsChanged = true
    }
  }

  private mutating func countEmptyRows() {
    guard emptyRows > 0 else { return }
    emptyRowsChanged = true
    let empty = (0..<count).filter { height($0) == 0 }
    emptyRows = empty.count
    markedRows = empty.filter { !measured[$0] }.count
  }

  private mutating func forgetEmptyRows() {
    emptyRowsChanged = emptyRowsChanged || emptyRows > 0
    emptyRows = 0
    markedRows = 0
  }

  func prefixSum(_ end: Int) -> CGFloat {
    let clamped = max(0, min(count, end))
    if !dynamic {
      return CGFloat(Double(clamped) * defaultExtent)
    }
    var idx = clamped
    var sum = 0.0
    while idx > 0 {
      sum += bit[idx]
      idx &= idx - 1
    }
    return CGFloat(max(0.0, Double(clamped) * defaultExtent + sum))
  }

  var totalExtent: CGFloat {
    prefixSum(count)
  }

  /// Updates `row`'s measured extent. Returns the delta (`hNew - hOld`) if changed by > 0.5pt.
  /// With `mayChange` the row does not count as measured yet.
  @discardableResult
  mutating func setMeasured(row: Int, extent: CGFloat, mayChange: Bool = false) -> CGFloat? {
    guard dynamic, row >= 0, row < count, extent.isFinite, extent >= 0 else {
      return nil
    }
    let nextH = extent == 0 ? 0 : max(1.0, Double(extent))
    let curH = height(row)
    let wasMarked = curH == 0 && !measured[row]
    if !mayChange { measured[row] = true }
    let isMarked = nextH == 0 && !measured[row]
    if (curH == 0) != (nextH == 0) || wasMarked != isMarked {
      emptyRows += (nextH == 0 ? 1 : 0) - (curH == 0 ? 1 : 0)
      markedRows += (isMarked ? 1 : 0) - (wasMarked ? 1 : 0)
      emptyRowsChanged = true
    }
    let diff = nextH - curH
    guard abs(diff) > 0.5 else {
      return nil
    }
    deltas[row] = nextH - defaultExtent
    bitAdd(row + 1, diff)
    if curH == 0 {
      // The empty rows next to it may have grown with it.
      measureAgain(widened(row..<(row + 1)))
    }
    return CGFloat(diff)
  }

  /// `rows` with the empty rows next to them.
  func widened(_ rows: Range<Int>) -> Range<Int> {
    guard emptyRows > 0 else { return rows }
    var (from, until) = (rows.lowerBound, rows.upperBound)
    while isEmpty(from - 1) { from -= 1 }
    while isEmpty(until) { until += 1 }
    return from..<until
  }

  func isMeasured(_ row: Int) -> Bool {
    dynamic && row >= 0 && row < count && measured[row]
  }

  /// Rows came or went and there are `nextCount` now: the measured extents go with their rows.
  mutating func apply(_ rows: BakeListRows, count nextCount: Int) {
    count = nextCount
    guard dynamic else { return }
    deltas = rows.move(deltas, fill: 0.0, count: nextCount)
    measured = rows.move(measured, fill: false, count: nextCount)
    rebuildBit()
    countEmptyRows()
  }

  /// Resizes item count / default extent, preserving existing measured extents when `dynamic`
  /// and `defaultExtent` remain unchanged.
  mutating func resize(count nextCount: Int, defaultExtent nextDefault: CGFloat, dynamic nextDynamic: Bool) {
    let n = max(0, nextCount)
    let dh = max(1.0, Double(nextDefault))
    if !nextDynamic {
      self.count = n
      self.defaultExtent = dh
      self.dynamic = false
      forgetEmptyRows()
      if !deltas.isEmpty { deltas.removeAll(keepingCapacity: false) }
      if !measured.isEmpty { measured.removeAll(keepingCapacity: false) }
      if !bit.isEmpty { bit.removeAll(keepingCapacity: false) }
      return
    }
    if !self.dynamic || abs(dh - self.defaultExtent) > 0.01 {
      self.count = n
      self.defaultExtent = dh
      self.dynamic = true
      forgetEmptyRows()
      self.deltas = Array(repeating: 0.0, count: n)
      self.measured = Array(repeating: false, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
      return
    }
    let oldCount = self.count
    if n == oldCount {
      return
    }
    if n < oldCount {
      deltas.removeLast(oldCount - n)
      measured.removeLast(oldCount - n)
      bit.removeLast(oldCount - n)
      self.count = n
      countEmptyRows()
      return
    }
    // Growing in dynamic mode: preserve existing measured rows and extend BIT.
    deltas.append(contentsOf: repeatElement(0.0, count: n - oldCount))
    measured.append(contentsOf: repeatElement(false, count: n - oldCount))
    self.count = n
    if oldCount == 0 {
      bit = Array(repeating: 0.0, count: n + 1)
    } else if n - oldCount <= 64 {
      bit.reserveCapacity(n + 1)
      for j in (oldCount + 1)...n {
        let parentStart = j - (j & -j)
        var sum = 0.0
        var k = j - 1
        while k > parentStart {
          sum += bit[k]
          k -= (k & -k)
        }
        bit.append(sum)
      }
    } else {
      rebuildBit()
    }
  }

  /// Largest row index `i` (`0 <= i < count`) with `prefixSum(i) <= offset`
  /// (returns `count` if `offset >= totalExtent`).
  func rowAtOffset(_ offset: CGFloat) -> Int {
    if count == 0 || offset <= 0 {
      return 0
    }
    if !dynamic {
      let idx = Int(floor(Double(offset) / defaultExtent))
      return min(count, max(0, idx))
    }
    if offset >= totalExtent {
      return count
    }
    var lo = 0
    var hi = count
    while lo + 1 < hi {
      let mid = lo + (hi - lo) / 2
      if prefixSum(mid) <= offset {
        lo = mid
      } else {
        hi = mid
      }
    }
    return lo
  }

  private mutating func bitAdd(_ startIdx: Int, _ delta: Double) {
    var idx = startIdx
    let n = count
    while idx <= n {
      bit[idx] += delta
      idx += idx & -idx
    }
  }

  private mutating func rebuildBit() {
    bit = Array(repeating: 0.0, count: count + 1)
    guard count > 0 else { return }
    for i in 1...count {
      bit[i] += deltas[i - 1]
      let parent = i + (i & -i)
      if parent <= count {
        bit[parent] += bit[i]
      }
    }
  }
}

/// Pure, unit-testable layout and timeline metrics engine for `<List>`.
///
/// Unified top-down content coordinate system shared across Web, GPUI, iOS, and Android:
/// - `totalHeight = sum(heights[0..<itemCount])`
/// - `contentHeight = (alignToEnd || inverted) ? max(totalHeight, viewportHeight) : totalHeight`
/// - `maxScroll = max(0, contentHeight - viewportHeight)`
/// - Normal (`!inverted`): `topPad = (alignToEnd && totalHeight < viewportHeight) ? (viewportHeight - totalHeight) : 0`,
///   `rowTop(i) = topPad + prefixSum(i)`.
/// - Inverted (`inverted`): `rowTop(i) = contentHeight - prefixSum(i + 1)` so row 0 sits flush at the bottom
///   (`scrollY == maxScroll`) and older rows stack upward.
internal struct BakeListMetrics: Sendable {
  static let stickyBottomThreshold: CGFloat = 24.0

  private(set) var itemCount: Int = 0
  private(set) var estimatedItemExtent: CGFloat = 64.0
  private(set) var horizontal: Bool = false
  private(set) var flags: BakeListFlags = []
  private(set) var columnGap: CGFloat = 0
  private(set) var rowGap: CGFloat = 0
  private(set) var viewportWidth: CGFloat = 0
  private(set) var viewportHeight: CGFloat = 0
  private(set) var scrollOffset: CGFloat = 0
  private(set) var isPinnedToBottom: Bool = false
  private(set) var initializedSticky: Bool = false
  /// The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That ends
  /// when the reader scrolls, and when rows came or went between the row there and the one that keeps its place.
  private var holdsTop = false

  private var heights = BakeHeightIndex(count: 0, defaultExtent: 64.0, dynamic: false)
  internal var masonryLayout: BakeMasonryLayout?
  /// The rows that are 0 high and have a cell, in order. UICollectionView would make one for each of them.
  var shownEmptyRows: [Int] = []
  /// More of them, in order, for a run on the screen or one that is to be measured again.
  var extraEmptyRows: [Int] = []
  /// What the core was asked last. It keeps its memory for the next choice.
  var emptyRuns = BakeListEmptyRuns()

  var emptyRows: Int { heights.emptyRows }
  var markedRows: Int { heights.markedRows }
  var emptyRowsChanged: Bool {
    get { heights.emptyRowsChanged }
    set { heights.emptyRowsChanged = newValue }
  }

  func isEmpty(_ row: Int) -> Bool { heights.isEmpty(row) }

  func isMeasured(_ row: Int) -> Bool {
    if let masonryLayout { return masonryLayout.isMeasured(row) }
    return heights.isMeasured(row)
  }

  func isMarked(_ row: Int) -> Bool { heights.isEmpty(row) && !heights.isMeasured(row) }

  mutating func measureAgain(_ rows: Range<Int>) { heights.measureAgain(rows) }

  /// The offset goes along with what grows below the viewport's upper edge, so that its lower edge stays.
  var holdsLowerEdge: Bool { inverted || (stickyToBottom && !holdsTop) }

  var dynamicHeight: Bool { flags.contains(.dynamicHeight) }
  var stickyToBottom: Bool { flags.contains(.stickyToBottom) }
  var alignToEnd: Bool { flags.contains(.alignToEnd) }
  var inverted: Bool { flags.contains(.inverted) }
  var isMasonry: Bool { flags.isMasonry }

  var viewportExtent: CGFloat { horizontal ? viewportWidth : viewportHeight }

  var totalExtent: CGFloat {
    if let masonryLayout { return masonryLayout.totalExtent }
    return heights.totalExtent
  }

  var contentExtent: CGFloat {
    let total = totalExtent
    if alignToEnd || inverted {
      return max(total, viewportExtent)
    }
    return total
  }

  var contentSize: CGSize {
    if horizontal {
      return CGSize(width: contentExtent, height: max(0, viewportHeight))
    } else {
      return CGSize(width: max(0, viewportWidth), height: contentExtent)
    }
  }

  /// A `stickyToBottom` list at its end goes along with that end, whatever changes.
  var followsItsEnd: Bool { stickyToBottom && isPinnedToBottom }

  var maxScroll: CGFloat {
    max(0, contentExtent - viewportExtent)
  }

  func isAtBottom(scrollOffset offset: CGFloat) -> Bool {
    let ms = maxScroll
    return ms <= 0.5 || (ms - offset) <= Self.stickyBottomThreshold
  }

  func rowExtent(at row: Int) -> CGFloat {
    if let masonryLayout { return masonryLayout.itemExtent(at: row) }
    return heights.rowExtent(row)
  }

  func prefixSum(_ end: Int) -> CGFloat {
    heights.prefixSum(end)
  }

  /// Main-axis content-space origin of `row` (`rowTop(row)` for vertical, `rowLeft(row)` for horizontal).
  func rowOrigin(at row: Int) -> CGFloat {
    if let masonryLayout { return masonryLayout.itemTop(at: row) }
    if inverted {
      return max(0, contentExtent - heights.prefixSum(row + 1))
    }
    let total = totalExtent
    let topPad = (alignToEnd && total < viewportExtent) ? max(0, viewportExtent - total) : 0
    return topPad + heights.prefixSum(row)
  }

  func rowContentOriginPoint(at row: Int) -> CGPoint {
    if let masonryLayout { return masonryLayout.itemOrigin(at: row, viewportWidth: viewportWidth) }
    let origin = rowOrigin(at: row)
    return horizontal ? CGPoint(x: origin, y: 0) : CGPoint(x: 0, y: origin)
  }

  func rowFrame(at row: Int) -> CGRect {
    if let masonryLayout { return masonryLayout.itemFrame(at: row, viewportWidth: viewportWidth) }
    let origin = rowOrigin(at: row)
    let extent = rowExtent(at: row)
    if horizontal {
      return CGRect(x: origin, y: 0, width: extent, height: max(1, viewportHeight))
    } else {
      return CGRect(x: 0, y: origin, width: max(1, viewportWidth), height: extent)
    }
  }

  /// Computes the exact main-axis scroll offset for `ListHandle.scrollToIndex(index)`
  /// using measured Fenwick-tree offsets and unified `inverted` alignment.
  func scrollOffsetForIndex(_ index: Int) -> CGFloat {
    guard itemCount > 0 else { return 0 }
    let idx = max(0, min(itemCount - 1, index))
    let top = rowOrigin(at: idx)
    let rawTarget: CGFloat = if inverted {
      top + rowExtent(at: idx) - viewportExtent
    } else {
      top
    }
    return max(0, min(maxScroll, rawTarget))
  }

  /// Rows came or went and there are `count` now. The measured extents go with their rows, and the row
  /// that the core chose keeps its place. The core chose by the `flags` of the same commit, which the list gets later.
  /// Returns the new scroll offset.
  @discardableResult
  mutating func apply(
    _ rows: BakeListRows, count: Int, currentScrollOffset: CGFloat, onItsWay: Bool = false,
    flags next: BakeListFlags? = nil
  ) -> CGFloat {
    if masonryLayout != nil {
      scrollOffset = masonryLayout!.apply(
        rows, count: count, scrollY: currentScrollOffset, viewportHeight: viewportExtent
      )
      itemCount = count
      return scrollOffset
    }
    let next = next ?? flags
    if !next.contains(.stickyToBottom) { isPinnedToBottom = false }
    let distance = rows.keepsRow ? rowOrigin(at: rows.oldRow) - currentScrollOffset : 0
    if holdsTop {
      let upper = heights.rowAtOffset(currentScrollOffset - rowOrigin(at: 0) + Self.viewEdge)
      holdsTop = rows.keepsRow && !rows.changeBetween(upper, rows.oldRow)
    }
    heights.apply(rows, count: count)
    itemCount = count
    let end = maxScroll
    let target: CGFloat = if followsItsEnd && !onItsWay {
      end
    } else if rows.atStart {
      next.isDisjoint(with: [.inverted, .stickyToBottom]) ? 0 : end
    } else if rows.keepsRow {
      rowOrigin(at: rows.newRow) - distance
    } else {
      currentScrollOffset
    }
    scrollOffset = max(0, min(end, target))
    return scrollOffset
  }

  /// Whether every row in view has its own height, so that nothing there moves the goal of a scroll any more.
  func hasItsHeights(at offset: CGFloat) -> Bool {
    guard dynamicHeight else { return true }
    if let masonryLayout {
      return masonryLayout.items(in: offset, maxY: offset + viewportExtent).allSatisfy(masonryLayout.isMeasured)
    }
    let rect = viewport(at: offset)
    if markedRows > 0 { return visibleRowRange(in: rect).allSatisfy(heights.isMeasured) }
    var known = true
    forEachRowWithHeight(in: rowsWithHeight(in: rect)) { if !heights.isMeasured($0) { known = false } }
    return known
  }

  /// Contiguous range of row indices intersecting `rect` in content space, with the empty rows at its edges.
  func visibleRowRange(in rect: CGRect) -> Range<Int> {
    if heights.emptyRows == itemCount { return 0..<itemCount }
    let rows = rowsWithHeight(in: rect)
    return rows.isEmpty ? rows : heights.widened(rows)
  }

  /// The same without those at its edges. There may be some between the rows.
  func rowsWithHeight(in rect: CGRect) -> Range<Int> {
    guard itemCount > 0 else { return 0..<0 }
    let minCoord = horizontal ? rect.minX : rect.minY
    let maxCoord = horizontal ? rect.maxX : rect.maxY
    guard maxCoord > minCoord else { return 0..<0 }
    let total = totalExtent
    guard total > 0 else { return 0..<0 }

    if inverted {
      let ce = contentExtent
      let distStart = max(0, ce - maxCoord)
      let distEnd = max(0, ce - minCoord)
      if distEnd <= 0 || distStart >= total { return 0..<0 }
      var start = heights.rowAtOffset(distStart)
      while start < itemCount && heights.prefixSum(start + 1) <= distStart {
        start = isEmpty(start) ? run(of: start).upperBound : start + 1
      }
      var end = min(itemCount, heights.rowAtOffset(distEnd) + 1)
      while end > start && heights.prefixSum(end - 1) >= distEnd {
        end = isEmpty(end - 1) ? run(of: end - 1).lowerBound : end - 1
      }
      return start..<max(start, end)
    }

    let topPad = (alignToEnd && total < viewportExtent) ? max(0, viewportExtent - total) : 0
    let relStart = max(0, minCoord - topPad)
    let relEnd = max(0, maxCoord - topPad)
    if relEnd <= 0 || relStart >= total { return 0..<0 }
    var start = heights.rowAtOffset(relStart)
    while start < itemCount && heights.prefixSum(start + 1) <= relStart {
      start = isEmpty(start) ? run(of: start).upperBound : start + 1
    }
    var end = min(itemCount, heights.rowAtOffset(relEnd) + 1)
    while end > start && heights.prefixSum(end - 1) >= relEnd {
      end = isEmpty(end - 1) ? run(of: end - 1).lowerBound : end - 1
    }
    return start..<max(start, end)
  }

  /// Updates configuration (`itemCount`, `itemHeight`, `horizontal`, `flags`, `columnGap`, `rowGap`) and returns
  /// the desired scroll offset along the main axis.
  @discardableResult
  mutating func syncConfig(
    itemCount nextCount: Int,
    itemHeight nextHeight: CGFloat,
    horizontal nextHorizontal: Bool,
    flags nextFlags: BakeListFlags,
    currentScrollOffset: CGFloat,
    columnGap nextColGap: CGFloat = 0,
    rowGap nextRowGap: CGFloat = 0
  ) -> CGFloat {
    let clampedCount = max(0, nextCount)
    let clampedHeight = max(1, nextHeight)
    let oldCount = itemCount
    let oldContent = contentExtent
    let wasSticky = stickyToBottom
    let wasInverted = inverted

    itemCount = clampedCount
    estimatedItemExtent = clampedHeight
    horizontal = nextHorizontal
    flags = nextFlags
    columnGap = max(0, nextColGap)
    rowGap = max(0, nextRowGap)
    scrollOffset = max(0, currentScrollOffset)

    if nextFlags.isMasonry {
      isPinnedToBottom = false
      if masonryLayout != nil {
        scrollOffset = masonryLayout!.syncConfig(
          count: clampedCount,
          defaultExtent: clampedHeight,
          dynamic: dynamicHeight,
          numColumns: nextFlags.numColumns,
          columnGap: columnGap,
          rowGap: rowGap,
          scrollY: scrollOffset,
          viewportHeight: viewportExtent,
          edge: Self.viewEdge
        )
      } else {
        masonryLayout = BakeMasonryLayout(
          count: clampedCount,
          defaultExtent: clampedHeight,
          dynamic: dynamicHeight,
          numColumns: nextFlags.numColumns,
          columnGap: columnGap,
          rowGap: rowGap
        )
        scrollOffset = min(maxScroll, max(0, scrollOffset))
      }
      return scrollOffset
    }
    masonryLayout = nil

    if stickyToBottom && !wasSticky {
      isPinnedToBottom = true
      initializedSticky = false
    } else if !stickyToBottom {
      isPinnedToBottom = false
    }
    if inverted && !wasInverted {
      initializedSticky = false
    }

    heights.resize(count: clampedCount, defaultExtent: clampedHeight, dynamic: dynamicHeight)

    if clampedCount == 0 {
      scrollOffset = 0
      return 0
    }

    let newContent = contentExtent
    let newMax = maxScroll

    if (stickyToBottom || inverted) && !initializedSticky && viewportExtent > 0 {
      scrollOffset = newMax
      if stickyToBottom { isPinnedToBottom = true }
      initializedSticky = true
    } else if stickyToBottom && isPinnedToBottom && clampedCount > oldCount {
      scrollOffset = newMax
    } else if inverted && clampedCount != oldCount && !isPinnedToBottom && viewportExtent > 0 {
      // Older rows came or went above the screen: an inverted list counts from its end.
      scrollOffset = min(newMax, max(0, scrollOffset + newContent - oldContent))
    } else {
      scrollOffset = min(newMax, max(0, scrollOffset))
    }

    return scrollOffset
  }

  /// Updates viewport dimensions and returns the desired scroll offset along the main axis.
  @discardableResult
  mutating func setViewport(size: CGSize, currentScrollOffset: CGFloat) -> CGFloat {
    viewportWidth = max(0, size.width)
    viewportHeight = max(0, size.height)
    scrollOffset = max(0, currentScrollOffset)
    let newMax = maxScroll
    if (stickyToBottom || inverted) && !initializedSticky && viewportExtent > 0 && itemCount > 0 {
      scrollOffset = newMax
      if stickyToBottom { isPinnedToBottom = true }
      initializedSticky = true
    } else if stickyToBottom && isPinnedToBottom && viewportExtent > 0 {
      scrollOffset = newMax
    } else {
      scrollOffset = min(newMax, max(0, scrollOffset))
    }
    return scrollOffset
  }

  /// Records a measured extent for `row` in dynamic-height mode and computes the anchored scroll offset.
  /// `mayChange`: the slot was read before a commit confirmed it, so the next height still is the first one.
  /// `onItsWay`: the list is not at its end yet, it still scrolls there.
  @discardableResult
  mutating func recordMeasuredExtent(
    row: Int,
    extent: CGFloat,
    currentScrollOffset: CGFloat,
    mayChange: Bool = false,
    onItsWay: Bool = false
  ) -> (changed: Bool, nextScrollOffset: CGFloat, delta: CGFloat) {
    scrollOffset = max(0, currentScrollOffset)
    guard dynamicHeight, row >= 0, row < itemCount, extent.isFinite, extent >= 0 else {
      return (false, scrollOffset, 0)
    }
    if masonryLayout != nil {
      let result = masonryLayout!.setMeasured(
        row: row, extent: extent, scrollY: scrollOffset, viewportHeight: viewportExtent,
        edge: Self.viewEdge, mayChange: mayChange
      )
      scrollOffset = result.nextScrollOffset
      return result
    }
    let pushes = pushesContent(row)
    guard let delta = heights.setMeasured(row: row, extent: extent, mayChange: mayChange) else {
      return (false, scrollOffset, 0)
    }
    let newMax = maxScroll
    if followsItsEnd && !onItsWay {
      scrollOffset = newMax
    } else if pushes {
      scrollOffset = min(newMax, max(0, scrollOffset + delta))
    } else {
      scrollOffset = min(newMax, max(0, scrollOffset))
    }
    return (true, scrollOffset, delta)
  }

  /// Whether the offset goes along with a new extent of `row`, so that the rows in view stay.
  private func pushesContent(_ row: Int) -> Bool {
    let top = rowOrigin(at: row)
    let bottom = top + rowExtent(at: row)
    // A row without a height at the edge where the list starts is not in view, unless the list is at its start.
    if heights.isEmpty(row) {
      if !holdsLowerEdge { return scrollOffset > 0 && top <= scrollOffset + Self.viewEdge }
      return maxScroll - scrollOffset <= 0.5 || bottom < scrollOffset + viewportExtent - Self.viewEdge
    }
    // From its end a list holds lower edges. A row that the lower edge cuts grows below the reader.
    if holdsLowerEdge { return bottom <= scrollOffset + viewportExtent + Self.viewEdge }
    // The estimate of a row was never on the screen, so its first height moves nothing below it.
    // A row that grows later keeps its own top, where it is the first one in view.
    return top < scrollOffset && !(heights.isMeasured(row) && bottom > scrollOffset + Self.viewEdge)
  }

  /// Called when the user drags or scrolls to `offset` along the main axis.
  @discardableResult
  mutating func onUserScroll(offset: CGFloat) -> Bool {
    holdsTop = false
    let clamped = min(maxScroll, max(0, offset))
    scrollOffset = clamped
    if stickyToBottom {
      isPinnedToBottom = isAtBottom(scrollOffset: clamped)
      initializedSticky = true
    } else if inverted {
      initializedSticky = true
    }
    return isAtBottom(scrollOffset: clamped)
  }

  /// Called on programmatic `scrollTo` along the main axis.
  @discardableResult
  mutating func onProgrammaticScroll(offset: CGFloat) -> CGFloat {
    holdsTop = true
    let clamped = min(maxScroll, max(0, offset))
    scrollOffset = clamped
    if stickyToBottom {
      isPinnedToBottom = isAtBottom(scrollOffset: clamped)
      initializedSticky = true
    } else if inverted {
      initializedSticky = true
    }
    return clamped
  }

  func scrollEvent(offset: CGPoint) -> BakeListScrollEvent {
    let cs = contentSize
    let mainOffset = horizontal ? offset.x : offset.y
    return BakeListScrollEvent(
      x: max(0, offset.x),
      y: max(0, offset.y),
      contentWidth: max(cs.width, viewportWidth),
      contentHeight: max(cs.height, viewportHeight),
      viewportWidth: viewportWidth,
      viewportHeight: viewportHeight,
      isAtEnd: isAtBottom(scrollOffset: mainOffset)
    )
  }
}
