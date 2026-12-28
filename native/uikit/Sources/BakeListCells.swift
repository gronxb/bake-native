#if canImport(UIKit)
import UIKit

/// What the cells read from their list. JavaScript can change it in each call that it gets, so it is read when it is
/// needed and never kept. The list gives itself to each call that needs it: a stored weak one costs a load each time.
@MainActor
protocol BakeListCellSource: AnyObject {
  var isDynamicHeight: Bool { get }
  var rowCount: Int { get }
  /// UIKit has asked for cells before.
  var isLoaded: Bool { get }
  var visibleCells: [UICollectionViewCell] { get }
  func rowPlace(at row: Int) -> CGPoint
  /// The slot that JavaScript made for `row`, if it was asked for one.
  func slotNamed(for row: Int) -> Int?
  /// The cell of `owners` that gives its slot to `row`, or nil.
  func cellToTakeOver(
    for row: Int, from owners: [ObjectIdentifier: BakeListSlotCell], visible: Set<ObjectIdentifier>
  ) -> BakeListSlotCell?
}

/// Which slot is in which cell of a list, and which row it shows. UIKit makes the cells and takes them back. The core
/// and JavaScript hear of each change from here.
@MainActor
final class BakeListCells {
  let coreReports = BakeListCoreReports()
  var onBind: (@MainActor (Int, Int) -> Void)?
  var onUnbind: (@MainActor (Int) -> Void)?

  private(set) var slots = BakeListSlots<UIView>()
  /// The cells that have a slot, by the slot.
  private(set) var owners: [ObjectIdentifier: BakeListSlotCell] = [:]
  /// A slot has another row since the last pass, and its height is not read yet.
  private var hasNewRows = false
  /// A cell on the screen has no slot. It gets one when another cell needs its slot no more.
  private(set) var isShort = false

  // MARK: - Slots

  func insert(_ slotView: UIView, at index: Int) -> Bool { slots.insert(slotView, at: index) }

  /// The index of the slot when it had a row and JavaScript hears that later.
  func remove(_ slotView: UIView, tellsLater: Bool) -> Int? {
    var unbound: Int?
    if let cell = owners.removeValue(forKey: ObjectIdentifier(slotView)) {
      if !tellsLater {
        unbind(cell, slotView: slotView)
      } else if cell.boundRow >= 0 {
        cell.boundRow = -1
        unbound = slots.index(of: slotView)
      }
      cell.hostedSlotView = nil
    } else if !tellsLater {
      coreReports.slot(slotView, row: -1)
    }
    coreReports.forget(slotView)
    slotView.removeFromSuperview()
    slots.remove(slotView)
    return unbound
  }

  func beginAdoption() { slots.beginAdoption() }

  func finishAdoption() { slots.finishAdoption { owners[ObjectIdentifier($0)] != nil } }

  /// The result is to be called right before JavaScript hears of the bind.
  func bindWaits(slot index: Int, row: Int) -> () -> Void {
    let slot = slots.wait(at: index, row: row)
    return { [weak self, weak slot] in if let slot { self?.slots.told(slot, row: row) } }
  }

  // MARK: - Rows

  /// Shows `row` in `cell`, with the slot that the cell has or with one that it gets now. The result is the index of
  /// that slot when it showed another row before, and whether its height is to be read. `tell` is next.
  func place(_ cell: BakeListSlotCell, row: Int, of source: some BakeListCellSource) -> (slot: Int, isMeasured: Bool)? {
    cell.isDynamicHeight = source.isDynamicHeight
    if slots.isBaked, let previous = cell.hostedSlotView, cell.boundRow != row { unbind(cell, slotView: previous) }
    guard let slotView = cell.hostedSlotView ?? giveSlot(to: cell, row: row, source),
          let index = slots.index(of: slotView)
    else { return nil }

    if source.isDynamicHeight {
      if slotView.frame.origin != .zero { slotView.frame.origin = .zero }
    } else if slotView.frame != cell.contentView.bounds {
      slotView.frame = cell.contentView.bounds
    }
    let changed = cell.boundRow != row
    cell.boundRow = row
    coreReports.slot(slotView, row: row, origin: source.rowPlace(at: row))
    guard changed else { return nil }
    let isMeasured = source.isDynamicHeight
    if isMeasured {
      cell.hasBindRecipient = slots.isBaked || onBind != nil
      cell.isNewlyBound = true
      hasNewRows = true
    }
    return (index, isMeasured)
  }

  /// JavaScript draws `row` in the slot. A first screen that waits for JavaScript has its rows already.
  func tell(slot index: Int, row: Int) {
    if !slots.isBaked { onBind?(index, row) }
  }

  private func giveSlot(to cell: BakeListSlotCell, row: Int, _ source: some BakeListCellSource) -> UIView? {
    guard let slotView = slots.take(for: row, named: source.slotNamed(for: row)) ?? takeOver(for: row, source) else {
      isShort = true
      return nil
    }
    let id = ObjectIdentifier(slotView)
    if let old = owners[id] { unbind(old, slotView: slotView) }
    owners[id] = cell
    cell.hostedSlotView = slotView
    slotView.autoresizingMask = Self.resizing(source.isDynamicHeight)
    cell.contentView.addSubview(slotView)
    return slotView
  }

