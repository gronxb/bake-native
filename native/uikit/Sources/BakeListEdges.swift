import CoreGraphics

/// Padding and border of a list, as the core resolved them. The rows lie inside the padding, and it scrolls with them.
/// The border stays around the scrollport. A list that scrolls `horizontal` starts at its left edge, any other one at
/// the top.
///
/// `BakeListMetrics` counts from the padding box, as the DOM does. UIKit and the core count from the outer corner of the
/// list, where the border is part of the content. The offset is the same number for both.
struct BakeListEdges: Equatable, Sendable {
  struct Sides: Equatable, Sendable {
    var top: CGFloat = 0
    var right: CGFloat = 0
    var bottom: CGFloat = 0
    var left: CGFloat = 0
  }

  var padding = Sides()
  var border = Sides()

  /// The padding before the first row, and the one after the last row.
  func paddingAlong(horizontal: Bool) -> (before: CGFloat, after: CGFloat) {
    horizontal ? (padding.left, padding.right) : (padding.top, padding.bottom)
  }

  /// The upper left corner of the padding box in a list.
  var corner: CGPoint { CGPoint(x: border.left, y: border.top) }

  /// The padding box of a list of `size`.
  func scrollport(of size: CGSize) -> CGSize {
    CGSize(
      width: max(0, size.width - border.left - border.right), height: max(0, size.height - border.top - border.bottom)
    )
  }

  /// The content of the padding box with the border around it.
  func withBorder(_ content: CGSize) -> CGSize {
    CGSize(
      width: content.width + border.left + border.right, height: content.height + border.top + border.bottom
    )
  }
}
