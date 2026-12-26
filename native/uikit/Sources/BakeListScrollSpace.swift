import CoreGraphics

/// The two ways to count the offset of a list: UIKit's, which starts at the inset, and the list's own, which starts at
/// its content.
struct BakeListScrollSpace: Equatable {
  /// The inset at the left and upper edge, and the one at the right and lower edge.
  var before: CGPoint = .zero
  var after: CGPoint = .zero

  /// The list's offset for UIKit's `raw`. A list that bounces at its start stands at 0.
  func offset(of raw: CGPoint) -> CGPoint {
    CGPoint(x: max(0, raw.x + before.x), y: max(0, raw.y + before.y))
  }

  /// UIKit's offset for the list's `offset`.
  func raw(of offset: CGPoint) -> CGPoint {
    CGPoint(x: offset.x - before.x, y: offset.y - before.y)
  }

  /// The nearest offset to `target` at which a box of `size` shows only `content`.
  func clamped(_ target: CGPoint, content: CGSize, in size: CGSize) -> CGPoint {
    CGPoint(
      x: min(max(0, target.x), max(0, content.width - size.width + before.x + after.x)),
      y: min(max(0, target.y), max(0, content.height - size.height + before.y + after.y))
    )
  }
}
