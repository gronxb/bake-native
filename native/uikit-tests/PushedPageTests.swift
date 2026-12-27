#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// What stands behind a page pushed over the root's page. iOS 26 blurs the page under the bar into
/// that color, so the title and the status bar are read on it.
@MainActor
final class PushedPageTests: PageAppearanceTestCase {
  private static let fill = "position: absolute; top: 0; left: 0; width: 390px; height: 700px"
  private static let css = ".page { \(fill) } .dark { background-color: #000000 } "
    + ".light { background-color: #ffffff } .glass { background-color: rgba(255, 255, 255, 0.5) }"

  private func push(
    _ className: String, title: String = "Next", on screen: Screen, animated: Bool = false, checked: Bool = true
  ) async throws -> BakePageController {
    // The stack is what refreshes an open page after a commit, as in an app.
    if screen.root.screenStack == nil { screen.root.installScreenStack(in: screen.vc) }
    let page = try screen.addPage(className: "page " + className)
    let header = BakeHeaderView(frame: .zero)
    header.applyPayload("{\"title\":\"\(title)\"}")
    page.addSubview(header)
    page.removeFromSuperview()
    let destination = BakePageController()
    destination.install(page, from: screen.root, in: screen.nav, barWithoutHeader: BakeBarState(of: screen.nav))
    if checked { assertBehind(destination, isDark: className.contains("dark"), "before the push of \(className)") }
    screen.nav.pushViewController(destination, animated: animated)
    if !animated { await screen.settle() }
    return destination
  }

  private func assertBehind(_ page: BakePageController, isDark: Bool, _ what: String, line: UInt = #line) {
    var white: CGFloat = -1
    page.view.backgroundColor?.getWhite(&white, alpha: nil)
    XCTAssertEqual(white, isDark ? 0 : 1, accuracy: 0.01, what, line: line)
  }

  private func switchSystem(_ dark: Bool, on screen: Screen) async {
    screen.window.overrideUserInterfaceStyle = dark ? .dark : .light
    // No commit: the page does nothing by itself on a switch.
    screen.window.layoutIfNeeded()
    await drainMainQueue()
    screen.nav.navigationBar.layoutIfNeeded()
  }

  /// The root's page is a dark wrapper; neither pushed page shows it.
  func testAPageWithoutAnOpaqueColorStandsOnTheCanvas() async throws {
    for name in ["clear", "glass"] {
      let screen = try makeScreen(Self.css, systemDark: false, header: "")
      _ = try screen.addPage(className: "page dark")
      await screen.settle()
      assertDark(screen.root.backgroundColor, "calibration: the root shows its dark page")
      let page = try await push(name, on: screen)
      assertBehind(page, isDark: false, name)
      try assertTitle("Next", in: screen, isDark: true, name)
      screen.close()
    }
  }

  private func assertDark(_ color: UIColor?, _ what: String, line: UInt = #line) {
    var white: CGFloat = 1
    color?.getWhite(&white, alpha: nil)
    XCTAssertEqual(white, 0, accuracy: 0.01, what, line: line)
  }

