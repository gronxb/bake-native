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

  /// Whether `scroller` keeps the touch that `event` hit-tests from its content. Only a finger stops
  /// a scroll: not a mouse, and not a lookup without an event. Changes nothing, so UIKit may repeat it.
  static func takes(_ scroller: UIScrollView, _ event: UIEvent?) -> Bool {
    guard let event, event.type == .touches, event.buttonMask.isEmpty else { return false }
    return isCoasting(scroller)
  }

  /// Whether a scroll view of the app around `root` keeps the touch from the whole root.
  static func takesAround(_ root: UIView, _ event: UIEvent?) -> Bool {
    scrollers(from: root.superview).contains { takes($0, event) }
  }

  /// Whether the touch that hit `view` stopped a scroll.
  static func stops(at view: UIView?) -> Bool {
    scrollers(from: view).contains { isCoasting($0) }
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
  static func stopInner(from content: UIView?, upTo taker: UIView?) {
    guard let content, let taker, content.isDescendant(of: taker) else { return }
    for scroller in scrollers(from: content) {
      if scroller === taker { return }
      if isCoasting(scroller) { scroller.setContentOffset(scroller.contentOffset, animated: false) }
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
