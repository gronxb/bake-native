import BakeNativeKit
import UIKit

@main
final class DuoSwiftUIDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    UISceneConfiguration(name: "Default", sessionRole: session.role)
  }
}

@MainActor
final class DuoSwiftUIRootViewController: UIViewController {
  private let rootView = BakeNativeRootView(frame: .zero)
  private let bundleURL: URL
  private let initialSize: CGSize
  private var loaded = false

  init(bundleURL: URL, initialSize: CGSize) {
    self.bundleURL = bundleURL
    self.initialSize = initialSize
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    MainActor.assumeIsolated { rootView.destroy() }
  }

  override func loadView() {
    let container = UIView(frame: CGRect(origin: .zero, size: initialSize))
    container.backgroundColor = .black
    view = container
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    rootView.frame = view.bounds
    rootView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    rootView.scrollsPage = false
    rootView.backgroundColor = .black
    view.addSubview(rootView)

    if !loaded {
      loaded = true
      rootView.isAppRoot = true
      rootView.loadBundle(at: bundleURL, initialSize: initialSize)
    }
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    rootView.setSafeAreaInsets(view.safeAreaInsets)
  }
}

final class DuoSwiftUISceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene,
          let url = Bundle.main.url(forResource: "Bundle", withExtension: nil) else { return }
    let window = UIWindow(windowScene: scene)
    window.backgroundColor = .black
    window.overrideUserInterfaceStyle = .dark
    window.rootViewController = DuoSwiftUIRootViewController(bundleURL: url, initialSize: window.bounds.size)
    window.makeKeyAndVisible()
    self.window = window
  }
}
