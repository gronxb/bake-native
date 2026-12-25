#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The tint of the navigation bar belongs to the page in front. One without a `tintColor` looks as it would as the first
/// page, whatever page was there before it, and the host app's own tint is under all of them.
///
/// Pages, headers and pushes come from JavaScript, by the calls a renderer's `<Header>` and a router make.
@MainActor
final class PushedPageTintTests: PageAppearanceTestCase {
  private static let red: UInt32 = 0xFFFF_0000
  private static let blue: UInt32 = 0xFF00_00FF
  private static let green: UInt32 = 0xFF00_FF00

  /// The header sends every prop on each change, and null for one that is not set (`properties.js`).
  private static let js = """
    const headers = {};
    const setHeader = ({ key, tint }) => __bn.customPayload(headers[key], JSON.stringify({
      title: key, subtitle: null, largeTitle: false, transparent: false, blurEffect: null, backgroundColor: null,
      tintColor: tint ?? null, titleColor: null, shadowVisible: true, backTitle: null, hidden: false,
      leftItems: [], rightItems: [{ id: "save", title: "Save " + key }],
    }));
    const addHeader = (page, to) => {
      headers[page.key] = __bn.createCustom(8);
      setHeader(page);
      __bn.insert(to, headers[page.key], null);
    };
    globalThis.__bakeHostEvent = (name, payload) => {
      if (name === "first") {
        const page = JSON.parse(payload);
        if (page.hasHeader) addHeader(page, __bn.root());
      } else if (name === "tint") setHeader(JSON.parse(payload));
      else if (name === "push" || name === "replace") {
        const page = JSON.parse(payload);
        __bn.invokeModule("BakeNativeScreen", name, [page.key, "none", {}]);
        const view = __bn.create(0);
        __bn.attr(view, "id", page.key);
        __bn.attr(view, "class", "page");
        if (page.hasHeader) addHeader(page, view);
        __bn.insert(__bn.root(), view, null);
      } else return;
      __bn.commit();
    };
  """

  private struct Host {
    var name: String
    var tint: UIColor?
    var optsIn = false
  }

  private static let hosts = [
    Host(name: "a host without a tint"), Host(name: "a host with a green tint", tint: .green),
    Host(name: "an opted-in host with a green tint", tint: .green, optsIn: true),
  ]

  /// What a user sees of the tint: the bar's own, which icons and the back button take, and the text of an action.
  private struct Look: Equatable, CustomStringConvertible {
    var bar: UInt32
    var action: [UInt32]
    var description: String { ([bar] + action).map { String($0, radix: 16) }.joined(separator: " ") }
  }

  private func open(
    _ key: String, tint: String?, page: String, on host: Host, frame: CGRect? = nil, hasHeader: Bool = true
  ) async throws -> Screen {
    let screen = Screen(systemDark: false, frame: frame) { vc, nav in
      nav.navigationBar.tintColor = host.tint
      let list = UIViewController()
      list.navigationItem.title = "List"
      nav.setViewControllers([list, vc], animated: false)
    }
    addTeardownBlock { @MainActor in screen.close() }
    let root = screen.root
    root.syncsHostSystemChrome = host.optsIn
    root.installScreenStack(in: screen.vc)
    root.loadBundle(baked: nil, bundle: Data(Self.js.utf8), initialSize: root.bounds.size, deferHermes: false)
    let css = "body, .page { background-color: \(page) } "
      + ".page { position: absolute; top: 0; left: 0; width: 390px; height: 700px }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(try XCTUnwrap(root.core), "test", 4, css, css.utf8.count), 0)
    try await send("first", key, tint: tint, hasHeader: hasHeader, to: screen)
    XCTAssertEqual(screen.vc.navigationItem.title, hasHeader ? key : "Host", "calibration: whose title is in the bar")
    return screen
  }

  private func send(
    _ event: String, _ key: String, tint: String?, hasHeader: Bool = true, to screen: Screen
  ) async throws {
    var payload: [String: Any] = ["key": key, "hasHeader": hasHeader]
    payload["tint"] = tint
    let json = try JSONSerialization.data(withJSONObject: payload)
    screen.root.sendEvent(event, payload: String(decoding: json, as: UTF8.self))
    await settle(screen)
  }

  private func push(
    _ key: String, tint: String?, hasHeader: Bool = true, replacing: Bool = false, on screen: Screen, line: UInt = #line
  ) async throws {
    let count = screen.nav.viewControllers.count
    try await send(replacing ? "replace" : "push", key, tint: tint, hasHeader: hasHeader, to: screen)
    XCTAssertEqual((screen.nav.topViewController as? BakePageController)?.key, key, "calibration: \(key) opened", line: line)
    XCTAssertEqual(screen.nav.viewControllers.count, replacing ? count : count + 1, line: line)
  }