  func testAColorTheHostGaveTheRootStaysBehindAPageWithoutOne() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    screen.root.backgroundColor = .purple
    let page = try screen.addPage(className: "page clear")
    page.removeFromSuperview()
    let destination = BakePageController()
    destination.install(page, from: screen.root, in: screen.nav, barWithoutHeader: BakeBarState(of: screen.nav))
    XCTAssertEqual(destination.view.backgroundColor, .purple)
  }

  /// The host may give the root a color, or another one, while such a page is open. It shows at the
  /// next commit, also when it is a color that has a value for light and one for dark.
  func testAPageWithoutAColorFollowsTheHostsNewOne() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    await screen.settle()
    let page = try await push("clear", on: screen)
    assertBehind(page, isDark: false, "calibration: the canvas")
    let adaptive = UIColor { $0.userInterfaceStyle == .dark ? .black : .white }
    for color in [UIColor.purple, .green, adaptive] {
      screen.root.backgroundColor = color
      await screen.settle()
      XCTAssertEqual(page.view.backgroundColor, color)
    }
    for dark in [true, false] {
      await switchSystem(dark, on: screen)
      let drawn = page.view.backgroundColor?.resolvedColor(with: page.view.traitCollection)
      XCTAssertEqual(drawn, dark ? .black : .white, "system dark: \(dark)")
    }
  }

  /// The root shows its own page's color over the host's. A page without a color still gets the host's.
  func testAPageWithoutAColorShowsTheHostsColorOverARootPageWithItsOwn() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    screen.root.backgroundColor = .purple
    _ = try screen.addPage(className: "page dark")
    await screen.settle()
    assertDark(screen.root.backgroundColor, "calibration: the root shows its dark page")
    let page = try await push("clear", on: screen, checked: false)
    XCTAssertEqual(page.view.backgroundColor, .purple)
    try assertTitle("Next", in: screen, isDark: false, "on purple")
    screen.root.backgroundColor = .green
    await screen.settle()
    XCTAssertEqual(page.view.backgroundColor, .green, "a color it gets later")
  }

  /// The root's page loses its color: the host's color is back, or no color where the host took it away.
  func testTheHostsColorIsBackWhenTheRootsPageLosesItsOwn() async throws {
    for color in [UIColor.purple, nil] {
      let what = "the host gave \(color.map { "\($0)" } ?? "no color")"
      let screen = try makeScreen(Self.css, systemDark: false, header: "")
      screen.root.backgroundColor = color
      let own = try screen.addPage(className: "page dark")
      let node = try XCTUnwrap(screen.root.host.findNode(for: own))
      await screen.settle()
      assertDark(screen.root.backgroundColor, "calibration: \(what)")
      bake_native_node_set_attr(node, "class", 5, "page clear", 10)
      await screen.settle()
      XCTAssertEqual(screen.root.backgroundColor, color, what)
      XCTAssertNil(screen.root.pageScrollView.backgroundColor, "nothing lies over it: \(what)")
      // The color the page had is now one the host gives.
      let black = bakeColor(0xff00_0000)
      screen.root.backgroundColor = black
      await screen.settle()
      XCTAssertEqual(screen.root.backgroundColor, black, what)
      try assertTitle("Page", in: screen, isDark: false, "on the host's black: \(what)")
      screen.close()
    }
  }

  /// The canvas was painted first.
  func testNothingLiesOverAColorTheHostGivesLater() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    await screen.settle()
    XCTAssertNotNil(screen.root.pageScrollView.backgroundColor, "calibration: the canvas")
    screen.root.backgroundColor = .purple
    await screen.settle()
    XCTAssertEqual(screen.root.backgroundColor, .purple)
    XCTAssertNil(screen.root.pageScrollView.backgroundColor)
  }

  /// Without any color the page below would show through during the push.
  func testARootWithoutABackgroundPutsTheSystemsColorBehindAPage() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    screen.root.backgroundColor = nil
    let page = try await push("clear", on: screen, checked: false)
    XCTAssertEqual(page.view.backgroundColor, .systemBackground)
    screen.root.backgroundColor = .purple
    await screen.settle()
    XCTAssertEqual(page.view.backgroundColor, .purple, "calibration: a color it gets later")
    screen.root.backgroundColor = nil
    await screen.settle()
    XCTAssertEqual(page.view.backgroundColor, .systemBackground)
  }

  /// The document's canvas, not a color of the page or the host.
  func testAPageWithoutAColorFollowsTheCanvasOnASystemSwitch() async throws {
    let screen = try makeScreen(":root { color-scheme: light dark } " + Self.css, systemDark: false, header: "")
    await screen.settle()
    let page = try await push("clear", on: screen)
    for dark in [true, false, true] {
      await switchSystem(dark, on: screen)
      let color = try XCTUnwrap(page.view.backgroundColor)
      XCTAssertEqual(bakeArgb(color), bake_native_doc_canvas_argb(screen.root.core), "system dark: \(dark)")
      var white: CGFloat = 0
      XCTAssertTrue(color.getWhite(&white, alpha: nil))
      XCTAssertEqual(white < 0.5, dark, "calibration: the canvas is dark in a dark system")
      try assertTitle("Next", in: screen, isDark: !dark, "system dark: \(dark)")
    }
  }

  func testAColorThatChangesWhileThePageIsOpen() async throws {
    let screen = try makeScreen("body { background-color: #ffffff } " + Self.css, systemDark: false, header: "")
    await screen.settle()
    let page = try await push("light", on: screen)
    let node = try XCTUnwrap(screen.root.host.findNode(for: try XCTUnwrap(page.pageView)))
    for isDark in [true, false] {
      let name = isDark ? "page dark" : "page light"
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      await screen.settle()
      assertBehind(page, isDark: isDark, "now \(name)")
      try assertTitle("Next", in: screen, isDark: !isDark, "now \(name)")
    }
  }

  func testASystemSwitchReachesTwoPushedPages() async throws {
    let screen = try makeScreen("body { background-color: #000000 } " + Self.css, systemDark: false, header: "")
    await screen.settle()
    let first = try await push("light", title: "First", on: screen)
    let second = try await push("light", title: "Second", on: screen)
    for dark in [true, false, true] {
      await switchSystem(dark, on: screen)
      XCTAssertEqual(screen.root.lastEnvDark, dark ? 1 : 0, "the root hears of it")
      try assertTitle("Second", in: screen, isDark: true, "system dark: \(dark)")
      assertBehind(second, isDark: false, "system dark: \(dark)")
    }
    screen.nav.popViewController(animated: false)
    await screen.settle()
    try assertTitle("First", in: screen, isDark: true, "after the pop")
    assertBehind(first, isDark: false, "after the pop")
  }

  /// UIKit may put a new page where the popped one was in memory. It never gets that one's look.
  func testAPagePushedAfterAPopHasItsOwnLook() async throws {
    let screen = try makeScreen("body { background-color: #ffffff } " + Self.css, systemDark: false, header: nil)
    await screen.settle()
    for round in 0..<10 {
      for isDark in [true, false] {
        let page = try await push(isDark ? "dark" : "light", on: screen)
        let what = "round \(round), dark: \(isDark)"
        assertBehind(page, isDark: isDark, what)
        XCTAssertEqual(page.preferredStatusBarStyle, isDark ? .lightContent : .darkContent, what)
        XCTAssertEqual(screen.root.preferredStatusBarStyle, page.preferredStatusBarStyle, what)
        screen.nav.popViewController(animated: false)
        await screen.settle()
        XCTAssertEqual(screen.root.preferredStatusBarStyle, .darkContent, "\(what), after the pop")
      }
    }
  }

  /// The root's page changes under a pushed one. A swipe back shows its new color from the start.
  func testTheRootHasItsPagesNewColorWhenAPopStarts() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: nil)
    let below = try screen.addPage(className: "page light")
    let node = try XCTUnwrap(screen.root.host.findNode(for: below))
    await screen.settle()
    _ = try await push("light", on: screen)
    bake_native_node_set_attr(node, "class", 5, "page dark", 9)
    await screen.settle()
    XCTAssertNotNil(screen.nav.popViewController(animated: true))
    // UIKit tells the page that it leaves when the transition starts, and commits nothing here.
    try await Task.sleep(nanoseconds: 100_000_000)
    assertDark(screen.root.backgroundColor, "at the start of the pop")
  }

  /// The page tells its root of a switch, and neither keeps the other.
  func testNothingIsKeptAliveAfterAPop() async throws {
    weak var page: BakePageController?
    weak var root: BakeNativeRootView?
    var screen: Screen? = Screen(systemDark: false, frame: nil) { _, _ in }
    do {
      let open = try XCTUnwrap(screen)
      let doc = try XCTUnwrap(open.root.core)
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, Self.css, Self.css.utf8.count), 0)
      page = try await push("light", on: open)
      root = open.root
      XCTAssertNotNil(page, "calibration: the open page is alive")
      await switchSystem(true, on: open)
      open.nav.popViewController(animated: false)
      await open.settle()
    }
    for _ in 0..<20 where page != nil { try await Task.sleep(nanoseconds: 50_000_000) }
    XCTAssertNil(page, "the popped page")
    screen?.close()
    screen = nil
    for _ in 0..<20 where root != nil { try await Task.sleep(nanoseconds: 50_000_000) }
    XCTAssertNil(root, "the root")
  }

  /// A swipe back that the finger gives up: the page keeps its color and title all the way.
  func testACancelledSwipeBackShowsNoOtherColor() async throws {
    for pushedIsDark in [false, true] {
      let css = "body { background-color: \(pushedIsDark ? "#ffffff" : "#000000") } " + Self.css
      let screen = try makeScreen(css, systemDark: pushedIsDark, header: "")
      await screen.settle()
      let page = try await push(pushedIsDark ? "dark" : "light", on: screen, animated: true)
      try await Task.sleep(nanoseconds: 800_000_000)
      let swipe = SwipeBackDriver()
      let old = screen.nav.delegate
      screen.nav.delegate = swipe
      XCTAssertNotNil(screen.nav.popViewController(animated: true))
      for step in 1...8 {
        swipe.update(CGFloat(step) / 20)
        try await Task.sleep(nanoseconds: 30_000_000)
        assertBehind(page, isDark: pushedIsDark, "at \(step * 5)%")
      }
      swipe.cancel()
      try await Task.sleep(nanoseconds: 800_000_000)
      screen.nav.delegate = old
      XCTAssertTrue(screen.nav.topViewController === page, "calibration: the swipe was given up")
      assertBehind(page, isDark: pushedIsDark, "after the swipe")
      try assertTitle("Next", in: screen, isDark: !pushedIsDark, "after the swipe")
      screen.close()
    }
  }
}

