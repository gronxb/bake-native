#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// Native iOS `UICollectionView`-backed virtualized List for BakeNative:
/// - Adopts baked cold-start slots `0..<poolSize` with `viewsCreatedOnAdopt = 0`.
/// - Dispatches isolated per-slot `onBind(slotIndex, rowPos)` / `onUnbind(slotIndex)` and JS `scroll` events.
/// - Supports dynamic row heights, `stickyToBottom`, `alignToEnd`, and `inverted` timelines via `BakeListMetrics`.
/// - Zero Objective-C annotations (inherits `UICollectionView` which already conforms to `NSObjectProtocol`).
@MainActor
public final class BakeCollectionList: UICollectionView, UICollectionViewDataSource, UICollectionViewDelegate, BakeFramedView {
  private static let cellReuseId = "bn-slot-cell"

  private let listLayout: BakeListCollectionLayout
  internal var metrics = BakeListMetrics()
  /// The last change of the rows that this view has, nil before the host looked.
  internal var lastRowsSeq: UInt32?
  /// The last change of the items that this view has, nil before the host looked.
  internal var lastItemsSeq: UInt32?
  internal var lastScrollIndexSeq: UInt32 = 0
  private var configuredItemCount: Int = 0
  private var loadedItemCount: Int = 0
  private var hasPerformedInitialLoad: Bool = false
  private var needsReload: Bool = false
  private var needsPostLayoutPass: Bool = false
  private var pendingScrollOffset: CGPoint?
  private var isInLayoutPass: Bool = false
  private var isInCellForItem: Bool = false
  private var isApplyingProgrammaticOffset: Bool = false
  private var isAnimatingProgrammaticScroll: Bool = false
  private(set) var programmaticScrollTarget: CGPoint?
  /// The row that an animated `scrollToIndex` goes to.
  private var programmaticScrollRow: Int?
  /// A slot has another row since the last pass, and its height is not read yet.
  private var hasNewlyBoundSlots = false
  private var reportedOffset: CGPoint = .zero
  let coreReports = BakeListCoreReports()
  private var emptyNews = BakeListEmptyNews()
  private var looksAgain = false
  private var lastEmittedScrollEvent: BakeListScrollEvent?
  private var hasBorder = false

  private var slots = BakeListSlots<UIView>()
  private var slotOwners: [ObjectIdentifier: BakeListSlotCell] = [:]

  private var onBindSlot: (@MainActor (Int, Int) -> Void)?
  private var onUnbindSlot: (@MainActor (Int) -> Void)?
  private var onScrollEvent: (@MainActor (BakeListScrollEvent) -> Void)?
  var onScrollOffset: (@MainActor (UIView, CGPoint) -> Void)?
  private var panDismissAction: BakeNativeTargetAction?

