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
  var hasPerformedInitialLoad: Bool = false
  var needsReload: Bool = false
  private var needsPostLayoutPass: Bool = false
  private var pendingScrollOffset: CGPoint?
  private var isInLayoutPass: Bool = false
  private var isInCellForItem: Bool = false
  private var isApplyingProgrammaticOffset: Bool = false
  let appScroll = BakeListAppScroll()
  /// A slot has another row since the last pass, and its height is not read yet.
  private var hasNewlyBoundSlots = false
  /// A cell on the screen has no slot. It gets one when another cell needs its slot no more.
  var cellsWait = false
  private var reports = BakeListReports()
  let coreReports = BakeListCoreReports()
  private let emptyCells = BakeListEmptyCells()
  var slotNeed = BakeListSlotNeed()
  private var hasBorder = false

  var slots = BakeListSlots<UIView>()
  var slotOwners: [ObjectIdentifier: BakeListSlotCell] = [:]

  private var onBindSlot: (@MainActor (Int, Int) -> Void)?
  /// The number of a slot that is not there yet and the row that lacks one.
  private(set) var onAskForSlot: (@MainActor (Int, Int) -> Void)?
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
        self.readerTakesOver()
        if self.keyboardDismissMode == .onDrag { self.window?.endEditing(true) }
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
  /// Whether a finger is on the list. Replaceable: a test cannot hold one there.
  var isTouched: @MainActor (BakeCollectionList) -> Bool = { $0.isTracking }

  internal var isDynamicHeight: Bool { metrics.dynamicHeight }

  internal var isHorizontal: Bool { metrics.horizontal }

  private var offsets: BakeListOffsets { BakeListOffsets(inset: adjustedContentInset) }

  private var currentOffset: CGPoint { offsets.fromStart(contentOffset) }

  private var currentAlongAxisOffset: CGFloat { metrics.horizontal ? currentOffset.x : currentOffset.y }

  private var effectiveAlongAxisOffset: CGFloat {
    if let pending = pendingScrollOffset { return metrics.horizontal ? pending.x : pending.y }
    if needsPostLayoutPass, let goal = appScroll.goal { return goal.current }
    return currentAlongAxisOffset
  }

  internal var programmaticScrollTarget: CGPoint? { appScroll.goal.map { pointForAlongAxis($0.offset) } }

  private func pointForAlongAxis(_ along: CGFloat) -> CGPoint {
    let clamped = max(0, along)
    return metrics.horizontal ? CGPoint(x: clamped, y: 0) : CGPoint(x: 0, y: clamped)
  }

  func scheduleReload() {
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

  internal func forEachCell(in rect: CGRect, _ body: (Int) -> Void) {
    if !slots.isEmpty && configuredItemCount > 0 { metrics.forEachCell(in: rect, body) }
  }

  internal func syncMetricsViewportIfNeeded() {
    let w = max(0, bounds.width)
    let h = max(0, bounds.height)
    guard abs(w - metrics.viewportWidth) > 0.01 || abs(h - metrics.viewportHeight) > 0.01 else {
      return
    }
    let currentAlong = effectiveAlongAxisOffset
    let targetAlong = metrics.setViewport(size: CGSize(width: w, height: h), currentScrollOffset: currentAlong)
    guard w > 0, h > 0, configuredItemCount > 0 else { return }
    if appScroll.goal != nil && pendingScrollOffset == nil {
      moveContentOffset(by: 0)
    } else if abs(targetAlong - currentAlong) > 0.25 {
      pendingScrollOffset = pointForAlongAxis(targetAlong)
    }
  }

  /// Before a layout: which rows that are 0 high have a cell. One without a cell cannot say that it grew, so
  /// JavaScript is asked to name the rows that get another item, until no row is 0 high.
  @discardableResult
  internal func chooseEmptyRows() -> Bool {
    guard metrics.emptyRows > 0 || metrics.emptyRowsChanged else { return false }
    defer { emptyCells.tell(metrics, slots.isBaked ? nil : onBindSlot) }
    return metrics.chooseEmptyRows(offset: effectiveAlongAxisOffset, slots: slots.count)
  }

  /// The rows got another item.
  internal func applyItems(_ rows: [Range<Int>]) {
    rows.forEach { metrics.measureAgain($0) }
    if metrics.emptyRowsChanged { listLayout.invalidateLayout() }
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
    for cell in slotOwners.values where cell.boundRow >= 0 && !visibleIds.contains(ObjectIdentifier(cell)) {
      if let slotView = cell.hostedSlotView { unbindCell(cell, slotView: slotView) }
    }
    guard cellsWait && !slots.isBaked else { return }
    if slots.hasFree || slotOwners.values.contains(where: { $0.boundRow < 0 }) { bindCellsWithoutSlot() }
  }

  /// UIKit asks the data source only once for the cell of a row on the screen.
  private func bindCellsWithoutSlot() {
    cellsWait = false
    for case let cell as BakeListSlotCell in visibleCells where cell.hostedSlotView == nil {
      if let path = indexPath(for: cell) { bind(cell, row: path.item) }
    }
  }

  private func emitScrollEventIfNeeded(offset: CGPoint) {
    guard let onScrollEvent else { return }
    let ev = metrics.scrollEvent(offset: offset)
    if reports.eventChanged(to: ev) { onScrollEvent(ev) }
  }

  /// `target` within the content.
  private func clamped(_ target: CGPoint) -> CGPoint {
    offsets.clamped(target, content: computedContentSize(), viewport: bounds.size)
  }

  private func programmatically(_ change: () -> Void) {
    let prev = isApplyingProgrammaticOffset
    isApplyingProgrammaticOffset = true
    change()
    isApplyingProgrammaticOffset = prev
  }

  /// Sets the property, so a finger on the list and a fling go on, as in Apple's StreetScroller.
  private func setAlongAxisOffset(_ along: CGFloat) {
    programmatically { contentOffset = offsets.contentOffset(for: pointForAlongAxis(along)) }
  }

  private func report(offset: CGPoint) {
    let changed = reports.offsetChanged(to: offset)
    onScrollOffset?(self, offset)
    if changed { emitScrollEventIfNeeded(offset: offset) }
  }

  private func applyContentOffsetProgrammatically(_ target: CGPoint) {
    let target = clamped(target)
    let raw = offsets.contentOffset(for: target)
    if abs(contentOffset.x - raw.x) > 0.01 || abs(contentOffset.y - raw.y) > 0.01 {
      programmatically { setContentOffset(raw, animated: false) }
    }
    report(offset: target)
  }

  /// Applies an offset that waited for the layout. Heights that came since then move the row of a scroll.
  private func applyPendingOffset(_ target: CGPoint) {
    pendingScrollOffset = nil
    appScroll.finish()
    appScroll.follow(metrics)
    if appScroll.goal?.place == .offset { appScroll.end() }
    if let goal = appScroll.goal { metrics.onProgrammaticScroll(offset: goal.offset) }
    applyContentOffsetProgrammatically(appScroll.goal.map { pointForAlongAxis($0.offset) } ?? target)
  }

  /// The content moved by `delta` under the reader. A finger, a fling and a scroll of the app go on, that one
  /// to where its place is now. UIKit did `done` already.
  private func moveContentOffset(by delta: CGFloat, done: CGFloat = 0) {
    if appScroll.goal != nil {
      appScroll.follow(metrics, contentMovedBy: delta)
      if isInLayoutPass || isInCellForItem {
        needsPostLayoutPass = true
        return
      }
      setNeedsLayout()
    } else if !isDragging && !isDecelerating {
      applyContentOffsetProgrammatically(pointForAlongAxis(currentAlongAxisOffset + delta - done))
      return
    }
    setAlongAxisOffset(appScroll.goal?.current ?? currentAlongAxisOffset + delta - done)
    report(offset: pointForAlongAxis(currentAlongAxisOffset))
  }

  private func performFullReload() {
    unbindOutOfRangeCells(maxValidCount: slots.isEmpty ? 0 : configuredItemCount)
    listLayout.invalidateLayout()
    reloadData()
    loadedItemCount = slots.isEmpty ? 0 : configuredItemCount
    hasPerformedInitialLoad = true
    if configuredItemCount == 0 {
      pendingScrollOffset = nil
      appScroll.end()
      applyContentOffsetProgrammatically(.zero)
    } else if let target = pendingScrollOffset {
      applyPendingOffset(target)
    }
  }

  public override func layoutSubviews() {
    endAppScrollIfMoved()
    syncMetricsViewportIfNeeded()

    if needsReload && bounds.width > 0 && bounds.height > 0 && (!slots.isEmpty || configuredItemCount == 0) {
      needsReload = false
      performFullReload()
    } else if let target = pendingScrollOffset, !isInLayoutPass, bounds.width > 0, bounds.height > 0 {
      applyPendingOffset(target)
    }

    if chooseEmptyRows() { listLayout.invalidateLayout() }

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
        needsPostLayoutPass = false

        listLayout.invalidateLayout()
        if let target = pendingScrollOffset {
          applyPendingOffset(target)
        } else if let goal = appScroll.goal {
          setAlongAxisOffset(goal.current)
        }
        isInLayoutPass = true
        super.layoutSubviews()
        measureNewlyBoundSlots()
        isInLayoutPass = false
      }
      slotNeed.waitsForLayout = needsPostLayoutPass
      if needsPostLayoutPass { setNeedsLayout() }
      sweepOffscreenBoundCells()
      emptyCells.lookAgain(metrics, slotOwners.values, lacksSlots: lacksSlots) { [weak self] in self?.syncDynamicSlotMeasurements() }
      askForSlots()
    }

    // Only bordered lists can have a padding-box background or a border ring.
    if hasBorder {
      bakePlaceBoxDecorations(of: self)
      bakeLayoutClipBackdrop(of: self)
    }

    syncContentSizeToCoreIfNeeded()
    syncBoundSlotLayoutsToCore()

    // A scroll lays the list out again (UIScrollView moves its bounds).
    let offset = currentOffset
    if reports.offsetChanged(to: offset) {
      if !isApplyingProgrammaticOffset && appScroll.goal == nil {
        metrics.onUserScroll(offset: currentAlongAxisOffset)
      }
      onScrollOffset?(self, offset)
      emitScrollEventIfNeeded(offset: offset)
    }
    if pendingScrollOffset == nil && !needsPostLayoutPass { appScroll.endIfDone(metrics) }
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
    if nextCount != oldCount { appScroll.rowsChanged(nil, count: nextCount, in: metrics) }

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
        listLayout.pendingContentOffsetAdjustment = metrics.horizontal
          ? CGPoint(x: deltaAlong, y: 0)
          : CGPoint(x: 0, y: deltaAlong)
        listLayout.pendingTargetContentOffset = offsets.contentOffset(for: pointForAlongAxis(targetAlong))
      }
      let insert = { UIView.performWithoutAnimation { self.insertItems(at: indexPaths) } }
      if adjustInverted {
        programmatically(insert)
        listLayout.pendingContentOffsetAdjustment = .zero
        listLayout.pendingTargetContentOffset = nil
        moveContentOffset(by: deltaAlong, done: currentAlongAxisOffset - currentAlong)
      } else {
        insert()
        if appScroll.goal != nil {
          moveContentOffset(by: 0)
        } else if abs(currentAlongAxisOffset - targetAlong) > 0.25 {
          applyContentOffsetProgrammatically(pointForAlongAxis(targetAlong))
        }
      }
      syncContentSizeToCoreIfNeeded()
      syncBoundSlotLayoutsToCore()
      return
    }

    if nextCount == 0 {
      pendingScrollOffset = nil
      appScroll.end()
      syncContentSizeToCoreIfNeeded()
      syncBoundSlotLayoutsToCore()
      listLayout.invalidateLayout()
      scheduleReload()
      return
    }

    if appScroll.goal != nil && pendingScrollOffset == nil {
      moveContentOffset(by: 0)
    } else if abs(targetAlong - currentAlong) > 0.25 && bounds.width > 0 && bounds.height > 0 {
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
    onScroll: (@MainActor (BakeListScrollEvent) -> Void)? = nil,
    onAskForSlot: (@MainActor (Int, Int) -> Void)? = nil
  ) {
    onBindSlot = onBind
    self.onAskForSlot = onAskForSlot
    onUnbindSlot = onUnbind
    onScrollEvent = onScroll
    if onScroll == nil {
      reports.forgetEvent()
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

  private func endAppScrollIfMoved() {
    // The list itself moves its offset while rows come in above the screen.
    if isApplyingProgrammaticOffset { return }
    if pendingScrollOffset == nil && !needsPostLayoutPass { appScroll.endIfMoved(to: currentAlongAxisOffset) }
  }

  /// Rows came or went, and there are `count` now. The cells get their new rows with the next layout,
  /// which is in the same frame.
  internal func applyRows(_ rows: BakeListRows, count: Int, flags: BakeListFlags? = nil) {
    syncMetricsViewportIfNeeded()
    endAppScrollIfMoved()
    appScroll.rowsChanged(rows, count: count, in: metrics, flags: flags)
    let current = effectiveAlongAxisOffset
    let target = metrics.apply(
      rows, count: count, currentScrollOffset: current, onItsWay: appScroll.isMoving, flags: flags
    )
    configuredItemCount = count
    for cell in slotOwners.values {
      cell.boundRow = -1
    }
    listLayout.invalidateLayout()
    syncContentSizeToCoreIfNeeded()
    if pendingScrollOffset != nil || !hasPerformedInitialLoad || bounds.width <= 0 || bounds.height <= 0 {
      pendingScrollOffset = pointForAlongAxis(target)
    } else if appScroll.goal != nil || abs(target - current) > 0.01 {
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

    endAppScrollIfMoved()
    let currentAlong = effectiveAlongAxisOffset

    let result = metrics.recordMeasuredExtent(
      row: ownerCell.boundRow, extent: measured, currentScrollOffset: currentAlong, mayChange: mayChange,
      onItsWay: appScroll.isMoving
    )
    guard result.changed || metrics.emptyRowsChanged else { return }
    slotNeed.waitsForLayout = true
    listLayout.invalidateLayout()
    syncContentSizeToCoreIfNeeded()
    syncBoundSlotLayoutsToCore()

    if appScroll.goal != nil && pendingScrollOffset == nil {
      moveContentOffset(by: result.nextScrollOffset - currentAlong)
      return
    }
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
    askForSlots()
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

  /// `offset` is the one of a scroll to an offset. A list without rows has no row and no end to go to.
  func scroll(to place: BakeListScrollGoal.Place, _ offset: CGPoint = .zero, animated: Bool) -> CGPoint {
    if metrics.itemCount == 0 && place != .offset { return currentOffset }
    appScroll.end()
    syncMetricsViewportIfNeeded()
    // UIKit would go on with a fling beside the scroll. A finger that moves the list ends the scroll instead.
    if isDecelerating { programmatically { setContentOffset(contentOffset, animated: false) } }
    let end = clamped(metrics.offset(of: place).map(pointForAlongAxis) ?? offset)
    let along = metrics.horizontal ? end.x : end.y
    metrics.onProgrammaticScroll(offset: along)
    let hasSize = bounds.width > 0 && bounds.height > 0
    let goal = BakeListScrollGoal(
      metrics.started(place, at: along), offset: along, from: currentAlongAxisOffset, animated: animated && hasSize
    )
    if goal.isMoving || (goal.place != .offset && (metrics.dynamicHeight || !hasSize)) {
      appScroll.start(goal, isTouched: isTouched(self)) { [weak self] in
        guard let self else { return }
        standAtAppScroll(isTouched: isTouched(self))
      }
    }
    pendingScrollOffset = needsReload || !hasSize ? end : nil
    if goal.isMoving {
      report(offset: end)
    } else if hasSize {
      applyContentOffsetProgrammatically(end)
    }
    return end
  }

  /// The reader moves the list or stops it. The scroll of the app is over, and the list stays where it is.
  private func readerTakesOver() {
    appScroll.end()
    if pendingScrollOffset == nil { metrics.onUserScroll(offset: currentAlongAxisOffset) }
  }

  /// One frame of an animated scroll. The layout of this frame reports the offset.
  func standAtAppScroll(isTouched: Bool) {
    if appScroll.hasNewTouch(isTouched) { readerTakesOver() }
    guard let goal = appScroll.goal else { return }
    setAlongAxisOffset(goal.current)
    setNeedsLayout()
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = frame.size != rect.size
    if frame != rect {
      frame = rect
      if hasBorder { bakeLayoutClipBackdrop(of: self) }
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
    bakeLayoutClipBackdrop(of: self)
    clipsToBounds = true
  }

  override public func didMoveToSuperview() {
    super.didMoveToSuperview()
    bakeLayoutClipBackdrop(of: self)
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
    emptyCells.tell(metrics, onBindSlot)
    // Scrolling beyond the baked pool left empty cells.
    bindCellsWithoutSlot()
    askForSlots()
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
      slotView = slots.take(for: row, named: slotNeed.slot(for: row))
      if slotView == nil && !slots.isBaked {
        let visibleIds = Set(visibleCells.map { ObjectIdentifier($0) })
        if let old = slotOwners.toTakeOver(for: row, in: metrics, visible: visibleIds), let reclaimed = old.hostedSlotView {
          unbindCell(old, slotView: reclaimed)
          old.hostedSlotView = nil
          slotOwners.removeValue(forKey: ObjectIdentifier(reclaimed))
          slotView = reclaimed
          if visibleIds.contains(ObjectIdentifier(old)) { cellsWait = true }
        }
      }
      if slotView == nil { cellsWait = true }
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
    // The rows end at the padding edge, so the border takes the touch itself or, with `none`, lets it through.
    guard bounds.inset(by: bakeClipInsets(of: self)).contains(point) else { return passes ? nil : self }
    return !passes && BakeCoasting.takes(self, event) ? self : hit
  }
}
#endif
