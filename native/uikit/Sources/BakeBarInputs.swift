#if canImport(UIKit)
import UIKit

/// An object by its identity, also after it is gone: UIKit may put a new one at the same address,
/// and that is another one.
struct BakeSameObject: Equatable {
  private weak var object: AnyObject?
  private let isSet: Bool

  init(_ object: AnyObject?) {
    self.object = object
    isSet = object != nil
  }

  static func == (a: Self, b: Self) -> Bool { a.isSet == b.isSet && a.object === b.object }
}

/// What the look of every bar of a root depends on, whichever page it is over.
struct BakeLookInputs: Equatable {
  /// The document's number: while it stays, so do the core's answers about its pages.
  var version: UInt64
  var hostBar: Int
  var reads: Int
  var systemIsDark: UInt8?
  var syncsHost: Bool
  var rootColor: UIColor?
}

/// What a pushed page's own bar depends on.
struct BakePageBarInputs: Equatable {
  var look: BakeLookInputs
  /// `BakeHeaderView.specNumber`. 0: the page has no header.
  var header: Int
  var navBarIsHidden: Bool?
  var barIsAtTop: Bool
}

/// What a pushed page's own `<TabBar>` depends on.
struct BakePageTabBarInputs: Equatable {
  var look: BakeLookInputs
  var bar: BakeSameObject
  var color: UIColor?
}

/// What the bars all pages share, the host's bar over the root's own page and the color around that
/// page depend on. A commit that leaves it equal changes none of them.
struct BakeBarInputs: Equatable {
  var look: BakeLookInputs
  var front: BakeSameObject
  var frontIsDark: Bool?
  var tabBar: BakeSameObject
  var tabBarColor: UIColor?
  /// The number of the root's own header while it is in the host's bar.
  var header: Int?
  /// A root moves to another controller only through a new window or superview, which starts over.
  var host: ObjectIdentifier?
  /// The host's controller leaves, or the host took its bar back.
  var isHeld = false
  /// No other screen is over the host's controller, so the root's own page is seen.
  var isOnTop = false
  var isScreen = false
  var navBarIsVisible = false
  var barIsAtTop = false
}

extension BakeNativeRootView {
  var lookInputs: BakeLookInputs {
    BakeLookInputs(
      version: doc?.pageLookVersion ?? 0, hostBar: BakeHostBar.changes, reads: hostBarReads,
      systemIsDark: lastEnvDark, syncsHost: syncsHostSystemChrome, rootColor: backgroundColor
    )
  }

  /// The host's own bar is not watched. It is read again when a page takes or gives it back, shows
  /// or hides, or the system switches.
  func readHostBarAgain() { hostBarReads &+= 1 }

  func isOnTop(_ vc: UIViewController) -> Bool {
    vc.navigationController.map { $0.topViewController === vc } ?? true
  }

  func barInputs(front: BakePageController?, host vc: UIViewController?) -> BakeBarInputs {
    var inputs = BakeBarInputs(
      look: lookInputs, front: BakeSameObject(front), frontIsDark: front?.look?.statusBarIsDark,
      tabBar: BakeSameObject(pinnedTabBar), tabBarColor: pinnedTabBar?.barColor,
      header: isHostingExternalHeader ? observedHeaderView?.specNumber ?? 0 : nil
    )
    guard let vc else { return inputs }
    inputs.host = ObjectIdentifier(vc)
    inputs.isHeld = chromeSyncSuspended || vc.isMovingFromParent || vc.isBeingDismissed
    inputs.isOnTop = isOnTop(vc)
    // The rest is about the root's own page. Under another screen it waits until that one leaves.
    guard inputs.isOnTop else { return inputs }
    inputs.isScreen = !isContainerMounted && isScreenOf(vc)
    if let nav = vc.navigationController, !nav.isNavigationBarHidden {
      inputs.navBarIsVisible = true
      inputs.barIsAtTop = BakeHostBar.reachesWindowTop(nav.navigationBar)
    }
    return inputs
  }
}
#endif