  private func pop(on screen: Screen) async {
    screen.nav.popViewController(animated: false)
    await settle(screen)
  }

  private func settle(_ screen: Screen) async {
    await screen.settle()
    for _ in 0..<100 where screen.nav.transitionCoordinator != nil { try? await Task.sleep(nanoseconds: 20_000_000) }
    await screen.settle()
  }

  private func barTint(_ screen: Screen) -> UInt32 {
    let bar = screen.nav.navigationBar
    return bakeArgb(bar.tintColor.resolvedColor(with: bar.traitCollection))
  }

  private func hostsTint(_ host: Host, on screen: Screen) -> UInt32 {
    bakeArgb((host.tint ?? .systemBlue).resolvedColor(with: screen.nav.traitCollection))
  }

  private func look(_ key: String, on screen: Screen, line: UInt = #line) throws -> Look {
    Look(bar: barTint(screen), action: try titleColors("Save \(key)", in: screen, line: line).map(bakeArgb))
  }

  /// `key` as the first page of the same host, never after another one.
  private func lookAsFirstPage(
    _ key: String, page: String, on host: Host, frame: CGRect? = nil
  ) async throws -> Look {
    let screen = try await open(key, tint: nil, page: page, on: host, frame: frame)
    defer { screen.close() }
    return try look(key, on: screen)
  }

  private func forEachCase(_ check: (Host, String, String) async throws -> Void) async throws {
    for host in Self.hosts {
      for page in ["#ffffff", "#000000"] { try await check(host, page, "\(host.name), page \(page)") }
    }
  }

  func testAPushFromAPageWithATintAndBack() async throws {
    try await forEachCase { host, page, what in
      let plain = try await lookAsFirstPage("B", page: page, on: host)
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      XCTAssertEqual(barTint(screen), Self.red, "calibration: \(what)")
      try await push("B", tint: nil, on: screen)
      XCTAssertEqual(try look("B", on: screen), plain, "B after A: \(what)")
      await pop(on: screen)
      XCTAssertEqual(barTint(screen), Self.red, "back on A: \(what)")
      screen.close()
    }
  }

  func testAPushFromAPageWithoutATintAndBack() async throws {
    try await forEachCase { host, page, what in
      let plain = try await lookAsFirstPage("A", page: page, on: host)
      let screen = try await open("A", tint: nil, page: page, on: host)
      try await push("B", tint: "#ff0000", on: screen)
      XCTAssertEqual(barTint(screen), Self.red, "B: \(what)")
      try await push("C", tint: nil, on: screen)
      XCTAssertEqual(barTint(screen), plain.bar, "C after B: \(what)")
      await pop(on: screen)
      XCTAssertEqual(barTint(screen), Self.red, "back on B: \(what)")
      await pop(on: screen)
      XCTAssertEqual(try look("A", on: screen), plain, "back on A: \(what)")
      screen.close()
    }
  }

  func testAPageThatRemovesItsTintLater() async throws {
    try await forEachCase { host, page, what in
      let plain = try await lookAsFirstPage("B", page: page, on: host)
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      try await push("B", tint: "#0000ff", on: screen)
      XCTAssertEqual(barTint(screen), Self.blue, "calibration: \(what)")
      try await send("tint", "B", tint: nil, to: screen)
      XCTAssertEqual(try look("B", on: screen), plain, "B without its tint: \(what)")
      try await send("tint", "B", tint: "#0000ff", to: screen)
      XCTAssertEqual(barTint(screen), Self.blue, "B with its tint again: \(what)")
      await pop(on: screen)
      try await send("tint", "A", tint: nil, to: screen)
      XCTAssertEqual(barTint(screen), plain.bar, "A without its tint: \(what)")
      screen.close()
    }
  }

