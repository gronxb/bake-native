#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A page has a navigation bar only when it renders a `<Header>`.
final class EmptyStackBarTests: XCTestCase {
  /// `open <page> [header|red|dark|light|hidden] [template]` pushes a page, `replace` puts it in the place of the top one, `reset` leaves all pages, `header <page> [red]` gives a page (`root`: the root's own) a `<Header>`; `red` has a tint and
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
      __bn.customPayload(view, JSON.stringify({ title: key, ...(look === "red" ? { tintColor: "#ff0000", largeTitle: true } : look === "dark" ? { backgroundColor: "#112233" } : look === "light" ? { backgroundColor: "#ffffff" } : look === "hidden" ? { hidden: true } : {}) }));
      __bn.insert(pages[key] ?? __bn.root(), view, null);
    };
    globalThis.__bakeHostEvent = (name, payload) => {
      const [key, look, template = "default"] = String(payload).split(" ");
      if (name === "header") header(key, look);
      if (name === "reset") __bn.invokeModule("BakeNativeScreen", "reset", []);
      if (name === "open" || name === "replace") {
        if (STACK) __bn.invokeModule("BakeNativeScreen", "stack", [STACK, "push", { key, template }]);
        else __bn.invokeModule("BakeNativeScreen", name === "open" ? "push" : name, [key, template, {}]);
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

    /// The page on top starts where the bar ends, once both rest.
    func assertPageStartsAtTheBar(_ id: String, _ what: String, line: UInt = #line) throws {
      let nav = try XCTUnwrap(nav, line: line)
      XCTAssertFalse(nav.isNavigationBarHidden, "SETUP: \(what)", line: line)
      let places = rest()
      let bar = nav.navigationBar.convert(nav.navigationBar.bounds, to: nil)
      XCTAssertEqual(try top(id), bar.maxY, accuracy: 0.5, "\(what): \(places)", line: line)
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
    try screen.assertPageStartsAtTheBar("detail", "in a card")
    screen.back(to: 1)
    XCTAssertTrue(nav.isNavigationBarHidden)
    XCTAssertEqual(try screen.top("bn-root-home"), card.minY, accuracy: 0.5)
  }

  /// A page that rises has a transition of ours and not the one of UIKit.
  @MainActor
  func testPageThatRisesStartsWhereItsBarEnds() throws {
    for frame in [nil, CGRect(x: 16, y: 180, width: 280, height: 360)] {
      let screen = Screen(stack: true, frame: frame)
      defer { screen.end() }
      let what = frame == nil ? "whole screen" : "card"
      let before = try screen.top("bn-root-home")
      screen.send("open", "detail header slideFromBottom", pages: 2)
      XCTAssertNotNil((screen.nav?.topViewController as? BakePageController)?.animator, "SETUP: \(what)")
      try screen.assertPageStartsAtTheBar("detail", "\(what), slideFromBottom")
      screen.back(to: 1)
      XCTAssertEqual(try screen.top("bn-root-home"), before, accuracy: 0.5, "\(what), after the way back")
    }
  }

  /// The bar slides in with the page that comes back, as it does with a pushed one.
  @MainActor
  func testPageThatComesBackWithItsBarStartsWhereTheBarEnds() throws {
    for frame in [nil, CGRect(x: 16, y: 180, width: 280, height: 360)] {
      let screen = Screen(stack: true, frame: frame)
      defer { screen.end() }
      let what = frame == nil ? "whole screen" : "card"
      screen.send("header", "bn-root-home", pages: 1)
      try screen.assertPageStartsAtTheBar("bn-root-home", "\(what), before")
      screen.send("open", "plain", pages: 2)
      screen.back(to: 1)
      try screen.assertPageStartsAtTheBar("bn-root-home", "\(what), after the way back")
    }
  }

  /// UIKit works out the page's safe area while the bar slides in, and moves the bar after that when the stack starts
  /// below the window's top. Only then the page is laid out once more.
  @MainActor
  func testOnlyAPageUnderTheBarIsLaidOutOnceMore() throws {
    var barMovesLater = false
    if #available(iOS 26.0, *) { barMovesLater = true }
    for stack in [true, false] {
      let screen = Screen(stack: stack, frame: nil)
      defer { screen.end() }
      func count() -> Int { (screen.nav?.topViewController as? BakePageController)?.barLayouts ?? -1 }
      screen.send("open", "detail header", pages: 2)
      _ = screen.rest()
      XCTAssertEqual(count(), stack && barMovesLater ? 1 : 0, "the bar slides in, own stack: \(stack)")
      // The page is covered and seen again, as under a modal of the host. The bar stays.
      let page = try XCTUnwrap(screen.nav?.topViewController)
      let before = count()
      for appears in [false, true] {
        page.beginAppearanceTransition(appears, animated: true)
        page.endAppearanceTransition()
      }
      _ = screen.rest()
      XCTAssertEqual(count(), before, "covered and seen again, own stack: \(stack)")
      screen.send("open", "next header", pages: 3)
      _ = screen.rest()
      XCTAssertEqual(count(), 0, "the bar was there, own stack: \(stack)")
      screen.send("open", "plain", pages: 4)
      _ = screen.rest()
      XCTAssertEqual(count(), 0, "no bar, own stack: \(stack)")
    }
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
  func testAPageWithoutAHeaderHasTheHostsTintAgainOnlyWhenARedPageOverItLeaves() throws {
    for stack in [true, false] {
      let screen = Screen(stack: stack, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      let nav = try XCTUnwrap(screen.nav)
      let tint = try rgba(nav.navigationBar.tintColor)
      screen.send("open", "plain", pages: 2)
      screen.send("open", "large red", pages: 3)
      let red = try rgba(nav.navigationBar.tintColor)
      XCTAssertNotEqual(red, tint, "SETUP: the page over it has a tint")
      // A swipe back that the finger gives up.
      let swipe = SwipeBackDriver()
      let delegate = nav.delegate
      nav.delegate = swipe
      XCTAssertNotNil(nav.popViewController(animated: true))
      swipe.update(0.4)
      RunLoop.main.run(until: Date().addingTimeInterval(0.2))
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), tint, "SETUP: the page below sets the bar while the finger moves")
      swipe.cancel()
      screen.settle(pages: 3)
      nav.delegate = delegate
      XCTAssertEqual(nav.viewControllers.count, 3, "SETUP: the swipe was given up")
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), red, "stack \(stack): the page that stayed lost its tint")
      screen.back(to: 2)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), tint, "stack \(stack): the red tint stayed")
    }
  }

  /// The host has its bar back while the finger moves. A page that stays takes its own again, also for a later `<Header>`.
  @MainActor
  func testAPageHasItsBarAgainWhenASwipeBackToTheHostIsGivenUp() throws {
    for hidden in [true, false] {
      for page in ["day red", "plain"] {
        let what = "\(page), host's bar hidden \(hidden)"
        let screen = Screen(stack: false, frame: nil, hostBarHidden: hidden)
        defer { screen.end() }
        let nav = try XCTUnwrap(screen.nav)
        nav.navigationBar.tintColor = .green
        screen.send("open", page, pages: 2)
        let swipe = SwipeBackDriver()
        let delegate = nav.delegate
        nav.delegate = swipe
        XCTAssertNotNil(nav.popViewController(animated: true))
        swipe.update(0.4)
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "SETUP: the host has its tint while the finger moves, \(what)")
        XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "SETUP: the host has its titles while the finger moves, \(what)")
        swipe.cancel()
        screen.settle(pages: 2)
        nav.delegate = delegate
        XCTAssertEqual(nav.viewControllers.count, 2, "SETUP: the swipe was given up, \(what)")
        if page == "plain" {
          XCTAssertEqual(nav.isNavigationBarHidden, hidden, "\(what): the page has another bar than before")
          screen.send("header", "plain red", pages: 2)
        }
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.red), "\(what): the tint of its Header")
        XCTAssertTrue(nav.navigationBar.prefersLargeTitles, "\(what): the large titles of its Header")
        XCTAssertFalse(nav.isNavigationBarHidden, "\(what): the bar of its Header")
      }
    }
  }

  /// `syncsHostSystemChrome`: the buttons are white over a dark page, also over one that was pushed.
  @MainActor
  func testAHostThatOptedInHasWhiteButtonsOverAPushedDarkPage() throws {
    for optedIn in [true, false] {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      screen.window.overrideUserInterfaceStyle = .light
      let nav = try XCTUnwrap(screen.nav)
      nav.navigationBar.tintColor = .green
      let host = try rgba(.green)
      let dark = optedIn ? try rgba(.white) : host
      screen.root.syncsHostSystemChrome = optedIn
      screen.send("open", "night dark", pages: 2)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), dark, "opted in \(optedIn): over the dark page")
      screen.send("open", "plain", pages: 3)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), host, "opted in \(optedIn): over a light page")
      screen.back(to: 2)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), dark, "opted in \(optedIn): over the dark page again")
      screen.back(to: 1)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), host, "opted in \(optedIn): the host did not get its tint back")
    }
  }

  /// The root under a pushed page leaves the window when the transition ends. The bar is the page's by then.
  @MainActor
  func testAPushedPageKeepsItsTintWhenTheRootUnderItLeavesTheWindow() throws {
    for (optedIn, rootIsDark) in [(true, false), (true, true), (false, true)] {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      let what = "opted in \(optedIn), dark root \(rootIsDark)"
      screen.window.overrideUserInterfaceStyle = .light
      let nav = try XCTUnwrap(screen.nav)
      nav.navigationBar.tintColor = .green
      screen.root.syncsHostSystemChrome = optedIn
      if rootIsDark { screen.root.backgroundColor = .black }
      screen.root.syncSystemBarsToPageBackground()
      XCTAssertNotNil(screen.root.savedSystemChrome, "SETUP: the root styles the host's screen, \(what)")
      let before = try rgba(optedIn && rootIsDark ? .white : .green)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), before, "SETUP: \(what)")
      screen.send("open", "large red", pages: 2)
      screen.settle(pages: 2) { screen.root.window == nil }
      XCTAssertNil(screen.root.window, "SETUP: the root is out of the window, \(what)")
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.red), "\(what): the page lost its tint")
      screen.back(to: 1)
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), before, "\(what): the root's page did not get its tint back")
    }
  }

  /// Sits in a page and keeps what UIKit says about that page when it starts to go, and when the transition is over.
  /// Only for the messages of a test.
  private final class PageGone: UIViewController {
    private(set) var said = "UIKit did not say that the page goes"
    private weak var stack: UINavigationController?
    private weak var root: UIViewController?

    init(_ page: UIViewController?, root: UIViewController) throws {
      super.init(nibName: nil, bundle: nil)
      let page = try XCTUnwrap(page)
      self.root = root
      stack = page.navigationController
      page.addChild(self)
      view.frame = .zero
      page.view.addSubview(view)
      didMove(toParent: page)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not from a file") }

    override func viewWillDisappear(_ animated: Bool) {
      super.viewWillDisappear(animated)
      guard let page = parent, let stack else { return }
      let place = { [weak stack] (one: UIViewController?) -> String in
        one.flatMap { stack?.viewControllers.firstIndex(of: $0) }.map(String.init) ?? "none"
      }
      let next = stack.transitionCoordinator?.viewController(forKey: .to)
      said = "when it goes: moving from parent \(page.isMovingFromParent), in its controller \(page.navigationController != nil), "
        + "pages \(stack.viewControllers.count), places of page \(place(page)), root \(place(root)), next \(place(next))"
      stack.transitionCoordinator?.animate(alongsideTransition: nil) { [weak self, weak page] _ in
        self?.said += "; at the end: place of page \(place(page))"
      }
    }
  }

  /// The ways to the host's `first` page, under the root, from a page over the root.
  @MainActor
  private var waysPastTheRoot: [(String, (UINavigationController, UIViewController) -> Void)] {
    [
      ("pop to the first page", { nav, _ in nav.popToRootViewController(animated: true) }),
      ("a new list of pages", { nav, first in nav.setViewControllers([first], animated: true) }),
      ("a new list of pages at once", { nav, first in nav.setViewControllers([first], animated: false) }),
    ]
  }

  @MainActor
  func testTheHostsPageHasItsOwnBarWhenARootWithAHeaderLeavesUnderAPage() throws {
    for (way, leave) in waysPastTheRoot {
      for page in ["day light", "day red"] {
        let screen = Screen(stack: false, frame: nil, hostBarHidden: true)
        defer { screen.end() }
        let nav = try XCTUnwrap(screen.nav)
        nav.navigationBar.tintColor = .green
        let first = UIViewController()
        nav.setViewControllers([first, screen.owner], animated: false)
        screen.settle(pages: 2)
        screen.send("header", "root red", pages: 2)
        screen.settle(pages: 2) { nav.navigationBar.prefersLargeTitles }
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.red), "SETUP: the root's Header, \(way) from \(page)")
        XCTAssertTrue(nav.navigationBar.prefersLargeTitles, "SETUP: \(way) from \(page)")
        XCTAssertFalse(nav.isNavigationBarHidden, "SETUP: \(way) from \(page)")
        screen.send("open", page, pages: 3)
        let gone = try PageGone(nav.topViewController, root: screen.owner)
        leave(nav, first)
        screen.settle(pages: 1)
        XCTAssertTrue(nav.topViewController === first, "SETUP: \(way) from \(page)")
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "\(way) from \(page): the tint of the root's Header stayed; \(gone.said)")
        XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "\(way) from \(page): the large titles of the root's Header stayed; \(gone.said)")
        XCTAssertTrue(nav.isNavigationBarHidden, "\(way) from \(page): the bar of the root's Header stayed; \(gone.said)")
      }
    }
  }

  /// A page of the host, which can set the bar itself when it comes.
  private final class HostPage: UIViewController {
    var tint: UIColor?
    var hidesBar: Bool?
    var largeTitles: Bool?

    override func viewWillAppear(_ animated: Bool) {
      super.viewWillAppear(animated)
      guard let nav = navigationController else { return }
      if let tint { nav.navigationBar.tintColor = tint }
      if let hidesBar { nav.setNavigationBarHidden(hidesBar, animated: animated) }
      if let largeTitles { nav.navigationBar.prefersLargeTitles = largeTitles }
    }
  }

  @MainActor
  private func look(of nav: UINavigationController) throws -> String {
    let bar = nav.navigationBar, own = nav.topViewController?.navigationItem.standardAppearance?.backgroundColor
    return try "hidden \(nav.isNavigationBarHidden), large titles \(bar.prefersLargeTitles), tint \(rgba(bar.tintColor)), "
      + "page's own color \(own.map { try rgba($0) } ?? [])"
  }

  /// `first` and the root's screen lie under our page: "day red", or "day hidden" on a host that shows its bar.
  @MainActor
  private func pageOverTheRoot(
    _ what: String, hostBarHidden: Bool = true
  ) throws -> (Screen, UINavigationController, UIViewController, PageGone) {
    let screen = Screen(stack: false, frame: nil, hostBarHidden: hostBarHidden)
    let nav = try XCTUnwrap(screen.nav)
    nav.navigationBar.tintColor = .green
    let first = UIViewController()
    nav.setViewControllers([first, screen.owner], animated: false)
    screen.settle(pages: 2)
    screen.send("open", hostBarHidden ? "day red" : "day hidden", pages: 3)
    XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(hostBarHidden ? .red : .green), "SETUP: the page's Header, \(what)")
    XCTAssertEqual(nav.navigationBar.prefersLargeTitles, hostBarHidden, "SETUP: the page's Header, \(what)")
    XCTAssertEqual(nav.isNavigationBarHidden, !hostBarHidden, "SETUP: the page's Header, \(what)")
    return (screen, nav, first, try PageGone(nav.topViewController, root: screen.owner))
  }

  /// The host sets a list in which our page is gone. While the page slides out, UIKit's list looks like the one of a push.
  @MainActor
  func testTheNextPageHasTheHostsBarWhenTheHostSetsANewList() throws {
    for way in ["the root's screen", "a new first page"] {
      let (screen, nav, first, gone) = try pageOverTheRoot(way)
      defer { screen.end() }
      let list = way == "the root's screen" ? [first, screen.owner] : [UIViewController()]
      nav.setViewControllers(list, animated: true)
      screen.settle(pages: list.count) { nav.viewControllers == list }
      XCTAssertEqual(nav.viewControllers, list, "SETUP: \(way)")
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "\(way): the tint of the page stayed; \(gone.said)")
      XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "\(way): the large titles of the page stayed; \(gone.said)")
      XCTAssertTrue(nav.isNavigationBarHidden, "\(way): the bar of the page stayed; \(gone.said)")
    }
  }

  /// Only the end tells that a new page of the host took the place of ours, when the root stays under it. The host has
  /// its values back then, but no bar is hidden: the host may have shown it itself, and it can be the only way back.
  @MainActor
  func testAHostPageInThePlaceOfOursHasTheHostsValuesAndNeverLosesItsBar() throws {
    for hostBarHidden in [true, false] {
      for sets in ["nothing", "a tint", "the bar"] {
        let what = "host's bar hidden \(hostBarHidden), the host's page sets \(sets)"
        let (screen, nav, first, gone) = try pageOverTheRoot(what, hostBarHidden: hostBarHidden)
        defer { screen.end() }
        let page = HostPage()
        page.tint = sets == "a tint" ? .blue : nil
        page.hidesBar = sets == "the bar" ? false : nil
        let list = [first, screen.owner, page]
        nav.setViewControllers(list, animated: true)
        screen.settle(pages: 3) { nav.viewControllers == list }
        XCTAssertEqual(nav.viewControllers, list, "SETUP: \(what)")
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(page.tint ?? .green), "\(what): the tint; \(gone.said)")
        XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "\(what): the large titles of the page stayed; \(gone.said)")
        XCTAssertFalse(nav.isNavigationBarHidden, "\(what): no bar; \(gone.said)")
      }
    }
  }

  /// A page of the host over ours is no way out: our page is still in the list, and its bar stays as it was.
  @MainActor
  func testAPageOfTheHostOverOursLeavesTheBarAlone() throws {
    for way in ["a push", "a new list that keeps our page"] {
      let (screen, nav, _, gone) = try pageOverTheRoot(way)
      defer { screen.end() }
      let page = HostPage()
      if way == "a push" { nav.pushViewController(page, animated: true) }
      else { nav.setViewControllers(nav.viewControllers + [page], animated: true) }
      screen.settle(pages: 4)
      XCTAssertTrue(nav.topViewController === page, "SETUP: \(way)")
      for when in ["under the host's page", "in front again"] {
        XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.red), "\(way), \(when): the tint; \(gone.said)")
        XCTAssertTrue(nav.navigationBar.prefersLargeTitles, "\(way), \(when): the large titles; \(gone.said)")
        XCTAssertFalse(nav.isNavigationBarHidden, "\(way), \(when): the bar; \(gone.said)")
        if when == "under the host's page" { screen.back(to: 3) }
      }
    }
  }

  /// Two pages of the host lie over ours. When ours goes then, the bar belongs to the upper one, whatever it set.
  @MainActor
  func testAPageUnderPagesOfTheHostChangesNoBarWhenItGoes() throws {
    for animated in [true, false] {
      for sets in ["a hidden bar", "large titles"] {
        let what = "\(sets), animated \(animated)", hides = sets == "a hidden bar"
        let (screen, nav, first, _) = try pageOverTheRoot(what, hostBarHidden: !hides)
        defer { screen.end() }
        let lower = HostPage(), upper = HostPage()
        // Each value differs from the one of our page first, and is the same again at the end.
        if hides { (lower.hidesBar, upper.hidesBar) = (false, true) } else { (lower.largeTitles, upper.largeTitles) = (false, true) }
        let own = UINavigationBarAppearance()
        own.backgroundColor = .blue
        upper.navigationItem.standardAppearance = own
        nav.pushViewController(lower, animated: animated)
        screen.settle(pages: 4)
        nav.pushViewController(upper, animated: animated)
        screen.settle(pages: 5)
        _ = screen.rest()
        let before = try look(of: nav)
        XCTAssertEqual(hides ? nav.isNavigationBarHidden : nav.navigationBar.prefersLargeTitles, true, "SETUP: \(what)")
        nav.setViewControllers([first, screen.owner, lower, upper], animated: animated)
        screen.settle(pages: 4)
        _ = screen.rest()
        XCTAssertEqual(nav.viewControllers, [first, screen.owner, lower, upper], "SETUP: \(what)")
        XCTAssertEqual(try look(of: nav), before, "\(what): our page changed the bar of the host's page")
      }
    }
  }

  /// Runs once, as soon as UIKit says that a page is shown.
  private final class DidShow: NSObject, UINavigationControllerDelegate {
    var next: (() -> Void)?

    func navigationController(_ nav: UINavigationController, didShow page: UIViewController, animated: Bool) {
      next?()
      next = nil
    }
  }

  /// The host takes our page out in the very call that says its own page is shown. That page was pushed, so the bar is its.
  @MainActor
  func testAHostThatTakesOurPageOutWhenItsOwnIsShownKeepsItsBar() throws {
    let (screen, nav, first, _) = try pageOverTheRoot("didShow", hostBarHidden: false)
    defer { screen.end() }
    let page = HostPage(), shown = DidShow(), delegate = nav.delegate
    page.hidesBar = false
    let list = [first, screen.owner, page]
    shown.next = {
      nav.setNavigationBarHidden(true, animated: false)
      nav.setViewControllers(list, animated: false)
    }
    nav.delegate = shown
    nav.pushViewController(page, animated: true)
    screen.settle(pages: 3) { shown.next == nil }
    nav.delegate = delegate
    XCTAssertNil(shown.next, "SETUP: didShow did not come")
    XCTAssertEqual(nav.viewControllers, list, "SETUP: our page is still there")
    _ = screen.rest()
    XCTAssertTrue(nav.isNavigationBarHidden, "our page showed the bar that the host had hidden")
  }

  /// The host sets its tint while its page slides in over the place of ours.
  @MainActor
  func testATintThatTheHostSetsDuringTheTransitionStays() throws {
    let (screen, nav, first, gone) = try pageOverTheRoot("a tint in between")
    defer { screen.end() }
    let list = [first, screen.owner, HostPage()]
    nav.setViewControllers(list, animated: true)
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    XCTAssertNotNil(nav.transitionCoordinator, "SETUP: the transition is over")
    nav.navigationBar.tintColor = .blue
    screen.settle(pages: 3) { nav.viewControllers == list }
    _ = screen.rest()
    XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.blue), gone.said)
  }

  /// A page of the host comes and goes, and the next one takes the place of ours, each as soon as UIKit says so.
  @MainActor
  func testAnEarlierPageOfTheHostDoesNotChangeWhatTheNextOneGets() throws {
    let (screen, nav, first, gone) = try pageOverTheRoot("two pages")
    defer { screen.end() }
    let shown = DidShow(), delegate = nav.delegate, list = [first, screen.owner, HostPage()]
    nav.delegate = shown
    shown.next = { [weak shown] in
      DispatchQueue.main.async {
        shown?.next = { DispatchQueue.main.async { nav.setViewControllers(list, animated: true) } }
        nav.popViewController(animated: true)
      }
    }
    nav.pushViewController(HostPage(), animated: true)
    screen.settle(pages: 3) { nav.viewControllers == list }
    nav.delegate = delegate
    XCTAssertEqual(nav.viewControllers, list, "SETUP: the second page did not come")
    _ = screen.rest()
    XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "the tint; \(gone.said)")
    XCTAssertFalse(nav.navigationBar.prefersLargeTitles, "the large titles; \(gone.said)")
  }

  /// A page of the host slid in, and the host has set the next one before the end of that transition is told. The test
  /// tells it, because UIKit promises no order. Only the tint of our page goes then.
  @MainActor
  func testTheEndOfAnOldTransitionLeavesTheBarOfTheNextPageAlone() throws {
    for hides in [true, false] {
      let what = hides ? "a hidden bar" : "large titles"
      let (screen, nav, first, _) = try pageOverTheRoot(what, hostBarHidden: !hides)
      defer { screen.end() }
      let ours = try XCTUnwrap(nav.topViewController as? BakePageController), old = HostPage(), next = HostPage()
      if hides { (old.hidesBar, next.hidesBar) = (false, true) } else { (old.largeTitles, next.largeTitles) = (false, true) }
      nav.pushViewController(old, animated: true)
      screen.settle(pages: 4)
      let list = [first, screen.owner, next]
      nav.setViewControllers(list, animated: false)
      screen.settle(pages: 3) { nav.viewControllers == list }
      let bar = nav.navigationBar
      XCTAssertEqual(hides ? nav.isNavigationBarHidden : bar.prefersLargeTitles, true, "SETUP: \(what)")
      XCTAssertEqual(try rgba(bar.tintColor), try rgba(hides ? .green : .red), "SETUP: \(what)")
      ours.giveBarBackLate(in: nav, to: old)
      XCTAssertEqual(hides ? nav.isNavigationBarHidden : bar.prefersLargeTitles, true, "\(what): the next page had set it")
      XCTAssertEqual(try rgba(bar.tintColor), try rgba(.green), "\(what): the tint of our page stayed")
    }
  }

  /// Two ways to the same list: a page of the host over the root, or in the place of ours over the root.
  @MainActor
  func testAHostPageInThePlaceOfOursHasTheSameBarAsOneOverTheRoot() throws {
    var looks: [String] = []
    for replaces in [false, true] {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: true)
      defer { screen.end() }
      let nav = try XCTUnwrap(screen.nav)
      nav.navigationBar.tintColor = .green
      let first = UIViewController(), page = HostPage()
      nav.setViewControllers([first, screen.owner], animated: false)
      screen.settle(pages: 2)
      screen.send("header", "root red", pages: 2)
      screen.settle(pages: 2) { nav.navigationBar.prefersLargeTitles }
      if replaces { screen.send("open", "day light", pages: 3) }
      let list = [first, screen.owner, page]
      if replaces { nav.setViewControllers(list, animated: true) } else { nav.pushViewController(page, animated: true) }
      screen.settle(pages: 3) { nav.viewControllers == list }
      XCTAssertEqual(nav.viewControllers, list, "SETUP: replaces \(replaces)")
      looks.append(try look(of: nav))
    }
    XCTAssertTrue(looks[0].hasPrefix("hidden false, large titles true, tint [255, 0, 0, 255]"), "over the root: \(looks[0])")
    XCTAssertEqual(looks[1], looks[0], "in the place of ours")
  }

  /// White buttons of a dark root belong to the root's page: not to a light page over it, and not to the host's page
  /// under it, also when the root and a page over it leave at once.
  @MainActor
  func testTheWhiteButtonsOfADarkRootStayWithIt() throws {
    for (way, leave) in waysPastTheRoot {
      let screen = Screen(stack: false, frame: nil, hostBarHidden: false)
      defer { screen.end() }
      screen.window.overrideUserInterfaceStyle = .light
      let nav = try XCTUnwrap(screen.nav)
      nav.navigationBar.tintColor = .green
      let first = UIViewController()
      nav.setViewControllers([first, screen.owner], animated: false)
      screen.settle(pages: 2)
      screen.root.syncsHostSystemChrome = true
      screen.root.backgroundColor = .black
      screen.root.syncSystemBarsToPageBackground()
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.white), "SETUP: the root is dark, \(way)")
      screen.send("open", "day light", pages: 3)
      screen.settle(pages: 3) { screen.root.window == nil }
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "\(way): a light page has the white buttons")
      leave(nav, first)
      screen.settle(pages: 1)
      XCTAssertTrue(nav.topViewController === first, "SETUP: \(way)")
      XCTAssertEqual(try rgba(nav.navigationBar.tintColor), try rgba(.green), "\(way): the host's page has the white buttons")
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
}
#endif