  public init() {
    let layout = BakeListCollectionLayout()
    self.listLayout = layout
    super.init(frame: .zero, collectionViewLayout: layout)
    layout.list = self
    backgroundColor = .clear
    clipsToBounds = true
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    keyboardDismissMode = .onDrag
    let dismissAction = BakeNativeTargetAction { [weak self] sender in
      guard let self, let pan = sender as? UIPanGestureRecognizer else { return }
      if pan.state == .began {
        self.isAnimatingProgrammaticScroll = false
        self.programmaticScrollTarget = nil
        if self.keyboardDismissMode == .onDrag {
          self.window?.endEditing(true)
        }
      }
    }
    panDismissAction = dismissAction
    panGestureRecognizer.addTarget(dismissAction, action: BakeNativeTargetAction.selector)
    isPrefetchingEnabled = false
    register(BakeListSlotCell.self, forCellWithReuseIdentifier: Self.cellReuseId)
    dataSource = self
    delegate = self
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  public var registeredSlotCount: Int { slots.count }

  internal var isDynamicHeight: Bool { metrics.dynamicHeight }

  internal var isHorizontal: Bool { metrics.horizontal }

  private var currentAlongAxisOffset: CGFloat {
    let x = max(0, contentOffset.x + adjustedContentInset.left)
    let y = max(0, contentOffset.y + adjustedContentInset.top)
    return metrics.horizontal ? x : y
  }

  private var effectiveAlongAxisOffset: CGFloat {
    if let pending = pendingScrollOffset {
      return metrics.horizontal ? pending.x : pending.y
    }
    return currentAlongAxisOffset
  }

  private func pointForAlongAxis(_ along: CGFloat) -> CGPoint {
    let clamped = max(0, along)
    return metrics.horizontal ? CGPoint(x: clamped, y: 0) : CGPoint(x: 0, y: clamped)
  }

  private func scheduleReload() {
    needsReload = true
    setNeedsLayout()
  }

  internal func computedContentSize() -> CGSize {
    if slots.isEmpty || configuredItemCount == 0 {
      return CGSize(
        width: metrics.horizontal ? 0 : max(0, bounds.width),
        height: metrics.horizontal ? max(0, bounds.height) : 0
      )
    }
    return metrics.contentSize
  }

  internal func visibleRowRange(in rect: CGRect) -> Range<Int> {
    guard !slots.isEmpty, configuredItemCount > 0 else { return 0..<0 }
    return metrics.visibleRowRange(in: rect)
  }

  internal func itemFrame(at row: Int) -> CGRect {
    metrics.rowFrame(at: row)
  }

  internal func syncMetricsViewportIfNeeded() {
    let w = max(0, bounds.width)
    let h = max(0, bounds.height)
    guard abs(w - metrics.viewportWidth) > 0.01 || abs(h - metrics.viewportHeight) > 0.01 else {
      return
    }
    let currentAlong = effectiveAlongAxisOffset
    let targetAlong = metrics.setViewport(size: CGSize(width: w, height: h), currentScrollOffset: currentAlong)
    if abs(targetAlong - currentAlong) > 0.25 && w > 0 && h > 0 && configuredItemCount > 0 {
      pendingScrollOffset = pointForAlongAxis(targetAlong)
    }
  }

  /// Before a layout: which rows that are 0 high have a cell. One without a cell cannot say that it grew, so
  /// JavaScript is asked to name the rows that get another item, until no row is 0 high.
  internal func chooseEmptyRows() {
    guard metrics.emptyRowsChanged else { return }
    metrics.chooseEmptyRows(offset: effectiveAlongAxisOffset, slots: slots.count)
    guard let onBindSlot else { return }
    for row in emptyNews.next(metrics) { onBindSlot(BakeEventFlagDecoder.listAsksForItems, row) }
  }

  /// The rows got another item.
  internal func applyItems(_ rows: [Range<Int>]) {
    rows.forEach { metrics.measureAgain($0) }
    if metrics.emptyRowsChanged { listLayout.invalidateLayout() }
  }

  /// The height of an empty row is certain when JavaScript had its turn, and then other rows get the cells. No
  /// commit has to come for that.
  private func lookAgainForEmptyRows() {
    guard metrics.markedRows > 0, !looksAgain,
          slotOwners.values.contains(where: { metrics.isMarked($0.boundRow) }) else { return }
    looksAgain = true
    DispatchQueue.main.async { [weak self] in
      self?.looksAgain = false
      self?.syncDynamicSlotMeasurements()
    }
  }

  private func syncContentSizeToCoreIfNeeded() {
    let cs = computedContentSize()
    coreReports.content(CGSize(width: max(cs.width, bounds.width, 0), height: max(cs.height, bounds.height, 0)))
  }

  private func syncBoundSlotLayoutsToCore() {
    for slotView in slots.views {
      let sid = ObjectIdentifier(slotView)
      if let cell = slotOwners[sid], cell.boundRow >= 0 && cell.boundRow < configuredItemCount {
        coreReports.slot(slotView, row: cell.boundRow, origin: metrics.rowContentOriginPoint(at: cell.boundRow))
      } else if hasPerformedInitialLoad || configuredItemCount == 0 {
        coreReports.slot(slotView, row: -1)
      }
    }
  }

  private func unbindCell(_ cell: BakeListSlotCell, slotView: UIView) {
    guard cell.boundRow >= 0 else { return }
    let sid = ObjectIdentifier(slotView)
    cell.boundRow = -1
    coreReports.slot(slotView, row: -1)
    if slots.isBaked {
      slotOwners.removeValue(forKey: sid)
      cell.hostedSlotView = nil
      slotView.removeFromSuperview()
    } else if let slotIdx = slots.index(of: slotView) {
      onUnbindSlot?(slotIdx)
    }
  }

  private func unbindOutOfRangeCells(maxValidCount: Int) {
    for (sid, cell) in slotOwners {
      if cell.boundRow >= maxValidCount, let slotView = cell.hostedSlotView, ObjectIdentifier(slotView) == sid {
        unbindCell(cell, slotView: slotView)
      }
    }
  }

  private func sweepOffscreenBoundCells() {
    guard hasPerformedInitialLoad, bounds.width > 0, bounds.height > 0 else { return }
    let visibleIds = Set(visibleCells.map { ObjectIdentifier($0) })
    for (sid, cell) in slotOwners {
      if cell.boundRow >= 0,
         !visibleIds.contains(ObjectIdentifier(cell)),
         let slotView = cell.hostedSlotView,
         ObjectIdentifier(slotView) == sid
      {
        unbindCell(cell, slotView: slotView)
      }
    }
  }

  private func emitScrollEventIfNeeded(offset: CGPoint) {
    guard let onScrollEvent else { return }
    let ev = metrics.scrollEvent(offset: offset)
    if let last = lastEmittedScrollEvent, last.isClose(to: ev) { return }
    lastEmittedScrollEvent = ev
    onScrollEvent(ev)
  }

  private func applyContentOffsetProgrammatically(_ target: CGPoint, animated: Bool = false) {
    let cs = computedContentSize()
    let maxX = max(0, cs.width - bounds.width + adjustedContentInset.left + adjustedContentInset.right)
    let maxY = max(0, cs.height - bounds.height + adjustedContentInset.top + adjustedContentInset.bottom)
    let clampedX = min(max(0, target.x), maxX)
    let clampedY = min(max(0, target.y), maxY)
    let clamped = CGPoint(x: clampedX, y: clampedY)
    let rawOffset = CGPoint(
      x: clampedX - adjustedContentInset.left,
      y: clampedY - adjustedContentInset.top
    )
    let prev = isApplyingProgrammaticOffset
    isApplyingProgrammaticOffset = true
    if animated {
      isAnimatingProgrammaticScroll = true
      programmaticScrollTarget = clamped
    } else {
      isAnimatingProgrammaticScroll = false
      programmaticScrollTarget = nil
    }
    if abs(contentOffset.x - rawOffset.x) > 0.01 || abs(contentOffset.y - rawOffset.y) > 0.01 {
      setContentOffset(rawOffset, animated: animated)
    }
    isApplyingProgrammaticOffset = prev

    let changed = abs(clamped.x - reportedOffset.x) > 0.01 || abs(clamped.y - reportedOffset.y) > 0.01
    reportedOffset = clamped
    onScrollOffset?(self, clamped)
    if changed {
      emitScrollEventIfNeeded(offset: clamped)
    }
  }

  /// The content moved by `delta` under the reader. A finger on the list, a fling and an animated scroll
  /// go on: only setting the property keeps them, as in Apple's StreetScroller. UIKit did `done` already.
  private func moveContentOffset(by delta: CGFloat, done: CGFloat = 0) {
    let goal = isAnimatingProgrammaticScroll ? programmaticScrollTarget : nil
    guard isDragging || isDecelerating || goal != nil else {
      applyContentOffsetProgrammatically(pointForAlongAxis(currentAlongAxisOffset + delta - done))
      return
    }
    let prev = isApplyingProgrammaticOffset
    isApplyingProgrammaticOffset = true
    if metrics.horizontal {
      contentOffset.x += delta - done
    } else {
      contentOffset.y += delta - done
    }
    isApplyingProgrammaticOffset = prev
    if let goal {
      let row = programmaticScrollRow.map(metrics.scrollOffsetForIndex)
      let along = row ?? (metrics.horizontal ? goal.x : goal.y) + delta
      applyContentOffsetProgrammatically(pointForAlongAxis(along), animated: true)
    } else {
      reportedOffset = pointForAlongAxis(currentAlongAxisOffset)
      onScrollOffset?(self, reportedOffset)
      emitScrollEventIfNeeded(offset: reportedOffset)
    }
  }

  private func performFullReload() {
    unbindOutOfRangeCells(maxValidCount: slots.isEmpty ? 0 : configuredItemCount)
    listLayout.invalidateLayout()
    reloadData()
    loadedItemCount = slots.isEmpty ? 0 : configuredItemCount
    hasPerformedInitialLoad = true
    if configuredItemCount == 0 {
      pendingScrollOffset = nil
      applyContentOffsetProgrammatically(.zero, animated: false)
    } else if let target = pendingScrollOffset {
      pendingScrollOffset = nil
      applyContentOffsetProgrammatically(target, animated: false)
    }
  }

  public override func layoutSubviews() {
    syncMetricsViewportIfNeeded()

    if needsReload && bounds.width > 0 && bounds.height > 0 && (!slots.isEmpty || configuredItemCount == 0) {
      needsReload = false
      performFullReload()
    } else if let target = pendingScrollOffset, !isInLayoutPass, bounds.width > 0, bounds.height > 0 {
      pendingScrollOffset = nil
      applyContentOffsetProgrammatically(target, animated: false)
    }

    let previousPassState = isInLayoutPass
    isInLayoutPass = true
    super.layoutSubviews()
    measureNewlyBoundSlots()
    isInLayoutPass = previousPassState

    // If dynamic height measurements or initial bottom-pin arrived during layout/cellForItemAt,
    // settle up to 3 passes so cells, contentOffset, and bake-core rects converge synchronously.
    if !isInLayoutPass {
      var settleCount = 0
      while (needsPostLayoutPass || pendingScrollOffset != nil) && settleCount < 3 {
        settleCount += 1
        let targetOffset = pendingScrollOffset
        pendingScrollOffset = nil
        needsPostLayoutPass = false

        listLayout.invalidateLayout()
        if let targetOffset {
          applyContentOffsetProgrammatically(targetOffset, animated: false)
        }
        isInLayoutPass = true
        super.layoutSubviews()
        measureNewlyBoundSlots()
        isInLayoutPass = false
      }
      if needsPostLayoutPass { setNeedsLayout() }
      sweepOffscreenBoundCells()
      lookAgainForEmptyRows()
    }

    // Only bordered lists can have a padding-box background or a border ring.
    if hasBorder { bakePlaceBoxDecorations(of: self) }

    syncContentSizeToCoreIfNeeded()
    syncBoundSlotLayoutsToCore()

    // A scroll lays the list out again (UIScrollView moves its bounds).
    let clampedOffset = CGPoint(
      x: max(0, contentOffset.x + adjustedContentInset.left),
      y: max(0, contentOffset.y + adjustedContentInset.top)
    )
    if isAnimatingProgrammaticScroll, let target = programmaticScrollTarget {
      if abs(clampedOffset.x - target.x) <= 0.5 && abs(clampedOffset.y - target.y) <= 0.5 {
        isAnimatingProgrammaticScroll = false
        programmaticScrollTarget = nil
      }
    }
    let offsetChanged = abs(clampedOffset.x - reportedOffset.x) > 0.01
      || abs(clampedOffset.y - reportedOffset.y) > 0.01
    if offsetChanged {
      if !isApplyingProgrammaticOffset && !isAnimatingProgrammaticScroll {
        let along = metrics.horizontal ? clampedOffset.x : clampedOffset.y
        metrics.onUserScroll(offset: along)
      }
      reportedOffset = clampedOffset
      onScrollOffset?(self, clampedOffset)
      emitScrollEventIfNeeded(offset: clampedOffset)
    }
  }

  func setListConfig(
    itemCount: Int,
    itemHeight: CGFloat,
    horizontal: Bool = false,
    flags: BakeListFlags = []
  ) {
    let nextCount = max(0, itemCount)
    let nextH = max(1, itemHeight)
    let oldCount = configuredItemCount
    let oldH = metrics.estimatedItemExtent
    let oldHorizontal = metrics.horizontal
    let oldFlags = metrics.flags

    let changed = oldCount != nextCount
      || abs(oldH - nextH) > 0.01
      || oldHorizontal != horizontal
      || oldFlags != flags

    guard changed else { return }

    let orientationOrModeChanged = oldHorizontal != horizontal
      || oldFlags != flags
      || abs(oldH - nextH) > 0.01

    if oldFlags.contains(.dynamicHeight) != flags.contains(.dynamicHeight) {
      let dyn = flags.contains(.dynamicHeight)
      for cell in slotOwners.values {
        cell.isDynamicHeight = dyn
        cell.hostedSlotView?.autoresizingMask = dyn ? [] : [.flexibleWidth, .flexibleHeight]
      }
    }

    // Check incremental append eligibility BEFORE mutating configuredItemCount, because
    // `numberOfItems(inSection: 0)` reflects UICollectionView's cached item count.
    let canIncrementalAppend = hasPerformedInitialLoad
      && !needsReload
      && !isInLayoutPass
      && !slots.isEmpty
      && bounds.width > 0
      && bounds.height > 0
      && oldCount > 0
      && nextCount > oldCount
      && (nextCount - oldCount) <= 256
      && !orientationOrModeChanged
      && loadedItemCount == oldCount
      && numberOfItems(inSection: 0) == oldCount

    syncMetricsViewportIfNeeded()
    let currentAlong = effectiveAlongAxisOffset
    let targetAlong = metrics.syncConfig(
      itemCount: nextCount,
      itemHeight: nextH,
      horizontal: horizontal,
      flags: flags,
      currentScrollOffset: currentAlong
    )

    configuredItemCount = nextCount

    if nextCount < oldCount {
      unbindOutOfRangeCells(maxValidCount: nextCount)
    }

    if canIncrementalAppend {
      loadedItemCount = nextCount
      let indexPaths = (oldCount..<nextCount).map { IndexPath(item: $0, section: 0) }
      let deltaAlong = targetAlong - currentAlong
      let adjustInverted = flags.contains(.inverted) && abs(deltaAlong) > 0.25
      if adjustInverted {
        // Shift contentOffset atomically with the layout invalidation inside `insertItems` so
        // previously visible rows never leave the viewport (zero unbind/rebind churn).
        let targetPt = pointForAlongAxis(targetAlong)
        listLayout.pendingContentOffsetAdjustment = metrics.horizontal
          ? CGPoint(x: deltaAlong, y: 0)
          : CGPoint(x: 0, y: deltaAlong)
        listLayout.pendingTargetContentOffset = CGPoint(
          x: targetPt.x - adjustedContentInset.left,
          y: targetPt.y - adjustedContentInset.top
        )
      }
      let prevProg = isApplyingProgrammaticOffset
      if adjustInverted {
        isApplyingProgrammaticOffset = true
      }
      UIView.performWithoutAnimation {
        self.insertItems(at: indexPaths)
      }
      if adjustInverted {
        isApplyingProgrammaticOffset = prevProg
        listLayout.pendingContentOffsetAdjustment = .zero
        listLayout.pendingTargetContentOffset = nil
      }
      if adjustInverted {
        moveContentOffset(by: deltaAlong, done: currentAlongAxisOffset - currentAlong)
      } else if abs(currentAlongAxisOffset - targetAlong) > 0.25 {
        applyContentOffsetProgrammatically(pointForAlongAxis(targetAlong), animated: false)
      }
      syncContentSizeToCoreIfNeeded()
      syncBoundSlotLayoutsToCore()
      return
    }

    if nextCount == 0 {
      pendingScrollOffset = nil
      syncContentSizeToCoreIfNeeded()
      syncBoundSlotLayoutsToCore()
      listLayout.invalidateLayout()
      scheduleReload()
      return
    }

    if abs(targetAlong - currentAlong) > 0.25 && bounds.width > 0 && bounds.height > 0 {
      if flags.contains(.inverted) && hasPerformedInitialLoad && !orientationOrModeChanged && pendingScrollOffset == nil {
        moveContentOffset(by: targetAlong - currentAlong)
      } else {
        pendingScrollOffset = pointForAlongAxis(targetAlong)
      }
    }

    listLayout.invalidateLayout()
    if !slots.isEmpty {
      scheduleReload()
    }
  }

  func setBindHandlers(
    onBind: (@MainActor (Int, Int) -> Void)?,
    onUnbind: (@MainActor (Int) -> Void)?,
    onScroll: (@MainActor (BakeListScrollEvent) -> Void)? = nil
  ) {
    onBindSlot = onBind
    onUnbindSlot = onUnbind
    onScrollEvent = onScroll
    if onScroll == nil {
      lastEmittedScrollEvent = nil
    }
  }

  func registerSlot(_ slotView: UIView, at index: Int) {
    guard slots.insert(slotView, at: index) else { return }
    if configuredItemCount > 0 {
      scheduleReload()
    }
  }

  @discardableResult
  func unregisterSlot(_ slotView: UIView, deferCallbacks: Bool = false) -> Int? {
    let sid = ObjectIdentifier(slotView)
    var unboundSlotIdx: Int?
    if let ownerCell = slotOwners.removeValue(forKey: sid) {
      if deferCallbacks {
        if ownerCell.boundRow >= 0 {
          ownerCell.boundRow = -1
          unboundSlotIdx = slots.index(of: slotView)
        }
      } else {
        unbindCell(ownerCell, slotView: slotView)
      }
      ownerCell.hostedSlotView = nil
    } else if !deferCallbacks {
      coreReports.slot(slotView, row: -1)
    }
    coreReports.forget(slotView)
    slotView.removeFromSuperview()
    slots.remove(slotView)
    if slots.isEmpty && hasPerformedInitialLoad {
      scheduleReload()
    }
    return unboundSlotIdx
  }

  internal func dispatchDeferredUnbind(slotIndex: Int) {
    onUnbindSlot?(slotIndex)
  }

  /// Rows came or went, and there are `count` now. The cells get their new rows with the next layout,
  /// which is in the same frame.
  internal func applyRows(_ rows: BakeListRows, count: Int) {
    syncMetricsViewportIfNeeded()
    let current = effectiveAlongAxisOffset
    let target = metrics.apply(rows, count: count, currentScrollOffset: current)
    configuredItemCount = count
    programmaticScrollRow = programmaticScrollRow.flatMap(rows.rowAfter)
    for cell in slotOwners.values {
      cell.boundRow = -1
    }
    listLayout.invalidateLayout()
    syncContentSizeToCoreIfNeeded()
    if pendingScrollOffset != nil || !hasPerformedInitialLoad || bounds.width <= 0 || bounds.height <= 0 {
      pendingScrollOffset = pointForAlongAxis(target)
    } else if abs(target - current) > 0.01 {
      moveContentOffset(by: target - current)
    }
    if !slots.isEmpty {
      scheduleReload()
    }
  }

  /// The host tells JavaScript of a bind later, so the slot still shows its old row. The host calls the
  /// result right before it does.
  func bindWaits(slot index: Int, row: Int) -> () -> Void {
    let slot = slots.wait(at: index, row: row)
    return { [weak self, weak slot] in if let slot { self?.slots.told(slot, row: row) } }
  }

  /// Called by `BakeUIKitHost` when Taffy computes a slot child's frame in dynamic-height mode.
  func onSlotMeasuredExtent(_ slotView: UIView, size: CGSize, mayChange: Bool = false) {
    guard metrics.dynamicHeight, !slots.isWaiting(slotView) else { return }
    let sid = ObjectIdentifier(slotView)
    guard let ownerCell = slotOwners[sid], (0..<configuredItemCount).contains(ownerCell.boundRow) else { return }
    let measured = metrics.horizontal ? size.width : size.height
    // Without a size the slot was never laid out.
    guard measured.isFinite && measured >= 0 && size != .zero else { return }

    let currentAlong = effectiveAlongAxisOffset

    let result = metrics.recordMeasuredExtent(
      row: ownerCell.boundRow, extent: measured, currentScrollOffset: currentAlong, mayChange: mayChange
    )
    guard result.changed || metrics.emptyRowsChanged else { return }

    listLayout.invalidateLayout()
    syncContentSizeToCoreIfNeeded()
    syncBoundSlotLayoutsToCore()

    let targetPoint = pointForAlongAxis(result.nextScrollOffset)
    let offsetChanged = abs(result.nextScrollOffset - currentAlong) > 0.25

    if isInLayoutPass || isInCellForItem {
      if offsetChanged {
        pendingScrollOffset = targetPoint
      }
      needsPostLayoutPass = true
    } else {
      if offsetChanged {
        moveContentOffset(by: result.nextScrollOffset - currentAlong)
      }
      setNeedsLayout()
    }
  }

  /// Reads the height of each slot after a commit. Two rows of one height have one frame, so none is sent.
  func syncDynamicSlotMeasurements() {
    guard metrics.dynamicHeight else { return }
    for cell in slotOwners.values {
      cell.isNewlyBound = false
      if let slotView = cell.hostedSlotView { onSlotMeasuredExtent(slotView, size: slotView.bakeLayoutFrame.size) }
    }
  }

  /// Reads the height of each slot that got a row in this pass. A row that looks like the one before it in
  /// the slot brings no commit. A renderer may also commit later, so this height is not the final one.
  private func measureNewlyBoundSlots() {
    guard hasNewlyBoundSlots else { return }
    hasNewlyBoundSlots = false
    for cell in slotOwners.values where cell.isNewlyBound {
      cell.isNewlyBound = false
      guard let slotView = cell.hostedSlotView else { continue }
      onSlotMeasuredExtent(slotView, size: slotView.bakeLayoutFrame.size, mayChange: true)
    }
  }

  @discardableResult
  internal func scrollToIndex(_ index: Int, animated: Bool) -> CGPoint {
    syncMetricsViewportIfNeeded()
    let along = metrics.scrollOffsetForIndex(index)
    let target = pointForAlongAxis(along)
    let clamped = scrollToProgrammatic(target, animated: animated)
    programmaticScrollRow = index
    return clamped
  }

  @discardableResult
  func scrollToProgrammatic(_ target: CGPoint, animated: Bool) -> CGPoint {
    programmaticScrollRow = nil
    syncMetricsViewportIfNeeded()
    let cs = computedContentSize()
    let maxX = max(0, cs.width - bounds.width + adjustedContentInset.left + adjustedContentInset.right)
    let maxY = max(0, cs.height - bounds.height + adjustedContentInset.top + adjustedContentInset.bottom)
    let clampedX = min(max(0, target.x), maxX)
    let clampedY = min(max(0, target.y), maxY)
    let clamped = CGPoint(x: clampedX, y: clampedY)

    let along = metrics.horizontal ? clampedX : clampedY
    _ = metrics.onProgrammaticScroll(offset: along)
    if needsReload || bounds.width <= 0 || bounds.height <= 0 {
      pendingScrollOffset = clamped
      if bounds.width > 0 && bounds.height > 0 {
        applyContentOffsetProgrammatically(clamped, animated: animated)
      }
    } else {
      pendingScrollOffset = nil
      applyContentOffsetProgrammatically(clamped, animated: animated)
    }
    return clamped
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = frame.size != rect.size
    if frame != rect {
      frame = rect
    }
    if sizeChanged {
      syncMetricsViewportIfNeeded()
      // UICollectionView can reposition surviving cells. reloadData would recycle
      // them in UIKit's reuse order even though their data has not changed.
      listLayout.invalidateLayout()
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    hasBorder = visual.border_width > 0
    bakeApplyLayers(self, visual)
    clipsToBounds = true
  }

  // MARK: - UICollectionViewDataSource

  public func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    slots.isEmpty ? 0 : configuredItemCount
  }

  public func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    guard let cell = dequeueReusableCell(withReuseIdentifier: Self.cellReuseId, for: indexPath) as? BakeListSlotCell else {
      return UICollectionViewCell()
    }
    bind(cell, row: indexPath.item)
    return cell
  }

