#if canImport(UIKit)
import UIKit

/// What a page's `Header` replaces on a screen of the host app besides the bar's look
/// (`BakeHostBar`). There is one per screen and not one per page: of two pages on a screen the second
/// would take the first one's title for the host's.
@MainActor
final class BakeHostScreen {
  /// Weak: a page that has left the screen can no longer find it.
  private(set) weak var controller: UIViewController?
  private let pages = NSHashTable<BakeNativeRootView>.weakObjects()

  private let title: String?
  private let titleView: UIView?
  private let subtitle: String?
  private let largeTitleDisplayMode: UINavigationItem.LargeTitleDisplayMode
  private let backButtonTitle: String?
  private let leftItemsSupplementBackButton: Bool
  private let leftItems: [UIBarButtonItem]?
  private let rightItems: [UIBarButtonItem]?
  private let prefersLargeTitles: Bool
  private let isBarHidden: Bool

  private static let screens = NSMapTable<UIViewController, BakeHostScreen>.weakToStrongObjects()

  /// Call it before `page` changes the screen.
  static func take(_ controller: UIViewController, in nav: UINavigationController, for page: BakeNativeRootView) -> BakeHostScreen {
    let screen = screens.object(forKey: controller) ?? BakeHostScreen(controller, in: nav)
    screens.setObject(screen, forKey: controller)
    screen.pages.add(page)
    return screen
  }

  private init(_ controller: UIViewController, in nav: UINavigationController) {
    let item = controller.navigationItem
    self.controller = controller
    title = item.title
    titleView = item.titleView
    if #available(iOS 26.0, *) { subtitle = item.subtitle } else { subtitle = nil }
    largeTitleDisplayMode = item.largeTitleDisplayMode
    backButtonTitle = item.backButtonTitle
    leftItemsSupplementBackButton = item.leftItemsSupplementBackButton
    leftItems = item.leftBarButtonItems
    rightItems = item.rightBarButtonItems
    prefersLargeTitles = nav.navigationBar.prefersLargeTitles
    isBarHidden = nav.isNavigationBarHidden
  }

  /// The parts of the bar that other screens share.
  func giveBackBar(animated: Bool) {
    guard let nav = controller?.navigationController else { return }
    nav.navigationBar.prefersLargeTitles = prefersLargeTitles
    if nav.isNavigationBarHidden != isBarHidden { nav.setNavigationBarHidden(isBarHidden, animated: animated) }
  }

  /// `page` shows no `Header` here any more. With the last one the host's values come back.
  func leave(_ page: BakeNativeRootView, animated: Bool) {
    pages.remove(page)
    guard let controller, pages.allObjects.isEmpty else { return }
    Self.screens.removeObject(forKey: controller)
    let item = controller.navigationItem
    item.title = title
    item.titleView = titleView
    if #available(iOS 26.0, *) { item.subtitle = subtitle }
    item.largeTitleDisplayMode = largeTitleDisplayMode
    item.backButtonTitle = backButtonTitle
    item.leftItemsSupplementBackButton = leftItemsSupplementBackButton
    item.leftBarButtonItems = leftItems
    item.rightBarButtonItems = rightItems
    giveBackBar(animated: animated)
  }
}

extension BakeNativeRootView {
  /// Whether the host took this view off the screen whose bar has our `Header`. A screen that is
  /// only covered or popped still contains the view, and would show the page again.
  private var hasLeftHeaderScreen: Bool {
    guard let screen = headerScreen else { return false }
    guard let view = screen.controller?.viewIfLoaded else { return true }
    return !isDescendant(of: view)
  }

  /// For a view that is in no window: what is not the page's any more goes back to the host.
  func giveBackHostScreen() {
    if hasLeftHeaderScreen { restoreHeaderChrome(animated: false) }
    // Another screen shows the shared bar now. A page we pushed ourselves has set its own tint.
    if screenStack?.frontPage == nil { BakeHostBar.giveBackTint(of: self) }
    restoreSavedSystemChrome()
  }

  /// Our other pages on `controller` have to style its bar again after this one gave it back.
  func restyleOtherPages(on controller: UIViewController) {
    func visit(_ view: UIView) {
      for child in view.subviews {
        guard let page = child as? BakeNativeRootView else {
          visit(child)
          continue
        }
        guard page !== self else { continue }
        page.lastAppliedHeaderSpec = nil
        page.invalidateSystemBarCache()
        page.schedulePostCommitChromeSync()
      }
    }
    if let view = controller.viewIfLoaded { visit(view) }
  }
}
#endif
