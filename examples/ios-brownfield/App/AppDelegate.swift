import BakeNativeKit
import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    if E2E.open == nil {
      AppFont.install()
    }
    UNUserNotificationCenter.current().delegate = self
    BakeNativeCustomViewRegistry.shared.register(name: "EnrichedMarkdown") { EnrichedMarkdownView() }
    BakeNativeCustomViewRegistry.shared.register(name: "ArrangementView") { ArrangementView() }
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    UISceneConfiguration(name: "Default", sessionRole: session.role)
  }

  func application(
    _ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?
  ) -> UIInterfaceOrientationMask {
    E2E.rotates || E2E.open.flatMap(CatalogModel.find)?.edgeToEdge == true
      ? .allButUpsideDown
      : .portrait
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  #if DEBUG
  func sceneDidBecomeActive(_ scene: UIScene) {
    (window as? BakePerfWindow)?.syncMonitor()
  }

  func sceneWillResignActive(_ scene: UIScene) {
    (window as? BakePerfWindow)?.stopMonitor()
  }
  #endif

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene else { return }
    BakeNativeLinking.handleLaunch(options: options)

    if E2E.noTransitions || (E2E.open != nil && !E2E.animations) {
      UIView.setAnimationsEnabled(false)
    }

    #if DEBUG
    let window = BakePerfWindow(windowScene: scene)
    window.monitorEnabled = !DevSettings.ignored && DevSettings.perfMonitor
    #else
    let window = UIWindow(windowScene: scene)
    #endif
    let catalog = CatalogViewController()
    let nav = AppNavigationController(rootViewController: catalog)
    nav.navigationBar.prefersLargeTitles = true
    var plain: UIViewController?
    if let open = E2E.open, let target = CatalogViewController.screen(for: open) {
      if E2E.plainHost { plain = target } else { nav.pushViewController(target, animated: false) }
    } else if let url = options.urlContexts.first?.url,
              let target = CatalogViewController.deepLinkScreen(for: url) {
      nav.pushViewController(target, animated: false)
    }
    window.rootViewController = plain ?? nav
    DevSettings.apply(to: window)
    DevSettings.applyBackSwipe(to: window)
    window.makeKeyAndVisible()
    self.window = window
    RelayPush.navigation = nav
    if let response = options.notificationResponse { RelayPush.open(response) }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    BakeNativeLinking.handleOpen(contexts: URLContexts)
    if let url = URLContexts.first?.url,
       let target = CatalogViewController.deepLinkScreen(for: url),
       let nav = window?.rootViewController as? UINavigationController {
      nav.pushViewController(target, animated: !E2E.noTransitions)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    BakeNativeLinking.handleOpen(activity: userActivity)
  }
}

/// Keeps status bar style synced to the top view controller.
final class AppNavigationController: UINavigationController {
  override var childForStatusBarStyle: UIViewController? { topViewController }
}
