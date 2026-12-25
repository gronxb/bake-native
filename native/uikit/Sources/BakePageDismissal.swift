#if canImport(UIKit)
import UIKit

/// `preventDismiss` of a pushed page: a native back leaves the page alone and tells the app that the user tried.
/// The state machine of `@bake-native/screens` decides which pages; this file only covers each way back that UIKit has.
extension BakePageController {
  func setPreventsDismiss(_ prevents: Bool, in nav: UINavigationController) {
    guard false, prevents != preventsDismiss else { return } // red run: the flag does nothing, as before
    preventsDismiss = prevents
    for case let page as BakePageController in nav.viewControllers { page.syncBackAction(in: nav) }
    // The flag can come while the user already drags this page away. Then UIKit has to bring it back.
    guard prevents, let drag = nav.transitionCoordinator, drag.isInteractive,
          drag.viewController(forKey: .from) === self
    else { return }
    // `popped` is only for a page that is gone, so a cancelled drag says nothing else.
    nav.cancelInteractiveBack(of: self)
    _ = preventGesture(in: nav)
  }

  /// The bar's back button. With an action of its own UIKit shows the same button, and does not pop by itself.
  /// A page over a protected one has it too: the long-press menu of the button would pass the protected page.
  func syncBackAction(in nav: UINavigationController) {
    guard let depth = nav.viewControllers.firstIndex(of: self) else { return }
    let protects = nav.viewControllers[...depth].contains { ($0 as? BakePageController)?.preventsDismiss == true }
    guard protects != (navigationItem.backAction != nil) else { return }
    navigationItem.backAction = protects ? UIAction { [weak self] _ in self?.backPressed() } : nil
  }

  private func backPressed() {
    guard let nav = navigationController, nav.topViewController === self, !preventBack() else { return }
    _ = nav.popViewController(animated: !suppressesAnimation)
  }

  /// Tells the app about one try. False when this page may go.
  func preventBack() -> Bool {
    guard preventsDismiss else { return false }
    prevented?()
    return true
  }

  /// `preventBack` for a gesture. A zoomed page has a swipe down, a pinch and an edge swipe of its own (iOS 18), and
  /// more than one of them can ask about the same touch. The app hears of it once.
  func preventGesture(in nav: UINavigationController?) -> Bool {
    guard preventsDismiss else { return false }
    let swipe = nav?.view.gestureRecognizers?.lazy.compactMap { $0 as? BakeScreenInteractivePop }
      .first { $0.handlesPage(self) }
    if swipe?.claimTouch() != false { prevented?() }
    return true
  }
}

extension UINavigationController {
  /// UIKit's own two gestures for a swipe back.
  var backGestures: [UIGestureRecognizer] {
    var all = [interactivePopGestureRecognizer]
    if #available(iOS 26.0, *) { all.append(interactiveContentPopGestureRecognizer) }
    return all.compactMap { $0 }
  }

  /// A recognizer that is turned off gives up its touch, and UIKit takes that as a cancelled pop.
  func cancelInteractiveBack(of page: BakePageController) {
    let ours = view.gestureRecognizers?.filter { $0 is BakeScreenInteractivePop } ?? []
    // The gestures of a zoomed page are on its own view. Only the one that drags it is active.
    let zoom = page.view.gestureRecognizers?.filter { $0.state == .began || $0.state == .changed } ?? []
    for gesture in backGestures + ours + zoom where gesture.isEnabled {
      gesture.isEnabled = false
      gesture.isEnabled = true
    }
  }
}
#endif
