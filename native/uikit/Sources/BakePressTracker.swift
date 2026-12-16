import CoreGraphics

/// When one finger's touch is a press, as the web's `click` is: it lands on lift however long the
/// finger was held, unless the finger moved more than `allowableMovement` points from where it went
/// down (UIKit's tap allowance, so a drag or scroll is never a press) or a second finger joined.
/// No UIKit, so the rule is unit-tested on macOS too; `BakeNativeTapGesture` feeds it touches.
struct BakePressTracker: Sendable {
  static let allowableMovement: CGFloat = 10

  private var start: CGPoint?
  private(set) var failed = false

  /// A finger went down at `point`, `fingers` touching in all.
  mutating func began(at point: CGPoint, fingers: Int) {
    if start != nil || fingers > 1 {
      failed = true
      return
    }
    start = point
  }

  /// The finger moved to `point`. Returns whether the touch can still be a press.
  mutating func moved(to point: CGPoint) -> Bool {
    if let start, hypot(point.x - start.x, point.y - start.y) > Self.allowableMovement {
      failed = true
    }
    return !failed
  }

  /// The finger lifted at `point`. Returns whether the touch was a press.
  mutating func ended(at point: CGPoint) -> Bool {
    moved(to: point) && start != nil
  }
}
