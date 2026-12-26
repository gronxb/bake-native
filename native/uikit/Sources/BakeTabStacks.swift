#if canImport(UIKit)
import UIKit

// Each visited tab owns a child navigation controller. Its container stays in the
// renderer tree so switching tabs never pops a controller or tears down a page.
@MainActor
final class BakeTabStacks {
  private struct Tab {
    let navigation: UINavigationController
    let stack: BakeScreenStack
  }

  private weak var root: BakeNativeRootView?
  private weak var owner: UIViewController?
  private let templates: [String: BakeScreenTemplate]
  private var tabs: [String: Tab] = [:]
  private var active: String?
  private var wasHidden = false
  var isMounted: Bool { !tabs.isEmpty }
  var activeStack: BakeScreenStack? { active.flatMap { tabs[$0]?.stack } }
  var activeNavigation: UINavigationController? { active.flatMap { tabs[$0]?.navigation } }

  func stack(for nav: UINavigationController) -> BakeScreenStack? {
    tabs.values.first { $0.navigation === nav }?.stack
  }

  init(root: BakeNativeRootView, owner: UIViewController, templates: [String: BakeScreenTemplate]) {
    self.root = root
    self.owner = owner
    self.templates = templates
  }

  private func syncTabBarForActiveTab() {
    guard let root else { return }
    guard let nav = activeNavigation, let top = nav.topViewController as? BakePageController else {
      root.setTabBarHostView(nil)
      return
    }
    top.syncTabBarOwnership()
  }

  func call(_ args: [Any]) -> Any? {
    guard args.count == 3, let id = args[0] as? String, let action = args[1] as? String else { return false }
    switch action {
    case "activate":
      active = id
      mount()
      syncTabBarForActiveTab()
      return tabs[id] != nil
    case "deactivate":
      if active == id { active = nil }
    case "reset":
      remove(id)
    default:
      guard let tab = tabs[id] else { return false }
      let payload = args[2] as? [String: Any] ?? [:]
      let key = payload["key"] as? String ?? ""
      if action == "preventDismiss" { return tab.stack.call(action, [key, payload["on"] as? Bool ?? false]) }
      return tab.stack.call(action, [key, payload["template"] as? String ?? "default", payload])
    }
    return nil
  }

  func detachPendingPages() {
    for tab in tabs.values { tab.stack.detachPendingPage() }
  }

  func mount() {
    guard let root, let owner, let id = active else { return }
    if tabs[id] == nil, let container = root.transitionSource(id: "bn-tab-" + id),
       let first = root.transitionSource(id: "bn-root-" + id) {
      let page = BakePageController()
      let nav = UINavigationController()
      if tabs.isEmpty {
        wasHidden = owner.navigationController?.isNavigationBarHidden ?? false
        owner.navigationController?.setNavigationBarHidden(true, animated: false)
      }
      let stack = BakeScreenStack(root: root, owner: page, templates: templates, embedded: true)
      tabs[id] = Tab(navigation: nav, stack: stack)
      owner.addChild(nav)
      first.removeFromSuperview()
      // This controller is ours, so it has a bar only while a page renders a `<Header>`.
      nav.isNavigationBarHidden = true
      page.install(first, from: root, in: nav, barWithoutHeader: BakeBarState(of: nav))
      nav.setViewControllers([page], animated: false)
      nav.view.frame = container.bounds
      nav.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      container.addSubview(nav.view)
      nav.didMove(toParent: owner)
    }
    for tab in tabs.values { tab.stack.mount() }
  }

  func removeAll() {
    for id in Array(tabs.keys) { remove(id) }
  }

  private func remove(_ id: String) {
    if active == id { active = nil }
    guard let tab = tabs.removeValue(forKey: id) else { return }
    tab.stack.detachInteractivePop()
    let nav = tab.navigation
    nav.willMove(toParent: nil)
    nav.view.removeFromSuperview()
    nav.removeFromParent()
    if tabs.isEmpty { owner?.navigationController?.setNavigationBarHidden(wasHidden, animated: false) }
    syncTabBarForActiveTab()
  }
}
#endif
