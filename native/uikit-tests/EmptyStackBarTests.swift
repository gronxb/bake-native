#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A page has a navigation bar only when it renders a `<Header>`.
final class EmptyStackBarTests: XCTestCase {
  /// `open <page> [header|red]` pushes a page, `replace` puts it in the place of the top one, `reset` leaves all pages, `header <page> [red]` gives a page a `<Header>`; `red` has a tint and
  /// a large title.
  private static let script = """
    const pages = {};
    const page = (key, width, height) => {
      const view = __bn.create(0);
      __bn.attr(view, "id", key);
      __bn.style(view, 3, width, 0);
      __bn.style(view, 4, height, 0);
      return (pages[key] = view);
    };
    const header = (key, look) => {
      const view = __bn.createCustom(8);
      __bn.customPayload(view, JSON.stringify({ title: key, ...(look === "red" ? { tintColor: "#ff0000", largeTitle: true } : {}) }));
      __bn.insert(pages[key], view, null);
    };
    globalThis.__bakeHostEvent = (name, payload) => {
      const [key, look] = String(payload).split(" ");
      if (name === "header") header(key, look);
      if (name === "reset") __bn.invokeModule("BakeNativeScreen", "reset", []);
      if (name === "open" || name === "replace") {
        if (STACK) __bn.invokeModule("BakeNativeScreen", "stack", [STACK, "push", { key, template: "default" }]);
        else __bn.invokeModule("BakeNativeScreen", name === "open" ? "push" : name, [key, "default", {}]);
        const holder = __bn.create(0);
        __bn.insert(holder, page(key, WIDTH, HEIGHT), null);
        if (look) header(key, look);
        __bn.insert(__bn.root(), holder, null);
      }
      __bn.commit();
    };
  """
  private static let stack = """
    const container = __bn.create(0);
    __bn.attr(container, "id", "bn-tab-home");
    __bn.style(container, 3, WIDTH, 0);
    __bn.style(container, 4, HEIGHT, 0);
    const first = page("bn-root-home", WIDTH, HEIGHT);
    __bn.insert(container, first, null);
    __bn.insert(__bn.root(), container, null);
    __bn.commit();
    __bn.invokeModule("BakeNativeScreen", "stack", ["home", "activate", {}]);
    __bn.commit();
  """

  @MainActor
  private final class Screen {
    let window: UIWindow
    let root: BakeNativeRootView
    let owner = UIViewController()