  func beginAdoption() { slots.beginAdoption() }

  func finishAdoption() {
    guard slots.isBaked else { return }
    slots.finishAdoption { slotOwners[ObjectIdentifier($0)] != nil }
    // Scrolling beyond the baked pool left empty cells. UIKit already considers
    // them visible, so it won't ask the data source for them again.
    for case let cell as BakeListSlotCell in visibleCells where cell.hostedSlotView == nil {
      if let path = indexPath(for: cell) { bind(cell, row: path.item) }
    }
  }

  private func bind(_ cell: BakeListSlotCell, row: Int) {
    let wasInCellForItem = isInCellForItem
    isInCellForItem = true
    defer { isInCellForItem = wasInCellForItem }

    cell.isDynamicHeight = metrics.dynamicHeight
    if slots.isBaked, let previous = cell.hostedSlotView, cell.boundRow != row {
      unbindCell(cell, slotView: previous)
    }
    var slotView = cell.hostedSlotView
    if slotView == nil {
      slotView = slots.take(for: row)
      if slotView == nil && !slots.isBaked {
        let visibleIds = Set(visibleCells.map { ObjectIdentifier($0) })
        // A row on the screen gives its slot only when it is 0 high, and only to one that is not.
        let hidden = slotOwners.first { !visibleIds.contains(ObjectIdentifier($0.value)) }
        let empty = hidden != nil || metrics.isEmpty(row) ? nil : slotOwners.first { metrics.isEmpty($0.value.boundRow) }
        if let (sid, old) = hidden ?? empty,
           let reclaimed = old.hostedSlotView {
          unbindCell(old, slotView: reclaimed)
          old.hostedSlotView = nil
          slotOwners.removeValue(forKey: sid)
          slotView = reclaimed
        }
      }
      if let slotView {
        let sid = ObjectIdentifier(slotView)
        if let old = slotOwners[sid] { unbindCell(old, slotView: slotView) }
        slotOwners[sid] = cell
        cell.hostedSlotView = slotView
        slotView.autoresizingMask = metrics.dynamicHeight ? [] : [.flexibleWidth, .flexibleHeight]
        cell.contentView.addSubview(slotView)
      }
    }

    if let slotView, let slotIdx = slots.index(of: slotView) {
      if metrics.dynamicHeight {
        if slotView.frame.origin != .zero {
          slotView.frame.origin = .zero
        }
      } else if slotView.frame != cell.contentView.bounds {
        slotView.frame = cell.contentView.bounds
      }
      let changed = cell.boundRow != row
      cell.boundRow = row
      coreReports.slot(slotView, row: row, origin: metrics.rowContentOriginPoint(at: row))
      if changed && metrics.dynamicHeight {
        cell.isNewlyBound = true
        hasNewlyBoundSlots = true
        if !isInLayoutPass { setNeedsLayout() }
      }
      if changed && !slots.isBaked { onBindSlot?(slotIdx, row) }
    }
  }

  public func collectionView(
    _ collectionView: UICollectionView,
    didEndDisplaying cell: UICollectionViewCell,
    forItemAt indexPath: IndexPath
  ) {
    guard let sc = cell as? BakeListSlotCell,
          sc.boundRow == indexPath.item,
          let slotView = sc.hostedSlotView
    else { return }
    unbindCell(sc, slotView: slotView)
  }

  override public func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let hit = super.hitTest(point, with: event), !bakeLeaves(hit) else { return nil }
    // With `none` only a row with `auto` is left, and it gets the touch also while the list moves, as in Chromium.
    let passes = bakeAuxState(for: self, create: false)?.passesPointerThrough == true
    return !passes && BakeCoasting.takes(self, event) ? self : hit
  }
}
#endif
