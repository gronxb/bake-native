import CoreGraphics

/// Where a root is in its window, and the bars around it, when its page took its insets.
struct BakeRootPlace: Equatable, Sendable {
  var window: ObjectIdentifier
  var windowInsets: BakeRootInsets
  /// The view of the screen that holds the root: its place in the window, and its insets.
  var screenOrigin: CGPoint
  var screenInsets: BakeRootInsets
  var origin: CGPoint
  var size: CGSize

  /// Whether the root is only somewhere else: the same window, bars and size.
  func onlyMoved(to next: BakeRootPlace) -> Bool {
    window == next.window
      && BakeRootInsets.insetsEqual(windowInsets, next.windowInsets)
      && hasSameBars(as: next)
      && abs(size.width - next.size.width) <= 0.5
      && abs(size.height - next.size.height) <= 0.5
      && !origin.isNear(next.origin)
  }

  /// A screen that moves down or up gets other insets at its top and bottom because it moves, and one that moves
  /// sideways at its sides. Any other change of its insets is a bar: a pushed screen comes in from the side and gets
  /// the navigation bar on the way.
  private func hasSameBars(as next: BakeRootPlace) -> Bool {
    var insets = next.screenInsets
    if abs(screenOrigin.y - next.screenOrigin.y) >= 0.01 { (insets.top, insets.bottom) = (screenInsets.top, screenInsets.bottom) }
    if abs(screenOrigin.x - next.screenOrigin.x) >= 0.01 { (insets.left, insets.right) = (screenInsets.left, screenInsets.right) }
    return BakeRootInsets.insetsEqual(screenInsets, insets)
  }
}

/// When a page takes the insets that UIKit reports for its root.
///
/// UIKit changes the insets of a view on every step that it moves under a bar. A page that followed would be laid out
/// again on each step, so while the root only moves, the page keeps its insets and takes the new ones once, at rest.
/// Every other change is taken at once. So is a move that UIKit animates: its insets are those of the end already.
struct BakeRootMotion: Sendable {
  /// App code can move a root less often than the screen draws, so without a finger two equal frames are not yet rest.
  static let restSeconds = 0.05

  private(set) var isMoving = false
  private var taken: BakeRootPlace?
  private var last: CGPoint?
  private var stillSince = 0.0
  private var afterTouch = false

  /// New insets at `place` (nil: no window or no document). Whether the page takes them now.
  mutating func takes(at place: BakeRootPlace?, animated: @autoclosure () -> Bool) -> Bool {
    if let taken, let place, taken.onlyMoved(to: place), !animated() {
      if !isMoving {
        isMoving = true
        last = nil
        afterTouch = false
      }
      return false
    }
    take(at: place)
    return true
  }

  /// The page has the insets of `place`.
  mutating func take(at place: BakeRootPlace?) {
    taken = place
    isMoving = false
  }

  /// One frame while the root moves. `touched`: a finger is on a scroll view around it, or that view still coasts.
  /// Whether the root is at rest.
  mutating func isAtRest(origin: CGPoint, touched: Bool, at time: Double) -> Bool {
    guard isMoving else { return false }
    let same = last.map { $0.isNear(origin) } ?? false
    last = origin
    if touched || !same {
      afterTouch = touched
      stillSince = time
      return false
    }
    // Half a millisecond of slack: a sum of frame times is not exact.
    return afterTouch || time - stillSince >= Self.restSeconds - 0.0005
  }
}

extension CGPoint {
  fileprivate func isNear(_ other: CGPoint) -> Bool { abs(x - other.x) < 0.01 && abs(y - other.y) < 0.01 }
}
