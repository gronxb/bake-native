#if canImport(UIKit)
import ObjectiveC
import UIKit

/// MEASURING ONLY, never merge. Lines of `<ms since 1970> <text>` in the app's documents.
@MainActor
enum BakeSwipeLog {
  static func line(_ text: String) {
    guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
    let file = folder.appendingPathComponent("swipe-log.txt")
    let data = Data("\(Int(Date().timeIntervalSince1970 * 1000)) \(text)\n".utf8)
    guard let handle = try? FileHandle(forWritingTo: file) else { return (try? data.write(to: file)) ?? () }
    defer { try? handle.close() }
    _ = try? handle.seekToEnd()
    try? handle.write(contentsOf: data)
  }
}

/// MEASURING ONLY, never merge. Says when a finger comes down, and takes no part: a recognizer whose delegate refuses
/// each touch never gets one.
@MainActor
final class BakeFingerLog: NSObject, UIGestureRecognizerDelegate {
  private static let shared = BakeFingerLog()
  private static weak var gesture: UIGestureRecognizer?
  private weak var nav: UINavigationController?

  static func watch(_ nav: UINavigationController?) {
    guard let nav, let window = nav.view.window else { return }
    shared.nav = nav
    guard gesture?.view !== window else { return }
    let next = UITapGestureRecognizer()
    next.cancelsTouchesInView = false
    next.delegate = shared
    window.addGestureRecognizer(next)
    gesture = next
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    let x = Int(touch.location(in: nil).x)
    BakeSwipeLog.line("finger down x \(x) coordinator \(nav?.transitionCoordinator == nil ? "nil" : "running")")
    return false
  }
}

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
    BakeSwipeLog.line("ours in")
  }

  private func remove() {
    guard let gesture else { return }
    gesture.delegate = original
    BakeSwipeLog.line("ours out")
    objc_setAssociatedObject(gesture, &Self.key, nil, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    let answer = mayBegin()
    log("begin", gestureRecognizer, answer)
    return answer
  }

  private func log(_ question: String, _ asked: UIGestureRecognizer, _ answer: Bool) {
    let name = asked === nav?.interactivePopGestureRecognizer ? "edge" : "content"
    BakeSwipeLog.line("asked \(question) \(name) coordinator \(nav?.transitionCoordinator == nil ? "nil" : "running") answer \(answer ? "yes" : "no")")
  }

  private func mayBegin() -> Bool {
    guard let nav, nav.viewControllers.count > 1, nav.transitionCoordinator == nil,
          let page = nav.topViewController as? BakePageController, !page.preventsDismiss else { return false }
    // `BakeScreenInteractivePop` drives a page with an animation of its own.
    return page.animator == nil || !(nav.delegate is BakeNativeRootView)
  }

  // Written out, so no look-up can fail. The price: a question that a later iOS adds gets UIKit's default.
  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive event: UIEvent) -> Bool {
    let answer = original?.gestureRecognizer?(gesture, shouldReceive: event) ?? true
    log("event", gesture, answer)
    return answer
  }

  func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    let answer = original?.gestureRecognizer?(gesture, shouldReceive: touch) ?? true
    log("touch", gesture, answer)
    return answer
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
