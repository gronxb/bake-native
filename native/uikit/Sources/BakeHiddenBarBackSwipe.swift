#if canImport(UIKit)
import UIKit

/// UIKit refuses a swipe back with a hidden bar. The visible page answers in its place until the bar returns.
@MainActor
enum BakeHiddenBarBackSwipe {
  // Both the recognizer and its delegate belong to UIKit. A second hidden page takes over the same gesture.
  private static let originals = NSMapTable<UIGestureRecognizer, AnyObject>.weakToWeakObjects()

  static func original(_ gesture: UIGestureRecognizer) -> (any UIGestureRecognizerDelegate)? {
    originals.object(forKey: gesture) as? any UIGestureRecognizerDelegate
  }

  static func sync(_ nav: UINavigationController) {
    // A page that just left its controller can still be named as the top.
    let page = nav.topViewController as? BakePageController
    let wanted = nav.isNavigationBarHidden && page?.parent === nav ? page : nil
    for gesture in nav.backGestures {
      if gesture.delegate is BakePageController {
        if let wanted {
          if gesture.delegate !== wanted { gesture.delegate = wanted }
        } else {
          gesture.delegate = original(gesture)
          originals.removeObject(forKey: gesture)
        }
      } else if let wanted, let delegate = gesture.delegate, isUIKits(delegate) {
        originals.setObject(delegate, forKey: gesture)
        gesture.delegate = wanted
      }
    }
  }

  /// A host that set a delegate answers for itself. It can use an object of a UIKit class, such as the navigation
  /// controller. UIKit's own delegate is no responder.
  private static func isUIKits(_ delegate: any UIGestureRecognizerDelegate) -> Bool {
    !(delegate is UIResponder) && Bundle(for: type(of: delegate)) == Bundle(for: UINavigationController.self)
  }
}

extension BakePageController: UIGestureRecognizerDelegate {
  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let nav = navigationController, nav.viewControllers.count > 1,
          nav.topViewController === self, !preventsDismiss else { return false }
    // While a page moves, only UIKit knows whether it can turn that around. Since iOS 26 it can, with a bar.
    if nav.transitionCoordinator != nil,
       BakeHiddenBarBackSwipe.original(gestureRecognizer)?.gestureRecognizerShouldBegin?(gestureRecognizer) != true {
      return false
    }
    // `BakeScreenInteractivePop` drives a page with an animation of its own.
    return animator == nil || !(nav.delegate is BakeNativeRootView)
  }

  // Written out, so no look-up can fail. The price: a question that a later iOS adds gets UIKit's default.
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive event: UIEvent) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldReceive: event) ?? true
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldReceive: touch) ?? true
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive press: UIPress) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldReceive: press) ?? true
  }

  func gestureRecognizer(
    _ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldRecognizeSimultaneouslyWith: other) ?? false
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldRequireFailureOf: other) ?? false
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    BakeHiddenBarBackSwipe.original(gesture)?.gestureRecognizer?(gesture, shouldBeRequiredToFailBy: other) ?? false
  }
}
#endif
