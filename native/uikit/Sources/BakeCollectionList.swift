#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// Native iOS `UICollectionView`-backed virtualized List for BakeNative. It takes the changes of a commit in, and says
/// when to lay out and where the list stands. `BakeListCells` knows which slot shows which row:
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
  private(set) var configuredItemCount: Int = 0
  private var loadedItemCount: Int = 0
  var hasPerformedInitialLoad: Bool = false
  var needsReload: Bool = false
  private var needsPostLayoutPass: Bool = false
  private var pendingScrollOffset: CGPoint?
  private var isInLayoutPass: Bool = false
  private var isInCellForItem: Bool = false
  private var isApplyingProgrammaticOffset: Bool = false
  let appScroll = BakeListAppScroll()
  /// Where the app scrolls to in the open commit, without an animation.
  var wish: BakeListWish?
  let cells = BakeListCells()
  var reports = BakeListReports()
  var coreReports: BakeListCoreReports { cells.coreReports }
  private let emptyCells = BakeListEmptyCells()
  var slotNeed = BakeListSlotNeed()
  private var hasBorder = false
  /// Those of the commit that runs. They come before its box. Without a new box `setEdges` takes them after the commit.
  var nextEdges: BakeListEdges?
  /// The offset before the commit that runs, and whether a part of it changed the list.
  private var standing: CGFloat = 0
  private var commitChanged = false
  private var tellsPlaces = false

  /// The number of a slot that is not there yet and the row that lacks one.
  private(set) var onAskForSlot: (@MainActor (Int, Int) -> Void)?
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

  public var registeredSlotCount: Int { cells.slots.count }
  /// Whether a finger is on the list. Replaceable: a test cannot hold one there.
  var isTouched: @MainActor (BakeCollectionList) -> Bool = { $0.isTracking }

  internal var isDynamicHeight: Bool { metrics.dynamicHeight }

  internal var isHorizontal: Bool { metrics.horizontal }

  private var offsets: BakeListOffsets { BakeListOffsets(inset: adjustedContentInset) }

  private var currentOffset: CGPoint { offsets.fromStart(contentOffset) }

  private var currentAlongAxisOffset: CGFloat { metrics.horizontal ? currentOffset.x : currentOffset.y }

  private var effectiveAlongAxisOffset: CGFloat {
    // UIKit may have limited its own offset by a part of the commit already.
    if metrics.inCommit { return metrics.scrollOffset }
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
    if cells.slots.isEmpty || configuredItemCount == 0 {
      return CGSize(
        width: metrics.horizontal ? 0 : max(0, bounds.width),
        height: metrics.horizontal ? max(0, bounds.height) : 0
      )
    }
    return metrics.edges.withBorder(metrics.contentSize)
  }

  /// `rect` counts from the outer corner of the list, as UIKit does.
  internal func forEachCell(in rect: CGRect, _ body: (Int) -> Void) {
    guard !cells.slots.isEmpty && configuredItemCount > 0 else { return }
    let corner = metrics.edges.corner
    metrics.forEachCell(in: rect.offsetBy(dx: -corner.x, dy: -corner.y), body)
  }

  internal func syncMetricsViewportIfNeeded() {
    takeBox(edges: metrics.edges, from: effectiveAlongAxisOffset)
  }

  /// The box is another one, and maybe the edges too. `along` is the offset before: UIKit may have limited it already.
  private func takeBox(edges: BakeListEdges, from along: CGFloat) {
    let port = edges.scrollport(of: bounds.size)
    let (w, h) = (port.width, port.height)
    guard abs(w - metrics.viewportWidth) > 0.01 || abs(h - metrics.viewportHeight) > 0.01 || edges != metrics.edges
    else { return }
    let target = metrics.setEdges(edges, box: bounds.size, currentScrollOffset: along)
    if metrics.inCommit {
      commitChanged = true
      return
    }
    guard w > 0, h > 0, configuredItemCount > 0 else { return }
    if appScroll.goal != nil && pendingScrollOffset == nil {
      moveContentOffset(by: 0)
    } else if abs(target - effectiveAlongAxisOffset) > 0.25 {
      pendingScrollOffset = pointForAlongAxis(target)
    }
  }

  /// Before a layout: which rows that are 0 high have a cell. One without a cell cannot say that it grew, so
  /// JavaScript is asked to name the rows that get another item, until no row is 0 high.
  @discardableResult
  internal func chooseEmptyRows() -> Bool {
    guard metrics.emptyRows > 0 || metrics.emptyRowsChanged else { return false }
    defer { emptyCells.tell(metrics, cells.slots.isBaked ? nil : cells.onBind) }
    return metrics.chooseEmptyRows(offset: effectiveAlongAxisOffset, slots: cells.slots.count)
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

  private func sweepOffscreenBoundCells() {
    guard hasPerformedInitialLoad, bounds.width > 0, bounds.height > 0 else { return }
    cells.unbindHidden(in: self)
    if cells.canFill { bindCellsWithoutSlot() }
  }

  private func bindCellsWithoutSlot() {
    cells.fill(in: self) { cell in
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
    if reports.paysOffset() || changed { onScrollOffset?(self, offset) }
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
    cells.unbind(from: cells.slots.isEmpty ? 0 : configuredItemCount)
    listLayout.invalidateLayout()
    reloadData()
    loadedItemCount = cells.slots.isEmpty ? 0 : configuredItemCount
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
    if metrics.inCommit {
      // `endCommit` asks for the layout again.
      commitChanged = true
      return
    }
    endAppScrollIfMoved()
    syncMetricsViewportIfNeeded()

    if needsReload && bounds.width > 0 && bounds.height > 0 && (!cells.slots.isEmpty || configuredItemCount == 0) {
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
      emptyCells.lookAgain(metrics, cells.owners.values, lacksSlots: lacksSlots) { [weak self] in self?.syncDynamicSlotMeasurements() }
      askForSlots()
    }

    // Only bordered lists can have a padding-box background or a border ring.
    if hasBorder {
      bakePlaceBoxDecorations(of: self)
      bakeLayoutClipBackdrop(of: self)
    }

    syncContentSizeToCoreIfNeeded()
    cells.reportPlaces(of: self)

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

    let orientationOrModeChanged = oldHorizontal != horizontal || oldFlags != flags || abs(oldH - nextH) > 0.01
    guard orientationOrModeChanged || oldCount != nextCount else { return }
    if nextCount != oldCount { appScroll.rowsChanged(nil, count: nextCount, in: metrics) }

    if oldFlags.contains(.dynamicHeight) != flags.contains(.dynamicHeight) {
      cells.setDynamicHeight(flags.contains(.dynamicHeight))
    }

    // Check incremental append eligibility BEFORE mutating configuredItemCount, because
    // `numberOfItems(inSection: 0)` reflects UICollectionView's cached item count.
    let isAppend = oldCount > 0 && nextCount > oldCount && nextCount - oldCount <= 256 && !orientationOrModeChanged
    let hasCells = hasPerformedInitialLoad && !cells.slots.isEmpty && bounds.width > 0 && bounds.height > 0
    let canIncrementalAppend = isAppend && hasCells && !needsReload && !isInLayoutPass
      && loadedItemCount == oldCount && numberOfItems(inSection: 0) == oldCount

    syncMetricsViewportIfNeeded()
    let isPart = metrics.inCommit
    var currentAlong = effectiveAlongAxisOffset
    var targetAlong = metrics.syncConfig(
      itemCount: nextCount,
      itemHeight: nextH,
      horizontal: horizontal,
      flags: flags,
      currentScrollOffset: currentAlong
    )

    configuredItemCount = nextCount

    if !isPart && nextCount < oldCount { cells.unbind(from: nextCount) }
    if isPart && !canIncrementalAppend {
      if nextCount == 0 {
        pendingScrollOffset = nil
        appScroll.end()
        tellsPlaces = true
      }
      commitChanged = true
      listLayout.invalidateLayout()
      if nextCount == 0 || !cells.slots.isEmpty { scheduleReload() }
      return
    }

    var shift: CGFloat = 0
    if isPart {
      // UIKit lays out in `insertItems`, and the rows are the last part of a commit.
      currentAlong = standing
      (shift, targetAlong) = closeCommit()
    }

    if canIncrementalAppend {
      loadedItemCount = nextCount
      let indexPaths = (oldCount..<nextCount).map { IndexPath(item: $0, section: 0) }
      let deltaAlong = targetAlong - currentAlong
      let adjusts = (flags.contains(.inverted) || wish != nil) && abs(deltaAlong) > 0.25
      if adjusts {
        // Shift contentOffset atomically with the layout invalidation inside `insertItems` so
        // previously visible rows never leave the viewport (zero unbind/rebind churn), and a scroll of the app
        // binds only the rows where it ends.
        let left = isPart ? targetAlong - currentAlongAxisOffset : deltaAlong
        listLayout.pendingContentOffsetAdjustment = metrics.horizontal ? CGPoint(x: left, y: 0) : CGPoint(x: 0, y: left)
        listLayout.pendingTargetContentOffset = offsets.contentOffset(for: pointForAlongAxis(targetAlong))
      }
      let insert = { UIView.performWithoutAnimation { self.insertItems(at: indexPaths) } }
      if adjusts {
        programmatically(insert)
        listLayout.pendingContentOffsetAdjustment = .zero
        listLayout.pendingTargetContentOffset = nil
      } else {
        insert()
      }
      if takeWish() {
        // The list stands where the app wants it.
      } else if !adjusts && appScroll.goal != nil {
        moveContentOffset(by: shift)
      } else if adjusts || abs(currentAlongAxisOffset - targetAlong) > 0.25 {
        moveContentOffset(by: deltaAlong, done: currentAlongAxisOffset - currentAlong)
      }
      syncContentSizeToCoreIfNeeded()
      cells.reportPlaces(of: self)
      return
    }

    if nextCount == 0 {
      pendingScrollOffset = nil
      appScroll.end()
      syncContentSizeToCoreIfNeeded()
      cells.reportPlaces(of: self)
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
    if !cells.slots.isEmpty { scheduleReload() }
  }

  func setBindHandlers(
    onBind: (@MainActor (Int, Int) -> Void)?,
    onUnbind: (@MainActor (Int) -> Void)?,
    onScroll: (@MainActor (BakeListScrollEvent) -> Void)? = nil,
    onAskForSlot: (@MainActor (Int, Int) -> Void)? = nil
  ) {
    cells.onBind = onBind
    cells.onUnbind = onUnbind
    self.onAskForSlot = onAskForSlot
    onScrollEvent = onScroll
    if onScroll == nil {
      reports.forgetEvent()
    }
  }

  @discardableResult
  func unregisterSlot(_ slotView: UIView, deferCallbacks: Bool = false) -> Int? {
    let unbound = cells.remove(slotView, tellsLater: deferCallbacks)
    if cells.slots.isEmpty && hasPerformedInitialLoad { scheduleReload() }
    return unbound
  }

  internal func dispatchDeferredUnbind(slotIndex: Int) {
    cells.onUnbind?(slotIndex)
  }

  private func endAppScrollIfMoved() {
    // The list itself moves its offset while rows come in above the screen.
    if isApplyingProgrammaticOffset || metrics.inCommit { return }
    if pendingScrollOffset == nil && !needsPostLayoutPass { appScroll.endIfMoved(to: currentAlongAxisOffset) }
  }

  /// The box, the edges, the heights, the flags and the rows of one commit come one after the other, and only all of them
  /// say where the content ends. Until `endCommit` each part is only noted: the list limits, moves and reports nothing.
  /// False when it waits for `endCommit` already.
  @discardableResult
  internal func beginCommit() -> Bool {
    if metrics.inCommit { return false }
    endAppScrollIfMoved()
    standing = effectiveAlongAxisOffset
    commitChanged = false
    tellsPlaces = false
    metrics.openCommit(at: standing)
    return true
  }

  /// Where the list goes from `standing`, and by how much the content moved under the reader.
  private func closeCommit() -> (shift: CGFloat, target: CGFloat) {
    nextEdges = nil
    let shift = metrics.scrollOffset - standing
    let target = metrics.closeCommit(onItsWay: appScroll.isMoving)
    if configuredItemCount == 0 && wish?.place != .offset { wish = nil }
    guard let wish else { return (shift, target) }
    let end = self.target(of: wish)
    return (shift, metrics.horizontal ? end.x : end.y)
  }

  /// Goes to where the app scrolls in this commit, if it does.
  private func takeWish() -> Bool {
    guard let wish else { return false }
    self.wish = nil
    _ = scroll(to: wish.place, wish.offset, animated: false)
    return true
  }

  private func target(of wish: BakeListWish) -> CGPoint {
    clamped(metrics.offset(of: wish.place).map(pointForAlongAxis) ?? wish.offset)
  }

  /// All parts of the commit are in. The list goes to its place and says so, once.
  internal func endCommit() {
    guard metrics.inCommit else { return }
    let (shift, target) = closeCommit()
    guard commitChanged || wish != nil else { return }
    setNeedsLayout()
    syncContentSizeToCoreIfNeeded()
    // Keep the old owners until both the size and offset are final, before UIKit reuses their slots.
    defer {
      if configuredItemCount < loadedItemCount { cells.unbind(from: configuredItemCount) }
      if tellsPlaces { cells.reportPlaces(of: self) }
    }
    let isInLayout = isInLayoutPass || isInCellForItem
    if isInLayout && configuredItemCount > 0 { needsPostLayoutPass = true }
    if takeWish() { return }
    if configuredItemCount == 0 { applyContentOffsetProgrammatically(.zero); return }
    let hasCells = hasPerformedInitialLoad && bounds.width > 0 && bounds.height > 0
    if hasCells && appScroll.goal != nil && pendingScrollOffset == nil {
      moveContentOffset(by: shift)
    } else if !hasCells || isInLayout || pendingScrollOffset != nil {
      if pendingScrollOffset != nil || appScroll.goal != nil || abs(target - standing) > 0.25 {
        pendingScrollOffset = pointForAlongAxis(target)
      }
    } else if abs(target - standing) > 0.01 || abs(target - currentAlongAxisOffset) > 0.01 {
      moveContentOffset(by: target - standing, done: currentAlongAxisOffset - standing)
    }
  }

  /// The padding or the border changed. The rows go to their new places with the next layout, in the same frame.
  internal func setEdges(_ edges: BakeListEdges) {
    guard edges != metrics.edges else { return }
    endAppScrollIfMoved()
    let current = effectiveAlongAxisOffset
    let target = metrics.setEdges(edges, box: bounds.size, currentScrollOffset: current, onItsWay: appScroll.isMoving)
    listLayout.invalidateLayout()
    commitChanged = true
    guard configuredItemCount > 0 else { return }
    // Until then the cells are those of the old edges, which can be more than there is room for.
    slotNeed.waitsForLayout = true
    setNeedsLayout()
    if metrics.inCommit { return }
    syncContentSizeToCoreIfNeeded()
    if pendingScrollOffset != nil || !hasPerformedInitialLoad || bounds.width <= 0 || bounds.height <= 0 {
      pendingScrollOffset = pointForAlongAxis(target)
    } else if appScroll.goal != nil || abs(target - current) > 0.01 {
      moveContentOffset(by: target - current)
    }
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
    cells.forgetRows()
    listLayout.invalidateLayout()
    if metrics.inCommit {
      commitChanged = true
      if !cells.slots.isEmpty { scheduleReload() }
      return
    }
    syncContentSizeToCoreIfNeeded()
    if pendingScrollOffset != nil || !hasPerformedInitialLoad || bounds.width <= 0 || bounds.height <= 0 {
      pendingScrollOffset = pointForAlongAxis(target)
    } else if appScroll.goal != nil || abs(target - current) > 0.01 {
      moveContentOffset(by: target - current)
    }
    if !cells.slots.isEmpty {
      scheduleReload()
    }
  }

  /// The host tells JavaScript of a bind later, so the slot still shows its old row. The host calls the
  /// result right before it does.
  func bindWaits(slot index: Int, row: Int) -> () -> Void {
    cells.bindWaits(slot: index, row: row)
  }

  /// Called by `BakeUIKitHost` when Taffy computes a slot child's frame in dynamic-height mode.
  func onSlotMeasuredExtent(_ slotView: UIView, size: CGSize, fromFrame: Bool = true, mayChange: Bool = false) {
    let measured = metrics.horizontal ? size.width : size.height
    // Without a size the slot was never laid out.
    guard metrics.dynamicHeight, measured.isFinite && measured >= 0 && size != .zero,
          let row = cells.measurableRow(of: slotView, rowCount: configuredItemCount, extent: measured, fromFrame: fromFrame)
    else { return }

    endAppScrollIfMoved()
    let currentAlong = effectiveAlongAxisOffset

    let result = metrics.recordMeasuredExtent(
      row: row, extent: measured, currentScrollOffset: currentAlong, mayChange: mayChange,
      onItsWay: appScroll.isMoving
    )
    guard result.changed || metrics.emptyRowsChanged else { return }
    slotNeed.waitsForLayout = true
    listLayout.invalidateLayout()
    if metrics.inCommit {
      commitChanged = true
      tellsPlaces = true
      return
    }
    syncContentSizeToCoreIfNeeded()
    cells.reportPlaces(of: self)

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
    cells.forEachSlot { onSlotMeasuredExtent($0, size: $0.bakeLayoutFrame.size, fromFrame: false) }
    askForSlots()
  }

  /// Reads the height of each slot that got a row in this pass. A row that looks like the one before it in
  /// the slot brings no commit. A renderer may also commit later, so this height is not the final one.
  private func measureNewlyBoundSlots() {
    cells.forEachNewSlot { onSlotMeasuredExtent($0, size: $0.bakeLayoutFrame.size, fromFrame: false, mayChange: true) }
  }

  /// `offset` is the one of a scroll to an offset. A list without rows has no row and no end to go to.
  func scroll(to place: BakeListScrollGoal.Place, _ offset: CGPoint = .zero, animated: Bool) -> CGPoint {
    if metrics.itemCount == 0 && place != .offset { return currentOffset }
    appScroll.end()
    syncMetricsViewportIfNeeded()
    // UIKit would go on with a fling beside the scroll. A finger that moves the list ends the scroll instead.
    if isDecelerating { programmatically { setContentOffset(contentOffset, animated: false) } }
    let end = target(of: BakeListWish(place: place, offset: offset))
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
    // UICollectionView can run prepare and recenter its bounds synchronously inside the frame setter.
    let standalone = sizeChanged && hasPerformedInitialLoad && configuredItemCount > 0 && beginCommit()
    let along = effectiveAlongAxisOffset
    if frame != rect {
      frame = rect
      if hasBorder { bakeLayoutClipBackdrop(of: self) }
    }
    if sizeChanged {
      takeBox(edges: nextEdges ?? metrics.edges, from: along)
      slotNeed.waitsForLayout = true
      // Reposition surviving cells without recycling them.
      listLayout.invalidateLayout()
      if standalone { endCommit() }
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
    cells.slots.isEmpty ? 0 : configuredItemCount
  }

  public func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    guard let cell = dequeueReusableCell(withReuseIdentifier: Self.cellReuseId, for: indexPath) as? BakeListSlotCell else {
      return UICollectionViewCell()
    }
    bind(cell, row: indexPath.item)
    return cell
  }

  func beginAdoption() { cells.beginAdoption() }

  func finishAdoption() {
    guard cells.slots.isBaked else { return }
    cells.finishAdoption()
    emptyCells.tell(metrics, cells.onBind)
    // Scrolling beyond the baked pool left empty cells.
    bindCellsWithoutSlot()
    askForSlots()
  }

  private func bind(_ cell: BakeListSlotCell, row: Int) {
    let wasInCellForItem = isInCellForItem
    isInCellForItem = true
    defer { isInCellForItem = wasInCellForItem }

    guard let (slot, isMeasured) = cells.place(cell, row: row, of: self) else { return }
    // The height is read in the pass that runs, or else in the next one.
    if isMeasured && !isInLayoutPass { setNeedsLayout() }
    cells.tell(slot: slot, row: row)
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
    cells.unbind(sc, slotView: slotView)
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
