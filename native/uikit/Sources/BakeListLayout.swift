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

  /// Nothing that a listener could see changed.
  func isClose(to other: BakeListScrollEvent) -> Bool {
    let pairs = [
      (x, other.x), (y, other.y), (contentWidth, other.contentWidth), (contentHeight, other.contentHeight),
      (viewportWidth, other.viewportWidth), (viewportHeight, other.viewportHeight),
    ]
    return isAtEnd == other.isAtEnd && pairs.allSatisfy { abs($0 - $1) <= 0.01 }
  }
}

/// Pure, unit-testable layout and timeline metrics engine for `<List>`.
///
/// Unified top-down content coordinate system shared across Web, GPUI, iOS, and Android:
/// - The viewport is the padding box of the list, and the content is its rows with its padding around them.
/// - `totalHeight = padding + sum(heights[0..<itemCount]) + padding`
/// - `contentHeight = (alignToEnd || inverted) ? max(totalHeight, viewportHeight) : totalHeight`
/// - `maxScroll = max(0, contentHeight - viewportHeight)`
/// - Normal (`!inverted`): `rowTop(i) = lead + prefixSum(i)`, where `lead` is the padding, and with `alignToEnd` the
///   free space of a list that is shorter than its viewport.
/// - Inverted (`inverted`): `rowTop(i) = contentHeight - padding - prefixSum(i + 1)` so row 0 sits at the bottom
///   (`scrollY == maxScroll`) and older rows stack upward.
internal struct BakeListMetrics: Sendable {
  static let stickyBottomThreshold: CGFloat = 24.0

  private(set) var itemCount: Int = 0
  private(set) var estimatedItemExtent: CGFloat = 64.0
  private(set) var horizontal: Bool = false
  private(set) var flags: BakeListFlags = []
  private(set) var viewportWidth: CGFloat = 0
  private(set) var viewportHeight: CGFloat = 0
  private(set) var edges = BakeListEdges()
  /// The parts of a commit come in: box, edges, heights, flags and rows. Only after the last one the end of the content is
  /// known.
  private(set) var inCommit = false
  private var endBefore: CGFloat = 0
  private var portIsNew = false
  /// Rows of this commit put the list at its end.
  private var goesToEnd = false
  private(set) var scrollOffset: CGFloat = 0
  private(set) var isPinnedToBottom: Bool = false
  private(set) var initializedSticky: Bool = false
  /// The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That ends
  /// when the reader scrolls, and when rows came or went between the row there and the one that keeps its place.
  private var holdsTop = false

  private var heights = BakeHeightIndex(count: 0, defaultExtent: 64.0, dynamic: false)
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

  func isMeasured(_ row: Int) -> Bool { heights.isMeasured(row) }

  func isMarked(_ row: Int) -> Bool { heights.isEmpty(row) && !heights.isMeasured(row) }

  mutating func measureAgain(_ rows: Range<Int>) { heights.measureAgain(rows) }

  /// The offset goes along with what grows below the viewport's upper edge, so that its lower edge stays.
  var holdsLowerEdge: Bool { inverted || (stickyToBottom && !holdsTop) }

  var dynamicHeight: Bool { flags.contains(.dynamicHeight) }
  var stickyToBottom: Bool { flags.contains(.stickyToBottom) }
  var alignToEnd: Bool { flags.contains(.alignToEnd) }
  var inverted: Bool { flags.contains(.inverted) }

  var viewportExtent: CGFloat { horizontal ? viewportWidth : viewportHeight }

