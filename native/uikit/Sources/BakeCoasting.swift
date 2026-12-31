#if canImport(UIKit)
import UIKit

/// A scroll that still moves after the finger left it. The next touch on it only stops it, as in any
/// iOS list: UIKit keeps that touch from the content's own controls, but not from recognizers.
///
/// Settling on a page or snap point and the bounce at the end count as coasting. An animated
/// `scrollTo` does not, and neither does a scroll that reached the end: UIKit ended it.
@MainActor
enum BakeCoasting {
  /// Replaceable: a test cannot fling.
  static var isCoasting: @MainActor (UIScrollView) -> Bool = { $0.isDecelerating }

  private struct Taker { weak var scroller: UIScrollView? }

  /// The scroll views that took a touch in the lookups of the newest event, and that event's time. UIKit
  /// ends some scrolls, such as the bounce, between the lookup and the first question about the touch.
  private static var takers: [Taker] = []
  private static var takenAt: TimeInterval?

  /// Whether `scroller` keeps the touch that `event` hit-tests from its content. Only a finger stops
  /// a scroll: not a mouse, and not a lookup without an event. UIKit repeats the lookup, and one event
  /// gets one answer. The scroll itself is not touched here.
  static func takes(_ scroller: UIScrollView, _ event: UIEvent?) -> Bool {
    guard let event, event.type == .touches, event.buttonMask.isEmpty else { return false }
    if takenAt != event.timestamp {
      takers = []
      takenAt = event.timestamp
    }
    if took(scroller, at: event.timestamp) { return true }
    guard isCoasting(scroller) else { return false }
    takers.append(Taker(scroller: scroller))
    return true
  }

  /// Ends the record of a touch that ended or was cancelled. If a touch never came, the next lookup does.
  static func forget() {
    takers = []
    takenAt = nil
  }

  private static func took(_ scroller: UIScrollView, at time: TimeInterval?) -> Bool {
    time != nil && time == takenAt && takers.contains { $0.scroller === scroller }
  }

  /// Whether a scroll view of the app around `root` keeps the touch from the whole root.
  static func takesAround(_ root: UIView, _ event: UIEvent?) -> Bool {
    scrollers(from: root.superview).contains { takes($0, event) }
  }

  /// Whether the touch that hit `view` and began at `time` stopped a scroll. A scroll view with its own
  /// lookup, such as one of the app inside the page, still says so itself.
  static func stops(at view: UIView?, time: TimeInterval? = nil) -> Bool {
    scrollers(from: view).contains { isCoasting($0) || took($0, at: time) }
  }

  /// Whether a scroll view of the app, or the one a sheet is presented in, can scroll around `view`.
  /// The core knows the page's own.
  static func hostCanScroll(around view: UIView?) -> Bool {
    scrollers(from: view).contains { scroller in
      guard !(scroller is BakeScrollView), !(scroller is BakeCollectionList), scroller.isScrollEnabled else {
        return false
      }
      let inset = scroller.adjustedContentInset
      return scroller.contentSize.height + inset.top + inset.bottom > scroller.bounds.height + 0.5
        || scroller.contentSize.width + inset.left + inset.right > scroller.bounds.width + 0.5
    }
  }

  /// Stops the scrolls between `content` and the scroll view that took the touch. They never see it.
  static func stopInner(from content: UIView?, upTo taker: UIView?, time: TimeInterval? = nil) {
    guard let content, let taker, content.isDescendant(of: taker) else { return }
    for scroller in scrollers(from: content) {
      if scroller === taker { return }
      guard isCoasting(scroller) || took(scroller, at: time) else { continue }
      if let scroll = scroller as? BakeScrollView {
        scroll.stopCoasting()
      } else {
        scroller.setContentOffset(scroller.contentOffset, animated: false)
      }
    }
  }

  private static func scrollers(from view: UIView?) -> some Sequence<UIScrollView> {
    sequence(first: view, next: { $0?.superview }).lazy.prefix { $0 != nil }.compactMap { $0 as? UIScrollView }
  }
}

/// The scroll view a sheet is presented in.
@MainActor
final class BakeSheetScrollView: UIScrollView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit != nil && BakeCoasting.takes(self, event) ? self : hit
  }
}
#endif
