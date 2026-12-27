#if canImport(UIKit)
import ObjectiveC
import UIKit

/// UIKit's own delegate refuses a swipe back while the navigation bar is hidden. This one takes its place while a page
/// of ours without a bar is on top, and only says whether the swipe may begin. The other questions go to UIKit's object.
@MainActor
final class BakeHiddenBarBackSwipe: NSObject, UIGestureRecognizerDelegate {
  private weak var nav: UINavigationController?
  private weak var gesture: UIGestureRecognizer?
  /// UIKit's object. It gets its place back. It can go before the gesture does, so each answer has UIKit's default.
  private weak var original: (any UIGestureRecognizerDelegate)?

  private init(_ gesture: UIGestureRecognizer, in nav: UINavigationController) {
    self.nav = nav
    self.gesture = gesture
    original = gesture.delegate
  }

  /// After each change of the top page or its bar. UIKit asks for a hidden bar in a private question, so this object
  /// cannot hand that question on: it has to be away whenever UIKit's own answer counts.
  static func sync(_ nav: UINavigationController) {
    // A page that just left its controller can still be named as the top.
    let page = nav.topViewController as? BakePageController
    let wanted = nav.isNavigationBarHidden && page?.parent != nil
    for gesture in nav.backGestures {
      if let ours = gesture.delegate as? BakeHiddenBarBackSwipe {
        if !wanted { ours.remove() }
      } else if wanted, let delegate = gesture.delegate, isUIKits(delegate) {
        BakeHiddenBarBackSwipe(gesture, in: nav).install()
      }
    }
  }

  /// A host that set a delegate answers for itself. It can use an object of a UIKit class, such as the navigation
  /// controller. UIKit's own delegate is no responder.
  private static func isUIKits(_ delegate: any UIGestureRecognizerDelegate) -> Bool {
    !(delegate is UIResponder) && Bundle(for: type(of: delegate)) == Bundle(for: UINavigationController.self)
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
    guard let nav, nav.viewControllers.count > 1,
          let page = nav.topViewController as? BakePageController, !page.preventsDismiss else { return false }
    // While a page moves, only UIKit knows whether it can turn that around. Since iOS 26 it can, with a bar.
    if nav.transitionCoordinator != nil, original?.gestureRecognizerShouldBegin?(gestureRecognizer) != true { return false }
    // `BakeScreenInteractivePop` drives a page with an animation of its own.
    return page.animator == nil || !(nav.delegate is BakeNativeRootView)
  }

  // Written out, so no look-up can fail. The price: a question that a later iOS adds gets UIKit's default.
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive event: UIEvent) -> Bool {
    original?.gestureRecognizer?(gesture, shouldReceive: event) ?? true
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    original?.gestureRecognizer?(gesture, shouldReceive: touch) ?? true
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive press: UIPress) -> Bool {
    original?.gestureRecognizer?(gesture, shouldReceive: press) ?? true
  }

  func gestureRecognizer(
    _ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    original?.gestureRecognizer?(gesture, shouldRecognizeSimultaneouslyWith: other) ?? false
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
    original?.gestureRecognizer?(gesture, shouldRequireFailureOf: other) ?? false
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    original?.gestureRecognizer?(gesture, shouldBeRequiredToFailBy: other) ?? false
  }
}
#endif
