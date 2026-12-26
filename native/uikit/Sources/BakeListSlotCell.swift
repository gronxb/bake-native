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
  private var reachesUp = false

  override func apply(_ layoutAttributes: UICollectionViewLayoutAttributes) {
    super.apply(layoutAttributes)
    isUserInteractionEnabled = layoutAttributes.zIndex >= 0
    let up = layoutAttributes.zIndex == BakeListCellIndex.reachesUp
    if up != reachesUp { setNeedsLayout() }
    reachesUp = up
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard let hit = super.hitTest(point, with: event) else { return nil }
    return hostedSlotView?.bakeLeaves(hit) == true ? self : hit
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let child = contentView.subviews.first else { return }
    if !isDynamicHeight {
      if child.frame != contentView.bounds {
        child.frame = contentView.bounds
      }
    } else {
      // The slot of a cell that reaches up is 0 high, at the end of the cell.
      var origin = CGPoint.zero
      if reachesUp {
        if (superview as? BakeCollectionList)?.isHorizontal == true { origin.x = bounds.width } else { origin.y = bounds.height }
      }
      if child.frame.origin != origin { child.frame.origin = origin }
    }
  }
}

/// The cells that have a slot, by the slot.
@MainActor
extension Dictionary where Key == ObjectIdentifier, Value == BakeListSlotCell {
  /// The cell whose slot `row` takes over: one that is off the screen, or else one of an empty row when `row` has a
  /// height. That is the slot order of `bake-core/src/list_empty_rows.rs`.
  func toTakeOver(for row: Int, in list: BakeListMetrics, visible: Set<ObjectIdentifier>) -> BakeListSlotCell? {
    if let hidden = values.first(where: { !visible.contains(ObjectIdentifier($0)) }) { return hidden }
    return list.isEmpty(row) ? nil : values.first { list.isEmpty($0.boundRow) }
  }
}
#endif
