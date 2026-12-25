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
    } else if child.frame.origin != .zero {
      child.frame.origin = .zero
    }
  }
}
#endif
