import CoreGraphics

/// The two ways to count the offset of a list. UIKit counts from the inset. The core and the app count from the start
/// of the content.
internal struct BakeListOffsets {
  /// The inset at the left and the top.
  let start: CGPoint
  /// The inset at the right and the bottom.
  let end: CGPoint

  /// Where the list stands with this offset of UIKit. A pull over the start counts as the start.
  func fromStart(_ contentOffset: CGPoint) -> CGPoint {
    CGPoint(x: max(0, contentOffset.x + start.x), y: max(0, contentOffset.y + start.y))
  }

  /// UIKit's offset for `target`.
  func contentOffset(for target: CGPoint) -> CGPoint { CGPoint(x: target.x - start.x, y: target.y - start.y) }

  /// `target` within the content.
  func clamped(_ target: CGPoint, content: CGSize, viewport: CGSize) -> CGPoint {
    CGPoint(
      x: min(max(0, target.x), max(0, content.width - viewport.width + start.x + end.x)),
      y: min(max(0, target.y), max(0, content.height - viewport.height + start.y + end.y))
    )
  }
}

#if canImport(UIKit)
import UIKit

extension BakeListOffsets {
  init(inset: UIEdgeInsets) {
    self.init(start: CGPoint(x: inset.left, y: inset.top), end: CGPoint(x: inset.right, y: inset.bottom))
  }
}
#endif
