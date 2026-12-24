// PROBE, not for main. A plain UIKit app with nothing of BakeNative in it: two tabs, and a page with
// `hidesBottomBarWhenPushed`. Its texts are those of the router example, so
// ../tab-after-back-probe.e2e.ts drives both with the same taps.
import UIKit

final class Page: UIViewController {
  private let texts: [String]
  private let action: (String, () -> Void)?

  init(_ title: String, texts: [String] = [], action: (String, () -> Void)? = nil) {
    self.texts = texts
    self.action = action
    super.init(nibName: nil, bundle: nil)
    self.title = title
  }

  required init?(coder: NSCoder) { fatalError("unused") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let stack = UIStackView()
    stack.axis = .vertical
    stack.spacing = 16
    if let (name, run) = action {
      stack.addArrangedSubview(UIButton(configuration: .filled(), primaryAction: UIAction(title: name) { _ in run() }))
    }
    for text in texts {
      let label = UILabel()
      label.text = text
      stack.addArrangedSubview(label)
    }
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])
  }
}

final class Tabs: UITabBarController, UITabBarControllerDelegate {
  private let places = UINavigationController()
  /// Whether the last tap on a tab came while the back transition ran.
  private let state = UILabel()

  override func viewDidLoad() {
    super.viewDidLoad()
    delegate = self
    let home = Page("Places", action: ("Go About", { [weak self] in self?.goAbout() }))
    places.viewControllers = [home]
    places.tabBarItem = UITabBarItem(title: "Places", image: UIImage(systemName: "house"), tag: 0)
    let notes = UINavigationController(rootViewController: Page("Notes", texts: ["Read note"]))
    notes.tabBarItem = UITabBarItem(title: "Notes", image: UIImage(systemName: "tray"), tag: 1)
    viewControllers = [places, notes]
    state.text = "no tab yet"
    state.frame = CGRect(x: 20, y: 160, width: 300, height: 24)
    view.addSubview(state)
  }

  private func goAbout() {
    let about = Page("About", action: ("Back to places", { [weak self] in
      _ = self?.places.popViewController(animated: true)
    }))
    about.hidesBottomBarWhenPushed = true
    places.pushViewController(about, animated: true)
  }

  func tabBarController(_ controller: UITabBarController, shouldSelect next: UIViewController) -> Bool {
    state.text = places.transitionCoordinator == nil ? "tab taken at rest" : "tab taken during back"
    return true
  }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    window = UIWindow(windowScene: scene)
    window?.rootViewController = Tabs()
    window?.makeKeyAndVisible()
  }
}

@main
final class App: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = Scene.self
    return configuration
  }
}