  /// The rows with the padding around them.
  var totalExtent: CGFloat {
    let padding = edges.paddingAlong(horizontal: horizontal)
    return padding.before + heights.totalExtent + padding.after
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

  /// The parts of one commit follow, and the list is at `offset`. Until `closeCommit` an offset can lie past the end, and
  /// nothing goes to the end: any limit between two parts would be one of a content that never is.
  mutating func openCommit(at offset: CGFloat) {
    inCommit = true
    endBefore = maxScroll
    portIsNew = false
    goesToEnd = false
    scrollOffset = max(0, offset)
  }

  /// All parts are in: the offset is limited, or goes to the end, once. Returns the new scroll offset.
  mutating func closeCommit(onItsWay: Bool) -> CGFloat {
    inCommit = false
    guard itemCount > 0 else {
      scrollOffset = 0
      return 0
    }
    if goesToFirstEnd() { return scrollOffset }
    let follows = followsItsEnd && !onItsWay && viewportExtent > 0 && (portIsNew || maxScroll != endBefore)
    scrollOffset = goesToEnd || follows ? maxScroll : limited(scrollOffset)
    return scrollOffset
  }

  private func limited(_ offset: CGFloat) -> CGFloat { inCommit ? max(0, offset) : min(maxScroll, max(0, offset)) }

  /// A `stickyToBottom` or `inverted` list starts at its end, as soon as it has a size and a row.
  private mutating func goesToFirstEnd() -> Bool {
    guard !inCommit, stickyToBottom || inverted, !initializedSticky, viewportExtent > 0, itemCount > 0 else { return false }
    scrollOffset = maxScroll
    if stickyToBottom { isPinnedToBottom = true }
    initializedSticky = true
    return true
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

  /// Where the first row starts, unless the list is inverted.
  private var lead: CGFloat {
    let free = alignToEnd ? max(0, viewportExtent - totalExtent) : 0
    return edges.paddingAlong(horizontal: horizontal).before + free
  }

  /// Where the rows of an inverted list end.
  private var rowsEnd: CGFloat { contentExtent - edges.paddingAlong(horizontal: horizontal).after }

  /// Main-axis content-space origin of `row` (`rowTop(row)` for vertical, `rowLeft(row)` for horizontal).
  func rowOrigin(at row: Int) -> CGFloat {
    if inverted {
      return max(0, rowsEnd - heights.prefixSum(row + 1))
    }
    return lead + heights.prefixSum(row)
  }

  func rowContentOriginPoint(at row: Int) -> CGPoint {
    let origin = rowOrigin(at: row)
    let across = edges.paddingAlong(horizontal: !horizontal).before
    return horizontal ? CGPoint(x: origin, y: across) : CGPoint(x: across, y: origin)
  }

  func rowFrame(at row: Int) -> CGRect {
    let origin = rowContentOriginPoint(at: row)
    let extent = rowExtent(at: row)
    let across = edges.paddingAlong(horizontal: !horizontal)
    let room = (horizontal ? viewportHeight : viewportWidth) - across.before - across.after
    let size = horizontal ? CGSize(width: extent, height: max(1, room)) : CGSize(width: max(1, room), height: extent)
    return CGRect(origin: origin, size: size)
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
    let startsAtEnd = !next.isDisjoint(with: [.inverted, .stickyToBottom])
    if inCommit && ((followsItsEnd && !onItsWay) || (rows.atStart && startsAtEnd)) { goesToEnd = true }
    let target: CGFloat = if followsItsEnd && !onItsWay {
      end
    } else if rows.atStart {
      startsAtEnd ? end : 0
    } else if rows.keepsRow {
      rowOrigin(at: rows.newRow) - distance
    } else {
      currentScrollOffset
    }
    scrollOffset = limited(target)
    return scrollOffset
  }

  /// Whether every row in view has its own height, so that nothing there moves the goal of a scroll any more.
  func hasItsHeights(at offset: CGFloat) -> Bool {
    guard dynamicHeight else { return true }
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
    let total = heights.totalExtent
    guard total > 0 else { return 0..<0 }

    if inverted {
      let ce = rowsEnd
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

    let first = lead
    let relStart = max(0, minCoord - first)
    let relEnd = max(0, maxCoord - first)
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

    if goesToFirstEnd() { return scrollOffset }
    if !inCommit && followsItsEnd && clampedCount > oldCount {
      scrollOffset = maxScroll
    } else if inverted && clampedCount != oldCount && !isPinnedToBottom && viewportExtent > 0 {
      // Older rows came or went above the screen: an inverted list counts from its end.
      scrollOffset = limited(scrollOffset + contentExtent - oldContent)
    } else {
      scrollOffset = limited(scrollOffset)
    }

    return scrollOffset
  }

  /// Updates viewport dimensions and returns the desired scroll offset along the main axis.
  @discardableResult
  mutating func setViewport(size: CGSize, currentScrollOffset: CGFloat) -> CGFloat {
    viewportWidth = max(0, size.width)
    viewportHeight = max(0, size.height)
    scrollOffset = max(0, currentScrollOffset)
    if goesToFirstEnd() { return scrollOffset }
    scrollOffset = !inCommit && followsItsEnd && viewportExtent > 0 ? maxScroll : limited(scrollOffset)
    return scrollOffset
  }

  /// The offset stays when the padding changes, so the rows move (CSSOM View), and the end of the content limits it. A
  /// list that follows its end goes with it, unless it still scrolls there (`onItsWay`). `box` is the size of the list.
  /// Returns the new scroll offset.
  @discardableResult
  mutating func setEdges(
    _ next: BakeListEdges, box: CGSize, currentScrollOffset: CGFloat, onItsWay: Bool = false
  ) -> CGFloat {
    edges = next
    portIsNew = true
    let port = next.scrollport(of: box)
    if !onItsWay { return setViewport(size: port, currentScrollOffset: currentScrollOffset) }
    viewportWidth = port.width
    viewportHeight = port.height
    scrollOffset = limited(currentScrollOffset)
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
    let pushes = pushesContent(row)
    guard let delta = heights.setMeasured(row: row, extent: extent, mayChange: mayChange) else {
      return (false, scrollOffset, 0)
    }
    if !inCommit && followsItsEnd && !onItsWay {
      scrollOffset = maxScroll
    } else {
      scrollOffset = limited(scrollOffset + (pushes ? delta : 0))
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

  /// Called when the user drags or scrolls to `offset` along the main axis. In an open commit the reader still sees the
  /// rows of before, so those limit the offset.
  @discardableResult
  mutating func onUserScroll(offset: CGFloat) -> Bool {
    holdsTop = false
    let end = inCommit ? endBefore : maxScroll
    let clamped = min(end, max(0, offset))
    let isAtEnd = end <= 0.5 || end - clamped <= Self.stickyBottomThreshold
    scrollOffset = clamped
    if stickyToBottom {
      isPinnedToBottom = isAtEnd
      initializedSticky = true
    } else if inverted {
      initializedSticky = true
    }
    return isAtEnd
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
    list?.chooseEmptyRows()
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
    var attrs: [UICollectionViewLayoutAttributes] = []
    list.forEachCell(in: rect) { attrs.append(attributes(of: $0, in: list)) }
    return attrs
  }

  private func attributes(of row: Int, in list: BakeCollectionList) -> UICollectionViewLayoutAttributes {
    let attr = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: row, section: 0))
    let corner = list.metrics.edges.corner
    attr.frame = list.metrics.cellFrame(at: row).offsetBy(dx: corner.x, dy: corner.y)
    attr.zIndex = list.metrics.cellIndex(at: row)
    return attr
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    guard let list, indexPath.section == 0 else { return nil }
    let count = list.collectionView(list, numberOfItemsInSection: 0)
    guard indexPath.item >= 0 && indexPath.item < count else { return nil }
    return attributes(of: indexPath.item, in: list)
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    guard let cv = collectionView else { return false }
    return cv.bounds.size != newBounds.size
  }
}
#endif