    /// `frame` nil: the root is the first page of the host's own navigation controller, whose bar is `hostBarHidden`.
    init(stack: Bool, frame: CGRect?, hostBarHidden: Bool = true) {
      window = UIWindow(frame: UIScreen.main.bounds)
      let size = frame?.size ?? window.bounds.size
      root = BakeNativeRootView(frame: CGRect(origin: .zero, size: size))
      owner.view = root
      if let frame {
        let host = UIViewController()
        window.rootViewController = host
        host.addChild(owner)
        host.view.addSubview(root)
        root.frame = frame
        owner.didMove(toParent: host)
      } else {
        let nav = UINavigationController(rootViewController: owner)
        nav.isNavigationBarHidden = hostBarHidden
        window.rootViewController = nav
      }
      window.makeKeyAndVisible()
      window.layoutIfNeeded()
      root.installScreenStack(in: owner)
      let js = "const STACK = \(stack ? "\"home\"" : "null"), WIDTH = \(size.width), HEIGHT = \(size.height);"
        + EmptyStackBarTests.script + (stack ? EmptyStackBarTests.stack : "")
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: size, deferHermes: false)
      settle()
    }

    func end() {
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }

    var nav: UINavigationController? {
      owner.children.lazy.compactMap { $0 as? UINavigationController }.first ?? owner.navigationController
    }

    func settle(pages: Int = 1, until done: () -> Bool = { true }) {
      let end = Date().addingTimeInterval(5)
      repeat { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
      while Date() < end && (nav?.viewControllers.count != pages || nav?.transitionCoordinator != nil || !done())
      window.layoutIfNeeded()
    }

    func send(_ name: String, _ payload: String, pages: Int) {
      root.sendEvent(name, payload: payload)
      settle(pages: pages)
      XCTAssertEqual(nav?.viewControllers.count, pages, "SETUP: \(name) \(payload)")
    }

    func back(to pages: Int) {
      _ = nav?.popViewController(animated: true)
      settle(pages: pages)
      XCTAssertEqual(nav?.viewControllers.count, pages, "SETUP: back")
    }

    /// The bar can still change after the transition. Waits until the bar and the safe area of the page have kept their
    /// places for half a second, and says where they were before and are now.
    func rest() -> String {
      var place: String {
        guard let bar = nav?.navigationBar, let page = nav?.topViewController?.view else { return "no bar" }
        return "bar \(bar.convert(bar.bounds, to: nil)), safe area \(page.safeAreaInsets.top)"
      }
      let first = place
      var last = first, since = Date()
      let end = Date().addingTimeInterval(5)
      while Date() < end && Date().timeIntervalSince(since) < 0.5 {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        window.layoutIfNeeded()
        if place != last { (last, since) = (place, Date()) }
      }
      return "after the push: \(first); at rest: \(last)"
    }

    /// The top edge of a page in the window.
    func top(_ id: String) throws -> CGFloat {
      let view = try XCTUnwrap(root.transitionSource(id: id), "SETUP: \(id)")
      return view.convert(view.bounds, to: nil).minY
    }
  }

  @MainActor
  func testStackPageWithoutHeaderHasNoBarAndStartsAtTheTop() throws {
    let screen = Screen(stack: true, frame: nil)
    defer { screen.end() }
    let nav = try XCTUnwrap(screen.nav)
    XCTAssertFalse(nav === screen.owner.navigationController, "SETUP: the stack has its own controller")
    XCTAssertTrue(nav.isNavigationBarHidden, "a page without a Header has a bar")
    XCTAssertEqual(try screen.top("bn-root-home"), screen.window.safeAreaInsets.top, accuracy: 0.5)
  }

  @MainActor
  func testBarComesWithTheHeaderOfThePushedPageAndGoesWithIt() throws {
    let screen = Screen(stack: true, frame: nil)
    defer { screen.end() }
    let nav = try XCTUnwrap(screen.nav)
    let before = try screen.top("bn-root-home")
    screen.send("open", "detail header", pages: 2)
    XCTAssertFalse(nav.isNavigationBarHidden, "a page with a Header has no bar")
    XCTAssertEqual(nav.topViewController?.navigationItem.title, "detail")
    let places = screen.rest()
    let bar = nav.navigationBar.convert(nav.navigationBar.bounds, to: nil)
    XCTAssertEqual(try screen.top("detail"), bar.maxY, accuracy: 0.5, places)
    screen.back(to: 1)
    XCTAssertTrue(nav.isNavigationBarHidden, "the bar stays after the page with the Header is gone")
    XCTAssertEqual(try screen.top("bn-root-home"), before, accuracy: 0.5, "the content jumped")
  }

  @MainActor
  func testPageWithoutHeaderOverOneWithHeaderHasNoBar() throws {
    let screen = Screen(stack: true, frame: nil)
    defer { screen.end() }
    let nav = try XCTUnwrap(screen.nav)
    screen.send("header", "bn-root-home", pages: 1)
    XCTAssertFalse(nav.isNavigationBarHidden, "a Header that is added later shows no bar")
    screen.send("open", "plain", pages: 2)
    XCTAssertTrue(nav.isNavigationBarHidden, "a page without a Header took the bar of the page below")
    XCTAssertEqual(try screen.top("plain"), screen.window.safeAreaInsets.top, accuracy: 0.5)
    screen.back(to: 1)
    XCTAssertFalse(nav.isNavigationBarHidden, "the page with the Header lost its bar")
  }

  @MainActor
  func testStackInAnOffsetSmallerRootHasNoEmptyBar() throws {
    let card = CGRect(x: 16, y: 180, width: 280, height: 360)
    let screen = Screen(stack: true, frame: card)
    defer { screen.end() }
    let nav = try XCTUnwrap(screen.nav)
    XCTAssertTrue(nav.isNavigationBarHidden, "a page without a Header has a bar")
    XCTAssertEqual(try screen.top("bn-root-home"), card.minY, accuracy: 0.5)
    screen.send("open", "detail header", pages: 2)
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertGreaterThan(try screen.top("detail"), card.minY)
    screen.back(to: 1)
    XCTAssertTrue(nav.isNavigationBarHidden)
    XCTAssertEqual(try screen.top("bn-root-home"), card.minY, accuracy: 0.5)
  }

  /// The ways to the host's page that pass by a page of ours, from two pages of ours. That page then hears nothing.
  @MainActor
  private var jumps: [(String, (Screen) -> Void)] {
    [
      ("popToViewController", { screen in
        _ = screen.nav?.popToViewController(screen.owner, animated: true)
        screen.settle(pages: 1)
      }),
      ("popToRootViewController", { screen in
        _ = screen.nav?.popToRootViewController(animated: false)
        screen.settle(pages: 1)
      }),
      ("reset", { $0.send("reset", "", pages: 1) }),
      ("the lower page alone, replaced by a plain one", { screen in
        screen.back(to: 2)
        let page = screen.nav?.topViewController
        screen.root.sendEvent("replace", payload: "other")
        screen.settle(pages: 2, until: { screen.nav?.topViewController !== page })
        XCTAssertFalse(screen.nav?.topViewController === page, "SETUP: the page is not replaced")
        screen.back(to: 1)
      }),
    ]
  }

  @MainActor
  func testHostControllerKeepsTheBarStateTheHostGaveIt() throws {
    for hidden in [true, false] {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: hidden)
      defer { screen.end() }
      let nav = try XCTUnwrap(screen.nav)
      XCTAssertEqual(nav.isNavigationBarHidden, hidden)
      screen.send("open", "detail header", pages: 2)
      XCTAssertFalse(nav.isNavigationBarHidden)
      screen.send("open", "plain", pages: 3)
      XCTAssertEqual(nav.isNavigationBarHidden, hidden, "a page without a Header changed the bar of the host")
      screen.back(to: 2)
      XCTAssertFalse(nav.isNavigationBarHidden, "the page with the Header lost its bar")
      screen.back(to: 1)
      XCTAssertEqual(nav.isNavigationBarHidden, hidden, "the host did not get its bar back")
    }
  }

  @MainActor
  func testTheHostGetsItsBarBackWhenSeveralPagesLeave() throws {
    for hidden in [true, false] {
      for (name, jump) in jumps {
        let screen = Screen(stack: false, frame: nil, hostBarHidden: hidden)
        defer { screen.end() }
        let nav = try XCTUnwrap(screen.nav)
        screen.send("open", "detail header", pages: 2)
        screen.send("open", "plain", pages: 3)
        jump(screen)
        XCTAssertEqual(nav.viewControllers.count, 1, "SETUP: \(name)")
        XCTAssertEqual(nav.isNavigationBarHidden, hidden, "\(name), hidden \(hidden): the host did not get its bar back")
      }
    }
  }

  @MainActor
  func testPageTakesTintAndLargeTitlesFromTheHostAndNotFromThePageBelow() throws {
    let red = UIColor(red: 1, green: 0, blue: 0, alpha: 1)
    for stack in [true, false] {
      let screen = Screen(stack: stack, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      let nav = try XCTUnwrap(screen.nav)
      let tint = try rgba(nav.navigationBar.tintColor)
      XCTAssertNotEqual(tint, try rgba(red), "SETUP: the host has another tint")
      XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "SETUP: the host has no large titles")
      screen.send("open", "large red", pages: 2)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(red))
      XCTAssertTrue(nav.navigationBar.prefersLargeTitles)
      for look in ["plain", "small header"] {
        screen.send("open", look, pages: 3)
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), tint, "\(look): the tint is the one of the page below")
        XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "\(look): the large titles are the ones of the page below")
        screen.back(to: 2)
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(red), "\(look): the page below lost its tint")
        XCTAssertTrue(nav.navigationBar.prefersLargeTitles, "\(look): the page below lost its large title")
      }
      screen.back(to: 1)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), tint, "the host did not get its tint back")
      XCTAssertFalse(nav.navigationBar.prefersLargeTitles)
    }
  }

  @MainActor
  func testTheHostGetsItsTintAndTitlesBackWhenSeveralPagesLeave() throws {
    for (name, jump) in jumps {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      let nav = try XCTUnwrap(screen.nav)
      let tint = try rgba(nav.navigationBar.tintColor)
      screen.send("open", "large red", pages: 2)
      screen.send("open", "plain", pages: 3)
      jump(screen)
      XCTAssertEqual(nav.viewControllers.count, 1, "SETUP: \(name)")
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), tint, "\(name): the host did not get its tint back")
      XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "\(name): the host has large titles")
    }
  }

  @MainActor
  private func rgba(_ color: UIColor?) throws -> [Int] {
    var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
    let light = try XCTUnwrap(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
    XCTAssertTrue(light.getRed(&r, green: &g, blue: &b, alpha: &a))
    return [r, g, b, a].map { Int(($0 * 255).rounded()) }
  }

  /// Shows its bar in `viewWillAppear`, as a page with a `<Header>` does.
  private final class ShowsBar: UIViewController {
    var atOnce = false
    override func viewWillAppear(_ animated: Bool) {
      super.viewWillAppear(animated)
      navigationController?.setNavigationBarHidden(false, animated: animated && !atOnce)
    }
  }

  @MainActor
  private func place(_ nav: UINavigationController) -> String {
    func box(_ view: UIView) -> String {
      let r = view.convert(view.bounds, to: nil)
      return "\(r.minY)..\(r.maxY)"
    }
    func inside(_ view: UIView, _ depth: Int) -> [String] {
      depth == 0 ? [] : view.subviews.filter { !$0.isHidden }.flatMap { ["\(type(of: $0)) \(box($0))"] + inside($0, depth - 1) }
    }
    let bar = nav.navigationBar
    let page = nav.topViewController?.view
    return "nav \(box(nav.view)) safe \(nav.view.safeAreaInsets.top) | bar \(box(bar)) hidden \(nav.isNavigationBarHidden)"
      + " | page \(page.map(box) ?? "-") safe \(page?.safeAreaInsets.top ?? -1) | \(inside(bar, 3).joined(separator: ", "))"
  }

  @MainActor
  private func turn(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  /// Prints the place after the change, after a second, and after a forced layout.
  @MainActor
  private func report(_ name: String, _ nav: UINavigationController) {
    nav.view.window?.layoutIfNeeded()
    print("BAR-PLACE \(name) | now | \(place(nav))")
    turn(0.5)
    nav.view.window?.layoutIfNeeded()
    print("BAR-PLACE \(name) | rest | \(place(nav))")
    nav.navigationBar.setNeedsLayout()
    nav.view.setNeedsLayout()
    nav.topViewController?.view.setNeedsLayout()
    nav.view.window?.layoutIfNeeded()
    print("BAR-PLACE \(name) | forced | \(place(nav))")
    nav.setNavigationBarHidden(true, animated: false)
    nav.setNavigationBarHidden(false, animated: false)
    nav.view.window?.layoutIfNeeded()
    turn(0.1)
    print("BAR-PLACE \(name) | again | \(place(nav))")
  }

  @MainActor
  private func printOurs() throws {
    for ours in [true, false] {
      let screen = Screen(stack: ours, frame: nil)
      defer { screen.end() }
      screen.send("open", "detail header", pages: 2)
      let nav = try XCTUnwrap(screen.nav)
      report("ours, stack \(ours), push", nav)
      print("BAR-PLACE ours, stack \(ours), content top \(try screen.top("detail"))")
    }
    let screen = Screen(stack: true, frame: nil)
    defer { screen.end() }
    screen.send("header", "bn-root-home", pages: 1)
    report("ours, first page gets a Header", try XCTUnwrap(screen.nav))
    print("BAR-PLACE ours, first page, content top \(try screen.top("bn-root-home"))")
  }

  /// Only prints. The bar of a plain UIKit controller at three places, then ours.
  @MainActor
  func testPrintsWhereTheBarIs() throws {
    print("BAR-PLACE \(ProcessInfo.processInfo.operatingSystemVersionString)")
    try printOurs()
    for y in [0, 62, 180] as [CGFloat] {
      for way in ["from the start", "shown later", "shown later, animated", "push shows it", "push shows it, animated",
        "push shows it at once, animated", "laid out first, push shows it, animated"] {
        let window = UIWindow(frame: UIScreen.main.bounds)
        let host = UIViewController(), nav = UINavigationController(rootViewController: UIViewController())
        window.rootViewController = host
        nav.isNavigationBarHidden = way != "from the start" && !way.hasPrefix("laid")
        host.addChild(nav)
        nav.view.frame = CGRect(x: 0, y: y, width: window.bounds.width, height: window.bounds.height - y)
        host.view.addSubview(nav.view)
        nav.didMove(toParent: host)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        turn(0.1)
        if way.hasPrefix("laid") {
          nav.setNavigationBarHidden(true, animated: false)
          window.layoutIfNeeded()
          turn(0.1)
        }
        if way.hasPrefix("shown") { nav.setNavigationBarHidden(false, animated: way.hasSuffix("animated")) }
        if way.contains("push") {
          let page = ShowsBar()
          page.atOnce = way.contains("at once")
          nav.pushViewController(page, animated: way.hasSuffix("animated"))
        }
        let end = Date().addingTimeInterval(3)
        repeat { turn(0.05) } while nav.transitionCoordinator != nil && Date() < end
        report("UIKit y \(y) \(way)", nav)
        window.isHidden = true
        window.rootViewController = nil
      }
    }
  }
}
#endif
