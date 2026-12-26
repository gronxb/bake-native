#if canImport(UIKit)
import UIKit

/// `preventDismiss` of a pushed page: a native back leaves the page alone and tells the app that the user tried.
/// The state machine of `@bake-native/screens` decides which pages; this file only covers each way back that UIKit has.
extension BakePageController {
  func setPreventsDismiss(_ prevents: Bool, in nav: UINavigationController) {
    guard prevents != preventsDismiss else { return }
    preventsDismiss = prevents
    syncBackButtons(in: nav)
    // The flag can come while the user already drags this page away. Then UIKit has to bring it back.
    guard prevents, let drag = nav.transitionCoordinator, drag.isInteractive,
          drag.viewController(forKey: .from) === self
    else { return }
    // `popped` is only for a page that is gone, so a cancelled drag says nothing else.
    nav.cancelInteractiveBack(of: self)
    _ = preventGesture(in: nav)
  }

  /// Every back button of [nav]. With an action of its own UIKit shows the same button, and does not pop by itself.
  /// Without protection nothing here writes to a navigation item, except to put back what it changed before.
  func syncBackButtons(in nav: UINavigationController) {
    let all = nav.viewControllers
    let pages = all.map {
      let page = $0 as? BakePageController
      return BakeStackPage(isOurs: page != nil, preventsDismiss: page?.preventsDismiss == true)
    }
    let asking = BakeBackButtonLogic.withOwnAction(pages)
    let menuless = BakeBackButtonLogic.withoutMenuAbove(pages)
    for (i, controller) in all.enumerated() {
      let item = controller.navigationItem
      menuless.contains(i) ? BakeMenulessBackItem.install(on: item) : BakeMenulessBackItem.remove(from: item)
      guard let page = controller as? BakePageController else { continue }
      page.stack = nav
      page.below = i > 0 ? all[i - 1] : nil
      guard asking.contains(i) != (item.backAction != nil) else { continue }
      item.backAction = asking.contains(i) ? UIAction { [weak page] _ in page?.backPressed() } : nil
    }
  }

  /// After this page left the stack: the page below can belong to the host app, and gets its own button back.
  func releaseBackButtons() {
    guard let stack else { return }
    if let below, !stack.viewControllers.contains(below) { BakeMenulessBackItem.remove(from: below.navigationItem) }
    syncBackButtons(in: stack)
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

/// The back button that a page gives to the page above it, without the long-press menu. `backAction` replaces only the tap,
/// and UIKit has no switch for the menu: it hands the menu to this item, and the item does not take it.
final class BakeMenulessBackItem: UIBarButtonItem {
  /// The item that was here before. Nil when there was none.
  private var original: UIBarButtonItem?

  /// The app keeps its design for as long as it runs.
  static let newDesign: Bool = {
    let info = Bundle.main.infoDictionary
    return BakeBackButtonLogic.hasNewDesign(
      system: ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
      sdk: BakeBackButtonLogic.major(info?["DTPlatformVersion"] as? String),
      compatibility: info?["UIDesignRequiresCompatibility"] as? Bool == true
    )
  }()

  override var menu: UIMenu? {
    get { nil }
    set {}
  }

  static func install(on item: UINavigationItem) {
    let original = item.backBarButtonItem
    guard !(original is BakeMenulessBackItem) else { return }
    let ours = BakeMenulessBackItem()
    ours.original = original
    if let original {
      ours.title = original.title
      ours.image = original.image
      ours.style = original.style
      ours.tintColor = original.tintColor
      ours.accessibilityLabel = original.accessibilityLabel
    } else if item.backButtonDisplayMode == .default {
      ours.title = BakeBackButtonLogic.text(ofButton: item.backButtonTitle, ofPage: item.title, newDesign: newDesign)
    }
    item.backBarButtonItem = ours
  }

  /// An item that the host app set in the meantime stays.
  static func remove(from item: UINavigationItem) {
    guard let ours = item.backBarButtonItem as? BakeMenulessBackItem else { return }
    item.backBarButtonItem = ours.original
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
