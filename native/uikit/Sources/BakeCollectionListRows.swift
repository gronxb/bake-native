#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// After a change of the data JS has moved the slots to other rows and shows them already
/// (`data-bake-list-rows`). The cells go to their new places without a bind, so a field keeps its focus.
extension BakeCollectionList {
  /// UIKit takes one index path for each row that comes or goes. Above this a reload is cheaper.
  private static let mostChangedRows = 2_000

  /// Reads the rows of the last change once. Until `followRows`, the slots have new contents but old rows,
  /// so nothing may be measured.
  func readRows(of node: OpaquePointer) {
    var seq: UInt32 = 0
    let count = bake_native_node_list_rows(node, lastRowsSeq, &seq, nil, 0)
    guard count > 0 else { return }
    var rows = [UInt32](repeating: 0, count: count)
    _ = bake_native_node_list_rows(node, lastRowsSeq, &seq, &rows, count)
    lastRowsSeq = seq
    nextRows = rows.map { Int(clamping: $0) }
  }

  /// Call `layoutIfNeeded` first. UIKit finishes a waiting layout when an item update starts, and must not
  /// see the new count then.
  func followRows(itemCount: Int, itemHeight: CGFloat, horizontal: Bool, flags: BakeListFlags) {
    guard let rows = nextRows else { return }
    let prepended = nextPrepend
    nextRows = nil
    nextPrepend = 0
    let before = configuredItemCount
    let after = max(0, itemCount)
    let cells = slotOwners.values.compactMap { cell -> (cell: SlotCell, slot: Int)? in
      guard cell.boundRow >= 0, let view = cell.hostedSlotView, let slot = slots.index(of: view) else { return nil }
      return (cell, slot)
    }
    let moves = BakeListRowChanges.moves(
      bound: cells.map { (slot: $0.slot, row: $0.cell.boundRow) }, rows: rows, count: after)
    let ready = hasPerformedInitialLoad && !needsReload && !isInLayoutPass
      && !slots.isEmpty && !slots.isBaked && bounds.width > 0 && bounds.height > 0
      && before > 0 && after > 0 && abs(after - before) <= Self.mostChangedRows
      && metrics.horizontal == horizontal && metrics.flags == flags
      && abs(metrics.estimatedItemExtent - max(1, itemHeight)) <= 0.01
      && loadedItemCount == before && numberOfItems(inSection: 0) == before

    // The cells take their rows in any case: that is what JS shows in them now.
    for (cell, slot) in cells { cell.boundRow = rows.indices.contains(slot) ? rows[slot] : -1 }

    guard ready, let moves else {
      scheduleReload()
      if prepended > 0 { applyPrepend(delta: prepended) }
      setListConfig(itemCount: after, itemHeight: itemHeight, horizontal: horizontal, flags: flags)
      return
    }

    syncMetricsViewportIfNeeded()
    let current = effectiveAlongAxisOffset
    var target = current
    if prepended > 0 { target = metrics.prepend(delta: prepended, currentScrollOffset: current) }
    target = metrics.syncConfig(
      itemCount: after, itemHeight: itemHeight, horizontal: horizontal, flags: flags, currentScrollOffset: target)
    configuredItemCount = after
    loadedItemCount = after

    let changes = BakeListRowChanges(before: before, after: after, moves: moves)
    let path = { (row: Int) in IndexPath(item: row, section: 0) }
    changeItems(from: current, to: target, holdOffset: true) {
      performBatchUpdates {
        deleteItems(at: changes.deleted.map(path))
        insertItems(at: changes.inserted.map(path))
        for move in changes.moves { moveItem(at: path(move.from), to: path(move.to)) }
      }
    }
    setNeedsLayout()
  }

  /// Runs a UIKit item update without animation. With `holdOffset` the content offset goes to `target`
  /// together with the layout, so rows that stay visible never leave the viewport (no unbind and bind).
  func changeItems(from current: CGFloat, to target: CGFloat, holdOffset: Bool, _ update: () -> Void) {
    let previous = isApplyingProgrammaticOffset
    if holdOffset {
      let delta = target - current
      let point = pointForAlongAxis(target)
      listLayout.pendingContentOffsetAdjustment = metrics.horizontal
        ? CGPoint(x: delta, y: 0)
        : CGPoint(x: 0, y: delta)
      listLayout.pendingTargetContentOffset = CGPoint(
        x: point.x - adjustedContentInset.left,
        y: point.y - adjustedContentInset.top
      )
      isApplyingProgrammaticOffset = true
    }
    UIView.performWithoutAnimation(update)
    if holdOffset {
      isApplyingProgrammaticOffset = previous
      listLayout.pendingContentOffsetAdjustment = .zero
      listLayout.pendingTargetContentOffset = nil
    }
    if abs(currentAlongAxisOffset - target) > 0.25 || (holdOffset && abs(target - current) > 0.25) {
      applyContentOffsetProgrammatically(pointForAlongAxis(target), animated: false)
    }
    syncContentSizeToCoreIfNeeded()
    syncBoundSlotLayoutsToCore()
  }
}
#endif