  private func takeOver(for row: Int, _ source: some BakeListCellSource) -> UIView? {
    if slots.isBaked { return nil }
    let visible = Set(source.visibleCells.map { ObjectIdentifier($0) })
    guard let old = source.cellToTakeOver(for: row, from: owners, visible: visible), let slotView = old.hostedSlotView
    else { return nil }
    unbind(old, slotView: slotView)
    old.hostedSlotView = nil
    owners.removeValue(forKey: ObjectIdentifier(slotView))
    if visible.contains(ObjectIdentifier(old)) { isShort = true }
    return slotView
  }

  func unbind(_ cell: BakeListSlotCell, slotView: UIView) {
    guard cell.boundRow >= 0 else { return }
    cell.boundRow = -1
    coreReports.slot(slotView, row: -1)
    if slots.isBaked {
      owners.removeValue(forKey: ObjectIdentifier(slotView))
      cell.hostedSlotView = nil
      slotView.removeFromSuperview()
    } else if let index = slots.index(of: slotView) {
      onUnbind?(index)
    }
  }

  /// The rows from `first` on are gone.
  func unbind(from first: Int) {
    for (id, cell) in owners {
      if cell.boundRow >= first, let slotView = cell.hostedSlotView, ObjectIdentifier(slotView) == id {
        unbind(cell, slotView: slotView)
      }
    }
  }

  func unbindHidden(in source: some BakeListCellSource) {
    let visible = Set(source.visibleCells.map { ObjectIdentifier($0) })
    for cell in owners.values where cell.boundRow >= 0 && !visible.contains(ObjectIdentifier(cell)) {
      if let slotView = cell.hostedSlotView { unbind(cell, slotView: slotView) }
    }
  }

  /// Rows came or went, so no cell knows its row.
  func forgetRows() {
    for cell in owners.values { cell.boundRow = -1 }
  }

  /// Whether a cell on the screen has no slot while there is one that nobody needs.
  var canFill: Bool {
    isShort && !slots.isBaked && (slots.hasFree || owners.values.contains { $0.boundRow < 0 })
  }

  /// `bind` gets each cell on the screen without a slot. UIKit asks only once for the cell of such a row.
  func fill(in source: some BakeListCellSource, _ bind: (BakeListSlotCell) -> Void) {
    isShort = false
    for case let cell as BakeListSlotCell in source.visibleCells where cell.hostedSlotView == nil { bind(cell) }
  }

  // MARK: - Heights and places

  /// The row of a slot whose height counts now. A slot that JavaScript did not hear of still shows another row.
  func measurableRow(of slotView: UIView, rowCount: Int, extent: CGFloat? = nil, fromFrame: Bool = false) -> Int? {
    guard !slots.isWaiting(slotView), let cell = owners[ObjectIdentifier(slotView)],
          (0..<rowCount).contains(cell.boundRow) else { return nil }
    if let extent, !slots.accepts(slotView, row: cell.boundRow, extent: extent, fresh: fromFrame || cell.hasBindRecipient) {
      return nil
    }
    return cell.boundRow
  }

  func forEachSlot(_ read: (UIView) -> Void) {
    for cell in owners.values {
      cell.isNewlyBound = false
      if let slotView = cell.hostedSlotView { read(slotView) }
    }
  }

  /// The slots that got a row since the last call.
  func forEachNewSlot(_ read: (UIView) -> Void) {
    guard hasNewRows else { return }
    hasNewRows = false
    for cell in owners.values where cell.isNewlyBound {
      cell.isNewlyBound = false
      if let slotView = cell.hostedSlotView { read(slotView) }
    }
  }

  func setDynamicHeight(_ isDynamic: Bool) {
    for cell in owners.values {
      cell.isDynamicHeight = isDynamic
      cell.hostedSlotView?.autoresizingMask = Self.resizing(isDynamic)
    }
  }

  func reportPlaces(of source: some BakeListCellSource) {
    for slotView in slots.views {
      if let cell = owners[ObjectIdentifier(slotView)], cell.boundRow >= 0 && cell.boundRow < source.rowCount {
        coreReports.slot(slotView, row: cell.boundRow, origin: source.rowPlace(at: cell.boundRow))
      } else if source.isLoaded || source.rowCount == 0 {
        coreReports.slot(slotView, row: -1)
      }
    }
  }

  private static func resizing(_ isDynamic: Bool) -> UIView.AutoresizingMask {
    isDynamic ? [] : [.flexibleWidth, .flexibleHeight]
  }
}

extension BakeCollectionList: BakeListCellSource {
  var rowCount: Int { configuredItemCount }

  var isLoaded: Bool { hasPerformedInitialLoad }

  /// From the outer corner of the list, as the core counts.
  func rowPlace(at row: Int) -> CGPoint {
    let (origin, corner) = (metrics.rowContentOriginPoint(at: row), metrics.edges.corner)
    return CGPoint(x: origin.x + corner.x, y: origin.y + corner.y)
  }

  func slotNamed(for row: Int) -> Int? { slotNeed.slot(for: row) }

  func cellToTakeOver(
    for row: Int, from owners: [ObjectIdentifier: BakeListSlotCell], visible: Set<ObjectIdentifier>
  ) -> BakeListSlotCell? {
    owners.toTakeOver(for: row, in: metrics, visible: visible)
  }
}
#endif
