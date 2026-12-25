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
  private var bit: [Double]

  init(count: Int = 0, defaultExtent: CGFloat = 64.0, dynamic: Bool = false) {
    let n = max(0, count)
    let dh = max(1.0, Double(defaultExtent))
    self.count = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    if dynamic {
      self.deltas = Array(repeating: 0.0, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
    } else {
      self.deltas = []
      self.bit = []
    }
  }

  func rowExtent(_ row: Int) -> CGFloat {
    guard dynamic, row >= 0, row < count else {
      return CGFloat(defaultExtent)
    }
    return CGFloat(max(1.0, defaultExtent + deltas[row]))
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
  @discardableResult
  mutating func setMeasured(row: Int, extent: CGFloat) -> CGFloat? {
    guard dynamic, row >= 0, row < count, extent.isFinite, extent > 0 else {
      return nil
    }
    let nextH = max(1.0, Double(extent))
    let curH = max(1.0, defaultExtent + deltas[row])
    let diff = nextH - curH
    guard abs(diff) > 0.5 else {
      return nil
    }
    deltas[row] = nextH - defaultExtent
    bitAdd(row + 1, diff)
    return CGFloat(diff)
  }

  /// Shifts all measured extents right by `delta` (when items are prepended at index 0),
  /// filling `0..<delta` with `defaultExtent` (0 delta).
  mutating func prepend(delta: Int) {
    guard delta > 0 else { return }
    let nextCount = count + delta
    if !dynamic {
      count = nextCount
      return
    }
    var nextDeltas = Array(repeating: 0.0, count: nextCount)
    for i in 0..<count {
      nextDeltas[i + delta] = deltas[i]
    }
    count = nextCount
    deltas = nextDeltas
    rebuildBit()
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
      if !deltas.isEmpty { deltas.removeAll(keepingCapacity: false) }
      if !bit.isEmpty { bit.removeAll(keepingCapacity: false) }
      return
    }
    if !self.dynamic || abs(dh - self.defaultExtent) > 0.01 {
      self.count = n
      self.defaultExtent = dh
      self.dynamic = true
      self.deltas = Array(repeating: 0.0, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
      return
    }
    let oldCount = self.count
    if n == oldCount {
      return
    }
    if n < oldCount {
      deltas.removeLast(oldCount - n)
      bit.removeLast(oldCount - n)
      self.count = n
      return
    }
    // Growing in dynamic mode: preserve existing measured rows and extend BIT.
    deltas.append(contentsOf: repeatElement(0.0, count: n - oldCount))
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

/// The border and padding of a `<List>` on each side, in points.
internal struct BakeListInsets: Equatable, Sendable {
  static let zero = BakeListInsets(top: 0, right: 0, bottom: 0, left: 0)
  let top: CGFloat
  let right: CGFloat
  let bottom: CGFloat
  let left: CGFloat
}

/// Pure, unit-testable layout and timeline metrics engine for `<List>`.
///
/// Unified top-down content coordinate system shared across Web, GPUI, iOS, and Android:
/// - `totalHeight = startInset + sum(heights[0..<itemCount]) + endInset`: the insets are the list's border and
///   padding, which scroll with the rows.
/// - `contentHeight = (alignToEnd || inverted) ? max(totalHeight, viewportHeight) : totalHeight`
/// - `maxScroll = max(0, contentHeight - viewportHeight)`
/// - Normal (`!inverted`): `topPad = (alignToEnd && totalHeight < viewportHeight) ? (viewportHeight - totalHeight) : 0`,
///   `rowTop(i) = startInset + topPad + prefixSum(i)`.
/// - Inverted (`inverted`): `rowTop(i) = contentHeight - endInset - prefixSum(i + 1)` so row 0 sits at the bottom
///   (`scrollY == maxScroll`) and older rows stack upward.
internal struct BakeListMetrics: Sendable {
  static let stickyBottomThreshold: CGFloat = 24.0

  private(set) var itemCount: Int = 0
  private(set) var estimatedItemExtent: CGFloat = 64.0
  private(set) var horizontal: Bool = false
  private(set) var flags: BakeListFlags = []
  private(set) var viewportWidth: CGFloat = 0
  private(set) var viewportHeight: CGFloat = 0
  private(set) var scrollOffset: CGFloat = 0
  private(set) var isPinnedToBottom: Bool = false
  /// The border and padding of the list's style, as the core resolved them.
  private(set) var insets: BakeListInsets = .zero
  private(set) var initializedSticky: Bool = false

  private var heights = BakeHeightIndex(count: 0, defaultExtent: 64.0, dynamic: false)

  var dynamicHeight: Bool { flags.contains(.dynamicHeight) }
  var stickyToBottom: Bool { flags.contains(.stickyToBottom) }
  var alignToEnd: Bool { flags.contains(.alignToEnd) }
  var inverted: Bool { flags.contains(.inverted) }

  var viewportExtent: CGFloat { horizontal ? viewportWidth : viewportHeight }

  private var startInset: CGFloat { horizontal ? insets.left : insets.top }
  private var endInset: CGFloat { horizontal ? insets.right : insets.bottom }

  /// The rows with the insets around them.
  var totalExtent: CGFloat { startInset + heights.totalExtent + endInset }

  /// What is before row 0 of a list that is not inverted: the inset, and the free space of a short list at the end.
  private var lead: CGFloat {
    startInset + (alignToEnd ? max(0, viewportExtent - totalExtent) : 0)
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

  var maxScroll: CGFloat {
    max(0, contentExtent - viewportExtent)
  }

  func isAtBottom(scrollOffset offset: CGFloat) -> Bool {
    let ms = maxScroll
    return ms <= 0.5 || (ms - offset) <= Self.stickyBottomThreshold
  }

  func rowExtent(at row: Int) -> CGFloat {
    heights.rowExtent(row)
  }

  func prefixSum(_ end: Int) -> CGFloat {
    heights.prefixSum(end)
  }

  /// Main-axis content-space origin of `row` (`rowTop(row)` for vertical, `rowLeft(row)` for horizontal).
  func rowOrigin(at row: Int) -> CGFloat {
    if inverted {
      return max(0, contentExtent - endInset - heights.prefixSum(row + 1))
    }
    return lead + heights.prefixSum(row)
  }

  func rowContentOriginPoint(at row: Int) -> CGPoint {
    let origin = rowOrigin(at: row)
    return horizontal ? CGPoint(x: origin, y: insets.top) : CGPoint(x: insets.left, y: origin)
  }

  func rowSize(at row: Int) -> CGSize {
    let extent = rowExtent(at: row)
    if horizontal {
      return CGSize(width: extent, height: max(1, viewportHeight - insets.top - insets.bottom))
    } else {
      return CGSize(width: max(1, viewportWidth - insets.left - insets.right), height: extent)
    }
  }

  func rowFrame(at row: Int) -> CGRect {
    CGRect(origin: rowContentOriginPoint(at: row), size: rowSize(at: row))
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

  /// Shifts measured extents right by `delta` when `delta` items are prepended at index 0,
  /// updates `itemCount`, and preserves the visible scroll anchor for normal and inverted lists.
  @discardableResult
  mutating func prepend(delta: Int, currentScrollOffset: CGFloat? = nil) -> CGFloat {
    if let currentScrollOffset {
      scrollOffset = max(0, currentScrollOffset)
    }
    guard delta > 0, itemCount > 0 else {
      return scrollOffset
    }
    let oldContent = contentExtent
    heights.prepend(delta: delta)
    itemCount = heights.count
    let newContent = contentExtent
    let newMax = maxScroll
    if stickyToBottom && isPinnedToBottom {
      scrollOffset = newMax
    } else if !inverted && !isPinnedToBottom {
      let added = max(0, newContent - oldContent)
      scrollOffset = max(0, min(newMax, scrollOffset + added))
    } else {
      scrollOffset = max(0, min(newMax, scrollOffset))
    }
    return scrollOffset
  }

  /// Contiguous range of row indices intersecting `rect` in content space.
  func visibleRowRange(in rect: CGRect) -> Range<Int> {
    guard itemCount > 0 else { return 0..<0 }
    let minCoord = horizontal ? rect.minX : rect.minY
    let maxCoord = horizontal ? rect.maxX : rect.maxY
    guard maxCoord > minCoord else { return 0..<0 }
    let total = heights.totalExtent
    guard total > 0 else { return 0..<0 }

    if inverted {
      let ce = contentExtent - endInset
      let distStart = max(0, ce - maxCoord)
      let distEnd = max(0, ce - minCoord)
      if distEnd <= 0 || distStart >= total { return 0..<0 }
      var start = heights.rowAtOffset(distStart)
      while start < itemCount && heights.prefixSum(start + 1) <= distStart {
        start += 1
      }
      var end = min(itemCount, heights.rowAtOffset(distEnd) + 1)
      while end > start && heights.prefixSum(end - 1) >= distEnd {
        end -= 1
      }
      return start..<max(start, end)
    }

    let relStart = max(0, minCoord - lead)
    let relEnd = max(0, maxCoord - lead)
    if relEnd <= 0 || relStart >= total { return 0..<0 }
    var start = heights.rowAtOffset(relStart)
    while start < itemCount && heights.prefixSum(start + 1) <= relStart {
      start += 1
    }
    var end = min(itemCount, heights.rowAtOffset(relEnd) + 1)
    while end > start && heights.prefixSum(end - 1) >= relEnd {
      end -= 1
    }
    return start..<max(start, end)
  }

  /// Updates configuration (`itemCount`, `itemHeight`, `horizontal`, `flags`) and returns
  /// the desired scroll offset along the main axis.
  @discardableResult
  mutating func syncConfig(
    itemCount nextCount: Int,
    itemHeight nextHeight: CGFloat,
    horizontal nextHorizontal: Bool,
    flags nextFlags: BakeListFlags,
    currentScrollOffset: CGFloat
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
    scrollOffset = max(0, currentScrollOffset)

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
    } else if inverted && clampedCount > oldCount && !isPinnedToBottom && viewportExtent > 0 {
      let added = max(0, newContent - oldContent)
      scrollOffset = min(newMax, max(0, scrollOffset + added))
    } else {
      scrollOffset = min(newMax, max(0, scrollOffset))
    }

    return scrollOffset
  }

  /// Updates the insets and returns the desired scroll offset along the main axis: the offset stays (CSSOM View),
  /// within the end of the scroll, and a list that is pinned to the bottom stays there.
  mutating func setInsets(_ next: BakeListInsets, currentScrollOffset: CGFloat) -> CGFloat {
    insets = next
    scrollOffset = isPinnedToBottom ? maxScroll : min(maxScroll, max(0, currentScrollOffset))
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
  @discardableResult
  mutating func recordMeasuredExtent(
    row: Int,
    extent: CGFloat,
    currentScrollOffset: CGFloat
  ) -> (changed: Bool, nextScrollOffset: CGFloat, delta: CGFloat) {
    scrollOffset = max(0, currentScrollOffset)
    guard dynamicHeight, row >= 0, row < itemCount, extent.isFinite, extent > 0 else {
      return (false, scrollOffset, 0)
    }
    let oldTop = rowOrigin(at: row)
    guard let delta = heights.setMeasured(row: row, extent: extent) else {
      return (false, scrollOffset, 0)
    }
    let newMax = maxScroll
    if stickyToBottom && isPinnedToBottom {
      scrollOffset = newMax
    } else if oldTop < scrollOffset {
      scrollOffset = min(newMax, max(0, scrollOffset + delta))
    } else {
      scrollOffset = min(newMax, max(0, scrollOffset))
    }
    return (true, scrollOffset, delta)
  }

  /// Called when the user drags or scrolls to `offset` along the main axis.
  @discardableResult
  mutating func onUserScroll(offset: CGFloat) -> Bool {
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

#if canImport(UIKit)
@MainActor
internal final class BakeListCollectionLayout: UICollectionViewLayout {
  weak var list: BakeCollectionList?
  var pendingContentOffsetAdjustment: CGPoint = .zero
  var pendingTargetContentOffset: CGPoint?

  override var collectionViewContentSize: CGSize {
    guard let list else { return .zero }
    return list.computedContentSize()
  }

  override func prepare() {
    super.prepare()
    list?.syncMetricsViewportIfNeeded()
  }

  override func invalidateLayout(with context: UICollectionViewLayoutInvalidationContext) {
    if pendingContentOffsetAdjustment != .zero {
      context.contentOffsetAdjustment = pendingContentOffsetAdjustment
      pendingContentOffsetAdjustment = .zero
    }
    super.invalidateLayout(with: context)
  }

  override func targetContentOffset(forProposedContentOffset proposedContentOffset: CGPoint) -> CGPoint {
    if let target = pendingTargetContentOffset {
      return target
    }
    return super.targetContentOffset(forProposedContentOffset: proposedContentOffset)
  }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    guard let list else { return [] }
    let range = list.visibleRowRange(in: rect)
    if range.isEmpty { return [] }
    var attrs: [UICollectionViewLayoutAttributes] = []
    attrs.reserveCapacity(range.count)
    for row in range {
      let indexPath = IndexPath(item: row, section: 0)
      let attr = UICollectionViewLayoutAttributes(forCellWith: indexPath)
      attr.frame = list.itemFrame(at: row)
      attrs.append(attr)
    }
    return attrs
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    guard let list, indexPath.section == 0 else { return nil }
    let count = list.collectionView(list, numberOfItemsInSection: 0)
    guard indexPath.item >= 0 && indexPath.item < count else { return nil }
    let attr = UICollectionViewLayoutAttributes(forCellWith: indexPath)
    attr.frame = list.itemFrame(at: indexPath.item)
    return attr
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    guard let cv = collectionView else { return false }
    return cv.bounds.size != newBounds.size
  }
}
#endif
