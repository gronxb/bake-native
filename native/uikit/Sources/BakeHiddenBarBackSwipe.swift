#if canImport(UIKit)
import ObjectiveC
import UIKit

/// UIKit's own delegate refuses a swipe back while the navigation bar is hidden. This one takes its place while a page
/// of ours without a bar is on top, and only says whether the swipe may begin. The other questions go to UIKit's object.
@MainActor
final class BakeHiddenBarBackSwipe: NSObject, UIGestureRecognizerDelegate {
  private weak var nav: UINavigationController?
  private weak var gesture: UIGestureRecognizer?
  /// UIKit's object. It gets its place back.
  private nonisolated(unsafe) weak var original: (any UIGestureRecognizerDelegate)?

  private init(_ gesture: UIGestureRecognizer, in nav: UINavigationController) {
    self.nav = nav
    self.gesture = gesture
    original = gesture.delegate
  }

  /// After each change of the top page or its bar.
  static func sync(_ nav: UINavigationController) {
    let wanted = nav.isNavigationBarHidden && nav.topViewController is BakePageController
    for gesture in nav.backGestures {
      if let ours = gesture.delegate as? BakeHiddenBarBackSwipe {
        if !wanted { ours.remove() }
      } else if wanted, let delegate = gesture.delegate, isUIKits(delegate) {
        BakeHiddenBarBackSwipe(gesture, in: nav).install()
      }
    }
  }

  /// A host that set a delegate answers for itself.
  private static func isUIKits(_ delegate: any UIGestureRecognizerDelegate) -> Bool {
    Bundle(for: type(of: delegate)) == Bundle(for: UINavigationController.self)
  }

  private nonisolated(unsafe) static var key: UInt8 = 0

  /// A recognizer holds its delegate weakly, so it also gets this object as a value of its own.
  private func install() {
    guard let gesture else { return }
    objc_setAssociatedObject(gesture, &Self.key, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    gesture.delegate = self
  }

  private func remove() {
    guard let gesture else { return }
    gesture.delegate = original
    objc_setAssociatedObject(gesture, &Self.key, nil, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let nav, nav.viewControllers.count > 1, nav.transitionCoordinator == nil,
          let page = nav.topViewController as? BakePageController, !page.preventsDismiss else { return false }
    // `BakeScreenInteractivePop` drives a page with an animation of its own.
    return page.animator == nil || !(nav.delegate is BakeNativeRootView)
  }

  /// Only the questions of the public protocol, so nothing answers for UIKit in its private ones.
  private nonisolated static func isPublic(_ question: Selector) -> Bool {
    protocol_getMethodDescription(UIGestureRecognizerDelegate.self, question, false, true).name != nil
  }

  override nonisolated func responds(to question: Selector!) -> Bool {
    super.responds(to: question) || Self.isPublic(question) && original?.responds(to: question) == true
  }

  override nonisolated func forwardingTarget(for question: Selector!) -> Any? {
    Self.isPublic(question) ? original : nil
  }
}
#endif