/// Moves the front page to the right as far as `update` says.
@MainActor
final class SwipeBackDriver: UIPercentDrivenInteractiveTransition, UINavigationControllerDelegate,
  UIViewControllerAnimatedTransitioning
{
  func navigationController(
    _: UINavigationController, animationControllerFor _: UINavigationController.Operation,
    from _: UIViewController, to _: UIViewController
  ) -> (any UIViewControllerAnimatedTransitioning)? { self }

  func navigationController(
    _: UINavigationController, interactionControllerFor _: any UIViewControllerAnimatedTransitioning
  ) -> (any UIViewControllerInteractiveTransitioning)? { self }

  func transitionDuration(using _: (any UIViewControllerContextTransitioning)?) -> TimeInterval { 0.3 }

  func animateTransition(using context: any UIViewControllerContextTransitioning) {
    guard let from = context.view(forKey: .from), let to = context.view(forKey: .to) else { return }
    context.containerView.insertSubview(to, belowSubview: from)
    UIView.animate(withDuration: 0.3, delay: 0, options: .curveLinear) {
      from.transform = CGAffineTransform(translationX: from.bounds.width, y: 0)
    } completion: { _ in
      if context.transitionWasCancelled { from.transform = .identity }
      context.completeTransition(!context.transitionWasCancelled)
    }
  }
}
#endif
