#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// The `<TabBar>` that shows sits at the bottom of the root, wherever it stands in the page, and each tab has a name.
/// The root is smaller than the window and offset in it.
@MainActor
final class TabBarTests: XCTestCase {
  /// A swipe in one of its states, because UIKit does not drive a recognizer without a finger.
  private final class Swipe: UIPanGestureRecognizer {
    var now: UIGestureRecognizer.State = .began
    override var state: UIGestureRecognizer.State {
      get { now }
      set { now = newValue }
    }
    override func translation(in view: UIView?) -> CGPoint { CGPoint(x: 200, y: 0) }
    override func velocity(in view: UIView?) -> CGPoint { .zero }
  }

  @MainActor private final class Stage {
    let window: UIWindow
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 180, width: 300, height: 400))
    let nav: UINavigationController?
    private var errors: [String] = []

    /// `bar <id> <depth> <payload>` puts a bar under `depth` views, `set <id> <payload>` changes it. `both` sets two bars
    /// in one commit, `remove <id>` takes one away. `displayed <id> <yes>` shows or hides the outermost view over a bar, and
    /// more pairs of `set` can follow in the same commit.
    /// With `stack` the host's own navigation controller shows the pages, and `page <id> <payload> <room>` pushes one with a
    /// bar. Its content has the padding of the docs with `room`. `paint <id> <class>` makes a page `dark` or takes that away. The root `fills` the screen or is smaller and offset in it.
    init(stack: Bool = false, fills: Bool = false, edgeToEdge: Bool = false) {
      window = UIWindow(frame: fills ? UIScreen.main.bounds : CGRect(x: 0, y: 0, width: 390, height: 844))
      root.ignoresSafeArea = edgeToEdge
      let owner = UIViewController()
      owner.view.addSubview(root)
      nav = stack ? UINavigationController(rootViewController: owner) : nil
      window.rootViewController = nav ?? owner
      if fills {
        root.frame = window.bounds
        root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      }
      if stack { root.installScreenStack(in: owner) }
      window.isHidden = false
      window.layoutIfNeeded()
      root.onJsLog = { [weak self] level, message in if level >= 2 { self?.errors.append(message) } }
      let js = """
        const pages = {}, bars = {}, parents = {}, outer = {}, holders = {};
        __bn.stylesheet(`.stack { position: relative; width: 100%; height: 100vh }
          .page { position: absolute; top: 0; left: 0; width: 100%; height: 100%; overflow: auto }
          .body { flex-shrink: 0 } .room { padding-bottom: calc(50px + env(safe-area-inset-bottom)) }
          .tall { flex-shrink: 0; width: 100px; height: 2000px }
          .light { background-color: #ffffff } .dark { background-color: #101010 }`);
        const set = ([id, payload]) => __bn.customPayload(bars[id], JSON.stringify(payload));
        globalThis.__bakeHostEvent = (name, json) => {
          if (name === "BakeNativeScreen.popped") {
            __bn.remove(__bn.root(), holders[json]);
            __bn.commit();
          }
          if (!["bar", "page", "set", "both", "displayed", "remove", "paint"].includes(name)) return;
          const args = JSON.parse(json);
          if (name === "bar") {
            const [id, depth, payload] = args;
            let parent = __bn.root();
            for (let i = 0; i < depth; i++) {
              const view = __bn.create(0);
              __bn.style(view, 3, 200, 0);
              __bn.style(view, 4, 200, 0);
              __bn.insert(parent, view, null);
              parent = view;
              outer[id] ??= view;
            }
            bars[id] = __bn.createCustom(9);
            set([id, payload]);
            __bn.insert((parents[id] = parent), bars[id], null);
          } else if (name === "page") {
            const [id, payload, room] = args;
            __bn.invokeModule("BakeNativeScreen", "push", [id, "slideFromRight", {}]);
            const [holder, page, body, tall] = [__bn.create(0), __bn.create(0), __bn.create(0), __bn.create(0)];
            __bn.attr(holder, "class", "stack");
            __bn.attr(page, "class", "page");
            __bn.attr(page, "id", id);
            __bn.attr(body, "class", room ? "body room" : "body");
            __bn.attr(tall, "class", "tall");
            __bn.attr(tall, "id", id + "-tall");
            bars[id] = __bn.createCustom(9);
            set([id, payload]);
            __bn.insert(body, tall, null);
            __bn.insert(page, body, null);
            __bn.insert((pages[id] = parents[id] = page), bars[id], null);
            __bn.insert(holder, page, null);
            __bn.insert(__bn.root(), (holders[id] = holder), null);
          } else if (name === "paint") __bn.attr(pages[args[0]], "class", "page " + args[1]);
          else if (name === "set") set(args);
          else if (name === "both") args.forEach(set);
          else if (name === "displayed") {
            const [id, yes, ...sets] = args;
            __bn.style(outer[id], 0, yes ? 0 : 3, 0);
            sets.forEach(set);
          } else __bn.remove(parents[args[0]], bars[args[0]]);
          __bn.commit();
        };
      """
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
      settle()
    }

    /// A commit of JavaScript puts the bar at its place in the next turn of the main queue.
    func settle() {
      var turned = false
      DispatchQueue.main.async { turned = true }
      let end = Date().addingTimeInterval(5)
      while !turned && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
      root.layoutIfNeeded()
      XCTAssertTrue(turned, "SETUP: the main queue does not run")
      XCTAssertEqual(errors, [], "SETUP: the script")
    }

    static func payload(_ first: String, labeled: Bool = true, hidden: Bool = false, disabled: Bool = false) -> [String: Any] {
      [
        "selected": first.lowercased(), "labeled": labeled, "hidden": hidden,
        "items": [
          ["id": first.lowercased(), "title": first, "systemImage": "house", "disabled": disabled],
          ["id": "inbox", "title": "Inbox", "systemImage": "tray", "disabled": disabled],
        ],
      ]
    }

    func send(_ name: String, _ args: [Any]) throws {
      let before = bars(in: root)
      root.sendEvent(name, payload: String(decoding: try JSONSerialization.data(withJSONObject: args), as: UTF8.self))
      settle()
      if name == "bar" { XCTAssertEqual(bars(in: root), before + 1, "SETUP: the bar has no view") }
    }
    private func bars(in view: UIView) -> Int { (view is BakeTabBarView ? 1 : 0) + view.subviews.map(bars).reduce(0, +) }

    /// The bars that the user can see at the bottom of the root, by the name of their first tab.
    var shown: [String] {
      let bottom = CGRect(x: 0, y: 350 - root.safeAreaInsets.bottom, width: 300, height: 50 + root.safeAreaInsets.bottom)
      return root.subviews.compactMap { $0 as? BakeTabBarView }.filter { !$0.isHidden && $0.frame == bottom }
        .compactMap { items(of: $0).first?.title }
    }
    /// The view of the top page, when that page is there and nothing moves.
    func page(_ pages: Int) throws -> UIView {
      let end = Date().addingTimeInterval(5)
      repeat { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
      while Date() < end && (nav?.viewControllers.count != pages || nav?.transitionCoordinator != nil)
      window.layoutIfNeeded()
      settle()
      XCTAssertEqual(nav?.viewControllers.count, pages, "SETUP: the pages")
      return try XCTUnwrap(nav?.topViewController?.view)
    }
    /// Drags the top page away and lets it go there, or puts it back.
    func swipe(finish: Bool) throws {
      let driver = try XCTUnwrap(nav?.view.gestureRecognizers?.lazy.compactMap { $0 as? BakeScreenInteractivePop }.first)
      let finger = Swipe()
      driver.handleEdgePan(finger)
      RunLoop.main.run(until: Date().addingTimeInterval(0.1))
      finger.now = .changed
      driver.handleEdgePan(finger)
      XCTAssertEqual(nav?.transitionCoordinator?.isInteractive, true, "SETUP: nothing is dragged")
      finger.now = finish ? .ended : .cancelled
      driver.handleEdgePan(finger)
    }
    /// How far the content of the top page ends above its lower edge, and how much of that edge the bar covers.
    func space(in page: UIView) throws -> (left: CGFloat, covered: CGFloat) {
      let all = views(in: page)
      let content = try XCTUnwrap(all.lazy.compactMap { $0 as? BakeScrollView }.first, "SETUP: the page does not scroll")
      let bar = all.lazy.compactMap { $0 as? BakeTabBarView }.first { !$0.isHidden }
      let bottom = try XCTUnwrap(content.superview).convert(content.frame, to: page).maxY
      let top = bar.map { $0.convert($0.bounds, to: page).minY } ?? .infinity
      return (content.adjustedContentInset.bottom, max(0, bottom - top))
    }
    /// How far the last view of the page is above the bar when the page is scrolled to its end.
    func gapAtTheEnd(of id: String, in page: UIView) throws -> CGFloat {
      let content = try XCTUnwrap(views(in: page).lazy.compactMap { $0 as? BakeScrollView }.first, "SETUP: the page does not scroll")
      let tall = try XCTUnwrap(root.transitionSource(id: id + "-tall"), "SETUP: the content")
      let end = content.contentSize.height + content.adjustedContentInset.bottom - content.bounds.height
      XCTAssertGreaterThan(end, 500, "SETUP: the content is not longer than the page")
      content.contentOffset.y = end
      let bar = try XCTUnwrap(views(in: page).lazy.compactMap { $0 as? BakeTabBarView }.first)
      return bar.convert(bar.bounds, to: page).minY - tall.convert(tall.bounds, to: page).maxY
    }
    private func views(in view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }

    /// The first tab of the bar that a finger at the bottom of the root meets.
    var pressed: String? { pressed(at: root) }
    func pressed(at place: UIView) -> String? {
      let bottom = CGPoint(x: 75, y: place.bounds.height - place.safeAreaInsets.bottom - 25)
      var view = window.hitTest(place.convert(bottom, to: window), with: nil)
      while let at = view, !(at is BakeTabBarView) { view = at.superview }
      return items(of: view as? BakeTabBarView).first?.title
    }
    var bar: BakeTabBarView? { root.subviews.lazy.compactMap { $0 as? BakeTabBarView }.first }
    func items(of bar: BakeTabBarView?) -> [UITabBarItem] {
      (bar?.subviews.first as? UITabBar)?.items ?? []
    }
    /// The mode the bar of a page is drawn in.
    func style(in page: UIView) throws -> UIUserInterfaceStyle {
      let bar = try XCTUnwrap(views(in: page).lazy.compactMap { $0 as? BakeTabBarView }.first, "SETUP: no bar")
      return try XCTUnwrap(bar.subviews.first as? UITabBar).traitCollection.userInterfaceStyle
    }
    /// The names for VoiceOver: a tab without one of its own has its label's.
    var names: [String?] { items(of: bar).map { $0.accessibilityLabel ?? $0.title } }
    func close() {
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  func testABarSitsAtTheBottomOfTheRootAtEachDepth() throws {
    for depth in [0, 3, 8, 20] {
      let stage = Stage()
      defer { stage.close() }
      try stage.send("bar", ["a", depth, Stage.payload("Home")])
      XCTAssertEqual(stage.shown, ["Home"], "under \(depth) views")
      XCTAssertGreaterThanOrEqual(stage.root.tabBarBottomInset, 50, "under \(depth) views: the page runs below the bar")
    }
  }

  func testAHiddenBarDoesNotHideAnother() throws {
    for hiddenFirst in [true, false] {
      let stage = Stage()
      defer { stage.close() }
      try stage.send("bar", ["a", 1, Stage.payload("Home", hidden: hiddenFirst)])
      try stage.send("bar", ["b", 1, Stage.payload("Search", hidden: !hiddenFirst)])
      XCTAssertEqual(stage.shown, [hiddenFirst ? "Search" : "Home"], "the hidden one first: \(hiddenFirst)")
    }
  }

  func testTheOtherBarComesInTheSameCommit() throws {
    let stage = Stage()
    defer { stage.close() }
    try stage.send("bar", ["a", 1, Stage.payload("Home")])
    try stage.send("bar", ["b", 1, Stage.payload("Search", hidden: true)])
    XCTAssertEqual(stage.pressed, "Home", "a finger meets another view")
    for (show, hide, name) in [("b", "a", "Search"), ("a", "b", "Home"), ("b", "a", "Search")] {
      let other = name == "Home" ? "Search" : "Home"
      try stage.send("both", [[hide, Stage.payload(other, hidden: true)], [show, Stage.payload(name)]])
      XCTAssertEqual(stage.shown, [name])
      XCTAssertEqual(stage.pressed, name, "a finger meets another view")
    }
    try stage.send("both", [["a", Stage.payload("Home", hidden: true)], ["b", Stage.payload("Search", hidden: true)]])
    XCTAssertEqual(stage.shown, [])
    XCTAssertEqual(stage.root.tabBarBottomInset, 0, "no bar takes no space")
  }

  /// The bar is in the root, not in the view over it any more. The core takes it out with that view.
  func testABarLeavesWithAViewThatIsNotDisplayed() throws {
    for depth in [1, 6] {
      let stage = Stage()
      defer { stage.close() }
      try stage.send("bar", ["a", depth, Stage.payload("Home")])
      try stage.send("bar", ["b", 1, Stage.payload("Search", hidden: true)])
      try stage.send("displayed", ["a", false])
      XCTAssertEqual(stage.shown, [], "under \(depth) views")
      XCTAssertEqual(stage.root.tabBarBottomInset, 0, "under \(depth) views: no bar takes no space")
      try stage.send("displayed", ["a", true])
      XCTAssertEqual(stage.shown, ["Home"], "under \(depth) views: back")
      XCTAssertEqual(stage.pressed, "Home", "under \(depth) views: back")
      try stage.send("displayed", ["a", false, ["b", Stage.payload("Search")]])
      XCTAssertEqual(stage.shown, ["Search"], "under \(depth) views: the other one in the same commit")
      XCTAssertEqual(stage.pressed, "Search", "under \(depth) views: the other one in the same commit")
    }
  }

  func testAnotherBarComesWhenTheShownOneIsRemoved() throws {
    let stage = Stage()
    defer { stage.close() }
    try stage.send("bar", ["a", 1, Stage.payload("Home")])
    try stage.send("bar", ["b", 6, Stage.payload("Search", hidden: true)])
    try stage.send("remove", ["a"])
    XCTAssertEqual(stage.shown, [])
    try stage.send("set", ["b", Stage.payload("Search")])
    XCTAssertEqual(stage.shown, ["Search"])
  }

  /// The host's navigation controller takes the page out of the root, and the page covers the root and its bar.
  func testABarInAPageOfTheHostSitsAtTheBottomOfThePage() throws {
    for fills in [false, true] {
      let stage = Stage(stack: true, fills: fills)
      defer { stage.close() }
      try stage.send("page", ["note", Stage.payload("Note")])
      let page = try stage.page(2)
      XCTAssertFalse(stage.root.isDescendant(of: page), "SETUP: the page is in the root")
      XCTAssertEqual(stage.pressed(at: page), "Note", "fills: \(fills)")
      let space = try stage.space(in: page)
      XCTAssertEqual(space.covered > 0, fills, "SETUP: the page of a small root ends above the bar")
      XCTAssertEqual(space.left, space.covered, accuracy: 0.5, "fills: \(fills)")
      if fills { XCTAssertEqual(try stage.gapAtTheEnd(of: "note", in: page), 0, accuracy: 0.5) }
      XCTAssertEqual(stage.root.tabBarBottomInset, 0, "the bar of a page takes space from the root, fills: \(fills)")
    }
  }

  func testEachPageOfTheHostAndTheRootKeepTheirOwnBar() throws {
    for fills in [false, true] {
      let stage = Stage(stack: true, fills: fills)
      defer { stage.close() }
      try stage.send("bar", ["a", 1, Stage.payload("Home")])
      let first = try stage.page(1)
      let space = stage.root.tabBarBottomInset
      XCTAssertEqual(stage.pressed, "Home", "SETUP")
      try stage.send("page", ["note", Stage.payload("Note")])
      let note = try stage.page(2)
      XCTAssertEqual(stage.pressed(at: note), "Note", "fills: \(fills)")
      try stage.send("page", ["photo", Stage.payload("Photo")])
      XCTAssertEqual(stage.pressed(at: try stage.page(3)), "Photo", "fills: \(fills)")

      try stage.swipe(finish: true)
      XCTAssertTrue(try stage.page(2) === note, "SETUP")
      XCTAssertEqual(stage.pressed(at: note), "Note", "after a swipe, fills: \(fills)")
      try stage.swipe(finish: true)
      XCTAssertTrue(try stage.page(1) === first, "SETUP")
      XCTAssertEqual(stage.pressed, "Home", "after a swipe, fills: \(fills)")
      XCTAssertEqual(stage.root.tabBarBottomInset, space, "after a swipe, fills: \(fills)")
    }
  }

  /// The names of the tabs stay readable: the bar looks like the page it is in, or like its own background.
  func testABarInAPageOfTheHostFollowsThatPage() throws {
    for system in [UIUserInterfaceStyle.light, .dark] {
      let stage = Stage(stack: true)
      defer { stage.close() }
      stage.window.overrideUserInterfaceStyle = system
      try stage.send("page", ["note", Stage.payload("Note")])
      let note = try stage.page(2)
      for color in ["dark", "light", "dark"] {
        try stage.send("paint", ["note", color])
        XCTAssertEqual(try stage.style(in: note), color == "dark" ? .dark : .light, "\(color) page, system \(system.rawValue)")
      }
      try stage.send("set", ["note", Stage.payload("Note").merging(["backgroundColor": "#ffffff"]) { $1 }])
      XCTAssertEqual(try stage.style(in: note), .light, "a white bar over a dark page, system \(system.rawValue)")
      try stage.send("page", ["photo", Stage.payload("Photo")])
      XCTAssertEqual(try stage.style(in: try stage.page(3)), .light, "the page over a dark one, system \(system.rawValue)")
    }
  }

  func testABarAndItsSpaceStayWhenASwipeStopsHalfWay() throws {
    let stage = Stage(stack: true, fills: true)
    defer { stage.close() }
    try stage.send("page", ["note", Stage.payload("Note")])
    let page = try stage.page(2)
    let space = try stage.space(in: page).left
    XCTAssertGreaterThanOrEqual(space, 50)
    try stage.swipe(finish: false)
    XCTAssertTrue(try stage.page(2) === page, "SETUP: the page is gone")
    XCTAssertEqual(stage.pressed(at: page), "Note")
    XCTAssertEqual(try stage.space(in: page).left, space, accuracy: 0.5)
  }

  /// An app that draws edge to edge makes the room itself, as for the bar of its root. The docs name this padding.
  func testAnEdgeToEdgePageMakesTheRoomForItsBarItself() throws {
    for room in [false, true] {
      let stage = Stage(stack: true, fills: true, edgeToEdge: true)
      defer { stage.close() }
      try stage.send("page", ["note", Stage.payload("Note"), room])
      let page = try stage.page(2)
      XCTAssertGreaterThan(page.safeAreaInsets.bottom, 0, "SETUP: no home indicator")
      XCTAssertEqual(stage.pressed(at: page), "Note", "room: \(room)")
      let space = try stage.space(in: page)
      XCTAssertEqual(space.left, 0, "room: \(room)")
      XCTAssertEqual(space.covered, 50 + page.safeAreaInsets.bottom, accuracy: 0.5, "room: \(room)")
      XCTAssertEqual(try stage.gapAtTheEnd(of: "note", in: page), room ? 0 : -space.covered, accuracy: 0.5, "room: \(room)")
    }
  }

  func testTheSpaceGoesWithTheBarOfAnOpenPage() throws {
    for change in ["remove", "set"] {
      let stage = Stage(stack: true, fills: true)
      defer { stage.close() }
      try stage.send("page", ["note", Stage.payload("Note")])
      let page = try stage.page(2)
      XCTAssertGreaterThanOrEqual(try stage.space(in: page).left, 50, change)
      try stage.send(change, ["note", Stage.payload("Note", hidden: true)])
      XCTAssertNil(stage.pressed(at: page), change)
      XCTAssertEqual(try stage.space(in: page).left, 0, change)
    }
  }

  func testEachTabHasItsNameWithAndWithoutALabel() throws {
    let stage = Stage()
    defer { stage.close() }
    try stage.send("bar", ["a", 0, Stage.payload("Home", labeled: false)])
    XCTAssertEqual(stage.items(of: stage.bar).map(\.title), [nil, nil], "SETUP: a label shows")
    XCTAssertEqual(stage.names, ["Home", "Inbox"], "without labels")
    try stage.send("set", ["a", Stage.payload("Start", labeled: false)])
    XCTAssertEqual(stage.names, ["Start", "Inbox"], "after a change")
    try stage.send("set", ["a", Stage.payload("Start")])
    XCTAssertEqual(stage.items(of: stage.bar).map(\.title), ["Start", "Inbox"])
    XCTAssertEqual(stage.names, ["Start", "Inbox"], "with labels")
  }

  func testADisabledTabIsDimmedAndSelectsNothing() throws {
    let stage = Stage()
    defer { stage.close() }
    try stage.send("bar", ["a", 0, Stage.payload("Home")])
    let bar = try XCTUnwrap(stage.bar)
    let native = try XCTUnwrap(bar.subviews.first as? UITabBar)
    let items = stage.items(of: bar)
    var picked: [String] = []
    bar.onTabSelect = { picked.append($0) }
    XCTAssertEqual(items.map(\.isEnabled), [true, true])
    bar.tabBar(native, didSelect: items[1])
    XCTAssertEqual(picked, ["inbox"], "SETUP: a press selects")

    try stage.send("set", ["a", Stage.payload("Home", disabled: true)])
    XCTAssertTrue(stage.items(of: bar)[0] === items[0], "SETUP: the items are new")
    XCTAssertEqual(items.map(\.isEnabled), [false, false])
    XCTAssertTrue(native.selectedItem === items[0], "the selected tab lost its place")
    bar.tabBar(native, didSelect: items[1])
    XCTAssertEqual(picked, ["inbox"], "a disabled tab selects")

    try stage.send("set", ["a", Stage.payload("Home")])
    XCTAssertEqual(items.map(\.isEnabled), [true, true], "enabled again")
  }
}
#endif
