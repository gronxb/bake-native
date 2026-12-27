#if canImport(UIKit)
import UIKit

/// The cell of a `BakeCollectionList`. It shows one slot of the pool, and the slot has the row `boundRow`.
@MainActor
final class BakeListSlotCell: UICollectionViewCell {
  weak var hostedSlotView: UIView?
  var boundRow: Int = -1
  var isDynamicHeight: Bool = false
  /// The slot got `boundRow` and no height was read since.
  var isNewlyBound = false
  /// The `BakeListCellIndex` of a closed row whose cell reaches for the reader, or 0.
  private var reach = 0

  override func apply(_ layoutAttributes: UICollectionViewLayoutAttributes) {
    super.apply(layoutAttributes)
    isUserInteractionEnabled = layoutAttributes.zIndex >= 0
    if reach != layoutAttributes.zIndex { setNeedsLayout() }
    reach = layoutAttributes.zIndex
  }

  /// Where the row is. The cell of a closed row that reaches for the reader is larger, but its row is 0 high.
  private var rowBounds: CGRect {
    var row = bounds
    guard reach != 0 else { return row }
    let isUp = reach == BakeListCellIndex.reachesUp
    if (superview as? BakeCollectionList)?.isHorizontal == true {
      if isUp { row.origin.x = row.maxX }
      row.size.width = 0
    } else {
      if isUp { row.origin.y = row.maxY }
      row.size.height = 0
    }
    return row
  }

  override var accessibilityFrame: CGRect {
    get { reach == 0 ? super.accessibilityFrame : UIAccessibility.convertToScreenCoordinates(rowBounds, in: self) }
    set { super.accessibilityFrame = newValue }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let hit = super.hitTest(point, with: event) else { return nil }
    return hostedSlotView?.bakeLeaves(hit) == true ? self : hit
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let row = rowBounds
    if contentView.frame != row { contentView.frame = row }
    guard let child = contentView.subviews.first else { return }
    if !isDynamicHeight {
      if child.frame != contentView.bounds {
        child.frame = contentView.bounds
      }
    } else if child.frame.origin != .zero {
      child.frame.origin = .zero
    }
  }
}

/// The cells that have a slot, by the slot.
@MainActor
extension Dictionary where Key == ObjectIdentifier, Value == BakeListSlotCell {
  /// One of an empty row: first one that its run does not need to tell that it grew.
  private func emptiest(in list: BakeListMetrics) -> BakeListSlotCell? {
    var best: (cell: BakeListSlotCell, isExtra: Bool)?
    for cell in values where list.isEmpty(cell.boundRow) {
      let isExtra = list.isExtra(cell.boundRow)
      if let best, best.isExtra != isExtra ? best.isExtra : best.cell.boundRow > cell.boundRow { continue }
      best = (cell, isExtra)
    }
    return best?.cell
  }

  /// The cell whose slot `row` takes over: one that is off the screen, or else one of an empty row when `row` has a
  /// height. That is the slot order of `bake-core/src/list_empty_rows.rs`. A cell that UIKit has just made is not in
  /// `visible` yet, so the place of its row in `bounds` counts too. After a reload `row` itself can have an old cell.
  func toTakeOver(
    for row: Int, in list: BakeListMetrics, visible: Set<ObjectIdentifier>, _ bounds: CGRect
  ) -> BakeListSlotCell? {
    let hidden = values.filter { !visible.contains(ObjectIdentifier($0)) }
    func isInView(_ row: Int) -> Bool {
      row >= 0 && row < list.itemCount && list.hasCell(at: row) && list.cellFrame(at: row).intersects(bounds)
    }
    let old = hidden.first { $0.boundRow == row } ?? hidden.first { !isInView($0.boundRow) }
    if let old { return old }
    return list.isEmpty(row) ? nil : emptiest(in: list)
  }
}
#endif
