#if canImport(UIKit)
import CoreGraphics

/// Where a swipe back starts and which way it goes. The edge is the one where the text starts.
enum BakeEdgeSwipe {
  static let width: CGFloat = 32

  static func startsInZone(_ x: CGFloat, of width: CGFloat, isRightToLeft: Bool) -> Bool {
    isRightToLeft ? x >= width - Self.width : x <= Self.width
  }

  /// `velocity`: of the finger when the drag begins.
  static func goesBack(_ velocity: CGPoint, isRightToLeft: Bool) -> Bool {
    (isRightToLeft ? -velocity.x : velocity.x) > 0 && abs(velocity.x) >= abs(velocity.y)
  }
}
#endif
