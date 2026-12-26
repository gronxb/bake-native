#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A dark page makes its own screen dark. `@media (prefers-color-scheme)` still follows what stands around the page:
/// the mode of the window, or the style the host app fixed on the controller above.
@MainActor
final class DarkPageSchemeTests: XCTestCase {
  private static let page = """
    var box = __bn.create(0);
    __bn.className(box, "box");
    __bn.insert(__bn.root(), box, null);
    __bn.commit();
    """
  private static let css = """
    .box { width: 100px; height: 40px }
    @media (prefers-color-scheme: dark) { .box { width: 200px } }
    """

  private var window: UIWindow!
  private var roots: [BakeNativeRootView] = []
  /// What the controller above the page and the window say while UIKit tells the window of a change.
  private var seen: [String] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.overrideUserInterfaceStyle = .light
    seen = []
  }

  override func tearDown() async throws {
    roots.forEach { $0.destroy() }
    roots = []
    window.isHidden = true
    window = nil
  }

  private func name(_ style: UIUserInterfaceStyle) -> String { style == .dark ? "dark" : "light" }

  private func settle(_ seconds: TimeInterval = 0.2) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  /// The width of the box says what the CSS of the page was told.
  private func told(_ root: BakeNativeRootView) -> String {
    switch root.pageContentView.subviews.first?.frame.width {
    case 200: return "dark"
    case 100: return "light"
    default: return "nothing"
    }
  }

  /// A controller whose whole screen is a page.
  private func makeScreen(_ background: String = "#000000") throws -> (UIViewController, BakeNativeRootView) {
    let controller = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    controller.view.frame = window.bounds
    controller.view.addSubview(root)
    roots.append(root)
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("bn-scheme-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    try Data(Self.page.utf8).write(to: directory.appendingPathComponent("app.js"))
    let css = "body { margin: 0; background-color: \(background) } " + Self.css
    try Data(css.utf8).write(to: directory.appendingPathComponent("app.css"))
    root.loadBundle(at: directory, initialSize: root.bounds.size, deferHermes: false)
    return (controller, root)
  }

  private func show(_ controller: UIViewController) {
    window.rootViewController = controller
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    settle(0.5)
  }

  private func assertDarkScreen(_ root: BakeNativeRootView, line: UInt = #line) {
    XCTAssertEqual(root.traitCollection.userInterfaceStyle, .dark, "SETUP: the page made its screen dark", line: line)
  }

  /// Changes the window four times and returns what the page was told after each.
  private func fourChanges(_ root: BakeNativeRootView, above: UIViewController?) -> [String] {
    if #available(iOS 17.0, *) {
      window.registerForTraitChanges([UITraitUserInterfaceStyle.self]) {
        [unowned self, weak above] (window: UIWindow, _) in
        let parent = above.map { self.name($0.traitCollection.userInterfaceStyle) } ?? "none"
        self.seen.append("above \(parent), window \(self.name(window.traitCollection.userInterfaceStyle))")
      }
    }
    return [UIUserInterfaceStyle.dark, .light, .dark, .light].map { style in
      window.overrideUserInterfaceStyle = style
      settle()
      return told(root)
    }
  }

  func testADarkPageInAStackHearsEveryChange() throws {
    let (controller, root) = try makeScreen()
    let nav = UINavigationController(rootViewController: controller)
    show(nav)
    assertDarkScreen(root)
    XCTAssertEqual(told(root), "light", "SETUP")
    let heard = fourChanges(root, above: nav)
    XCTAssertEqual(heard, ["dark", "light", "dark", "light"], "in the window's callback: \(seen)")
  }

  func testALightPageInAStackHearsEveryChange() throws {
    let (controller, root) = try makeScreen("#ffffff")
    let nav = UINavigationController(rootViewController: controller)
    show(nav)
    XCTAssertEqual(root.traitCollection.userInterfaceStyle, .light, "SETUP: a light page in a light window")
    XCTAssertEqual(fourChanges(root, above: nav), ["dark", "light", "dark", "light"], "\(seen)")
  }

  func testADarkPageWithoutAControllerAboveHearsEveryChange() throws {
    let (controller, root) = try makeScreen()
    show(controller)
    assertDarkScreen(root)
    XCTAssertEqual(fourChanges(root, above: nil), ["dark", "light", "dark", "light"], "\(seen)")
  }

  func testAStyleFixedOnTheControllerAboveWinsOverTheWindow() throws {
    for fixed in [UIUserInterfaceStyle.light, .dark] {
      window.overrideUserInterfaceStyle = .light
      let (controller, root) = try makeScreen()
      let nav = UINavigationController(rootViewController: controller)
      nav.overrideUserInterfaceStyle = fixed
      show(nav)
      assertDarkScreen(root)
      XCTAssertEqual(fourChanges(root, above: nav), Array(repeating: name(fixed), count: 4), "\(seen)")
    }
  }

  func testAStyleThatTheControllerAboveGetsLaterReachesADarkPage() throws {
    let (controller, root) = try makeScreen()
    let nav = UINavigationController(rootViewController: controller)
    show(nav)
    assertDarkScreen(root)
    for style in [UIUserInterfaceStyle.dark, .light, .dark, .unspecified] {
      nav.overrideUserInterfaceStyle = style
      settle()
      XCTAssertEqual(told(root), name(style), "the window stays light")
    }
  }

  func testADarkPageThatMovesToAnotherStackIsToldItsStyle() throws {
    let (controller, root) = try makeScreen()
    let first = UINavigationController(rootViewController: controller)
    let second = UINavigationController()
    second.overrideUserInterfaceStyle = .dark
    let tabs = UITabBarController()
    tabs.viewControllers = [first, second]
    show(tabs)
    assertDarkScreen(root)
    XCTAssertEqual(told(root), "light", "SETUP")

    first.setViewControllers([], animated: false)
    second.setViewControllers([controller], animated: false)
    tabs.selectedIndex = 1
    settle(0.5)
    XCTAssertEqual(told(root), "dark", "in the dark stack")
    second.overrideUserInterfaceStyle = .light
    settle()
    XCTAssertEqual(told(root), "light", "the new stack changes")
  }

  /// The root itself goes to the screen of another controller, in the same window and with no commit after it.
  func testADarkPageThatMovesToAnotherViewIsToldItsStyle() throws {
    let (first, root) = try makeScreen()
    let second = UIViewController()
    second.overrideUserInterfaceStyle = .dark
    let both = UIViewController()
    for child in [second, first] {
      both.addChild(child)
      child.view.frame = window.bounds
      both.view.addSubview(child.view)
      child.didMove(toParent: both)
    }
    show(both)
    assertDarkScreen(root)
    XCTAssertEqual(told(root), "light", "SETUP")

    both.view.bringSubviewToFront(second.view)
    second.view.addSubview(root)
    XCTAssertEqual(told(root), "dark", "in the dark controller, at once")
    for style in [UIUserInterfaceStyle.light, .dark, .light] {
      second.overrideUserInterfaceStyle = style
      settle()
      XCTAssertEqual(told(root), name(style), "the new controller changes")
    }
    let atEnd = root.environmentCalls
    first.overrideUserInterfaceStyle = .dark
    settle()
    XCTAssertEqual(told(root), "light", "the old controller says nothing any more")
    XCTAssertEqual(root.environmentCalls, atEnd)
  }

  /// UIKit takes the lower page out of the window. It has the right scheme at the latest when it is back.
  func testADarkPageUnderAnotherScreenHasTheNewSchemeWhenItIsBack() throws {
    let (controller, root) = try makeScreen()
    let nav = UINavigationController(rootViewController: controller)
    show(nav)
    assertDarkScreen(root)
    let changes: [(String, (UIUserInterfaceStyle) -> Void)] = [
      ("window", { self.window.overrideUserInterfaceStyle = $0 }),
      ("controller above", { nav.overrideUserInterfaceStyle = $0 }),
    ]
    for (what, change) in changes {
      for style in [UIUserInterfaceStyle.dark, .light] {
        nav.pushViewController(UIViewController(), animated: false)
        settle()
        change(style)
        settle()
        nav.popViewController(animated: false)
        settle()
        XCTAssertEqual(told(root), name(style), "\(what) changed while the page was hidden")
      }
    }
  }

  /// The window and the view above the page both tell of one change.
  func testOneChangeIsSentToThePageOnce() throws {
    let (controller, root) = try makeScreen()
    let nav = UINavigationController(rootViewController: controller)
    show(nav)
    assertDarkScreen(root)
    let atStart = root.environmentCalls
    XCTAssertEqual(fourChanges(root, above: nav), ["dark", "light", "dark", "light"], "\(seen)")
    XCTAssertEqual(root.environmentCalls - atStart, 4, "four changes")
    nav.pushViewController(UIViewController(), animated: false)
    settle()
    nav.popViewController(animated: false)
    settle()
    XCTAssertEqual(root.environmentCalls - atStart, 4, "back in the window, and nothing changed")
  }

  func testTwoDarkPagesInOneStackHearEveryChange() throws {
    let (lower, lowerRoot) = try makeScreen()
    let (upper, upperRoot) = try makeScreen()
    let nav = UINavigationController(rootViewController: lower)
    show(nav)
    nav.pushViewController(upper, animated: false)
    settle(0.5)
    assertDarkScreen(upperRoot)
    XCTAssertEqual(fourChanges(upperRoot, above: nav), ["dark", "light", "dark", "light"], "the upper page, \(seen)")
    window.overrideUserInterfaceStyle = .dark
    settle()
    nav.popViewController(animated: false)
    settle()
    XCTAssertEqual(told(lowerRoot), "dark", "the lower page, when it is back")
  }
}
#endif