  /// The root is a card between other views of the host. The pages it pushes still fill the screen.
  func testInARootThatIsOffsetAndSmallerThanTheWindow() async throws {
    let card = CGRect(x: 16, y: 300, width: 358, height: 240)
    try await forEachCase { host, page, what in
      let plain = try await lookAsFirstPage("B", page: page, on: host, frame: card)
      let screen = try await open("A", tint: "#ff0000", page: page, on: host, frame: card)
      XCTAssertEqual(screen.root.frame, card, "calibration: \(what)")
      XCTAssertEqual(barTint(screen), Self.red, "calibration: \(what)")
      try await push("B", tint: nil, on: screen)
      XCTAssertEqual(try look("B", on: screen), plain, "B after A: \(what)")
      await pop(on: screen)
      XCTAssertEqual(barTint(screen), Self.red, "back on A: \(what)")
      try await push("C", tint: "#0000ff", on: screen)
      screen.nav.popToRootViewController(animated: false)
      await settle(screen)
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "the host's list: \(what)")
      screen.close()
    }
  }

  /// What the host gave the bar itself, and the items of its other screens, are outside the card.
  func testACardLeavesTheHostsBarColorsAlone() async throws {
    let card = CGRect(x: 16, y: 300, width: 358, height: 240)
    try await forEachCase { host, page, what in
      let screen = try await open("A", tint: "#ff0000", page: page, on: host, frame: card)
      let bar = screen.nav.navigationBar
      let own = hostAppearance()
      let list = try XCTUnwrap(screen.nav.viewControllers.first)
      bar.standardAppearance = own
      bar.scrollEdgeAppearance = own
      let assertHosts = { (step: String) in
        XCTAssertEqual(bar.standardAppearance, own, "\(step): \(what)")
        XCTAssertEqual(bar.scrollEdgeAppearance, own, "\(step): \(what)")
        XCTAssertNil(bar.barTintColor, "\(step): \(what)")
        self.assertUntouched(list)
      }
      try await push("B", tint: nil, on: screen)
      assertHosts("on B")
      try await push("C", tint: "#0000ff", on: screen)
      assertHosts("on C")
      screen.nav.popToRootViewController(animated: false)
      await settle(screen)
      assertHosts("on the host's list")
      for color in try titleColors("List", in: screen) { XCTAssertEqual(color, .yellow, what) }
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), what)
      screen.close()
    }
  }

  /// A page without a header has no `tintColor` either.
  func testAPushedPageWithoutAHeader() async throws {
    try await forEachCase { host, page, what in
      let plain = try await lookAsFirstPage("B", page: page, on: host)
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      try await push("B", tint: nil, hasHeader: false, on: screen)
      XCTAssertEqual(barTint(screen), plain.bar, what)
      screen.close()
    }
  }

  /// The first page takes its own colors off the bar when it leaves the window, after the pushed one put its tint there.
  func testAPushedPageKeepsItsTintOverAFirstPageWithoutAHeader() async throws {
    try await forEachCase { host, page, what in
      let screen = try await open("A", tint: nil, page: page, on: host, hasHeader: false)
      let first = barTint(screen)
      try await push("B", tint: "#ff0000", on: screen)
      XCTAssertNil(screen.root.window, "calibration: the first page left the window: \(what)")
      XCTAssertEqual(barTint(screen), Self.red, "B: \(what)")
      await pop(on: screen)
      XCTAssertEqual(barTint(screen), first, "back on A: \(what)")
      screen.root.restoreNavigationChrome() // A host does this when it closes the first page.
      screen.nav.popViewController(animated: false)
      await settle(screen)
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "the host's list: \(what)")
      screen.close()
    }
  }

  /// The host's bar goes back to the host also when the first page never comes to the front again, and when it is taken
  /// off the screen while it is in front.
  func testTheHostGetsItsBarBackWhenTheLastPageGoes() async throws {
    try await forEachCase { host, page, what in
      let left = try await open("A", tint: nil, page: page, on: host, hasHeader: false)
      try await push("B", tint: "#ff0000", on: left)
      left.nav.popToRootViewController(animated: false)
      await settle(left)
      XCTAssertEqual(barTint(left), hostsTint(host, on: left), "both pages closed: \(what)")
      left.close()

      let removed = try await open("A", tint: nil, page: page, on: host, hasHeader: false)
      removed.root.removeFromSuperview()
      await settle(removed)
      XCTAssertEqual(barTint(removed), hostsTint(host, on: removed), "the root removed: \(what)")
      removed.close()
    }
  }

  /// The host closes our screen from a deeper page: the root is gone before that page leaves the screen.
  func testTheHostGetsItsBarBackWhenTheRootIsRemovedUnderAPushedPage() async throws {
    let ways: [(String, (Screen) -> Void)] = [
      ("removed, then popped", { $0.root.removeFromSuperview(); $0.nav.popToRootViewController(animated: false) }),
      ("removed, then the host's own list of screens", {
        $0.root.removeFromSuperview()
        $0.nav.setViewControllers(Array($0.nav.viewControllers.prefix(1)), animated: false)
      }),
      ("removed and destroyed, then popped", {
        $0.root.removeFromSuperview()
        $0.root.destroy()
        $0.nav.popToRootViewController(animated: false)
      }),
      ("removed, then back on the controller it was in", {
        $0.root.removeFromSuperview()
        $0.nav.popViewController(animated: false)
      }),
    ]
    try await forEachCase { host, page, what in
      for hasHeader in [true, false] {
        for (way, close) in ways {
          let what = "\(way), a first page with a header: \(hasHeader), \(what)"
          let screen = try await open("A", tint: "#ff0000", page: page, on: host, hasHeader: hasHeader)
          try await push("B", tint: "#0000ff", on: screen)
          XCTAssertEqual(barTint(screen), Self.blue, "calibration: \(what)")
          close(screen)
          XCTAssertFalse(screen.nav.topViewController is BakePageController, "calibration: \(what)")
          screen.window.layoutIfNeeded()
          XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "in the first frame: \(what)")
          await drainMainQueue()
          await drainMainQueue()
          XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "a moment later: \(what)")
          screen.close()
        }
      }
    }
  }

  /// The host ends the first page and leaves its view where it is: nothing of that page may come back to the bar.
  /// A guard: it was green when it was written, and no repair was made for it.
  func testADestroyedRootInItsControllerPutsNoTintOnTheBar() async throws {
    try await forEachCase { host, page, what in
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      try await push("B", tint: "#0000ff", on: screen)
      screen.root.destroy()
      XCTAssertTrue(screen.root.superview === screen.vc.view, "calibration: \(what)")
      screen.nav.popViewController(animated: false)
      XCTAssertTrue(screen.nav.topViewController === screen.vc, "calibration: \(what)")
      screen.window.layoutIfNeeded()
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "in the first frame: \(what)")
      await drainMainQueue()
      await drainMainQueue()
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), "a moment later: \(what)")
      screen.close()
    }
  }

  /// The page under the one that leaves is not always the one that was there when it came. No commit runs between the
  /// pop and the first look: this is what the user sees in the first frame.
  func testAPopShowsTheTintOfThePageBelowAtOnce() async throws {
    try await forEachCase { host, page, what in
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      try await push("B", tint: "#0000ff", on: screen)
      try await push("C", tint: nil, replacing: true, on: screen)
      screen.nav.popViewController(animated: false)
      screen.window.layoutIfNeeded() // UIKit starts the pop here, before it draws.
      XCTAssertNotNil(screen.root.window, "calibration: A is on the screen again: \(what)")
      XCTAssertEqual(barTint(screen), Self.red, "A after C took B's place: \(what)")
      screen.close()
    }
  }

  /// The bar takes the color of the page below as soon as the finger moves, and has to give it up again.
  func testASwipeBackThatIsGivenUp() async throws {
    try await forEachCase { host, page, what in
      for tint in [nil, "#0000ff"] {
        let what = "B with \(tint ?? "no tint"): \(what)"
        let screen = try await open("A", tint: "#ff0000", page: page, on: host)
        try await push("B", tint: tint, on: screen)
        let front = screen.nav.topViewController
        let before = try look("B", on: screen)
        XCTAssertNotEqual(before.bar, Self.red, "calibration: \(what)")

        let swipe = Swipe()
        let delegate = screen.nav.delegate
        screen.nav.delegate = swipe
        XCTAssertNotNil(screen.nav.popViewController(animated: true))
        for step in 1...4 {
          swipe.update(CGFloat(step) / 10)
          try await Task.sleep(nanoseconds: 30_000_000)
        }
        XCTAssertNotNil(screen.nav.transitionCoordinator, "calibration: the swipe goes on: \(what)")
        XCTAssertEqual(barTint(screen), Self.red, "during the swipe: \(what)")
        swipe.cancel()
        for _ in 0..<100 where screen.nav.transitionCoordinator != nil { try await Task.sleep(nanoseconds: 20_000_000) }
        screen.nav.delegate = delegate

        XCTAssertTrue(screen.nav.topViewController === front, "calibration: the swipe was given up: \(what)")
        XCTAssertEqual(barTint(screen), before.bar, "after the swipe: \(what)")
        await settle(screen)
        XCTAssertEqual(try look("B", on: screen), before, "after the next commit: \(what)")
        await pop(on: screen)
        XCTAssertEqual(barTint(screen), Self.red, "back on A: \(what)")
        screen.close()
      }
    }
  }

  /// The user leaves all pages at once: the host's list gets its own bar back.
  func testTheHostsTintComesBackOnItsOwnScreen() async throws {
    try await forEachCase { host, page, what in
      let screen = try await open("A", tint: "#ff0000", page: page, on: host)
      try await push("B", tint: "#0000ff", on: screen)
      screen.nav.popToRootViewController(animated: false)
      await settle(screen)
      XCTAssertEqual(screen.nav.topViewController?.navigationItem.title, "List", "calibration: \(what)")
      XCTAssertEqual(barTint(screen), hostsTint(host, on: screen), what)
      screen.close()
    }
  }
}
#endif
