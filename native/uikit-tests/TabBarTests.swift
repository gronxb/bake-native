#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// The `<TabBar>` that shows sits at the bottom of the root, wherever it stands in the page, and each tab has a name.
/// The root is smaller than the window and offset in it.
@MainActor
final class TabBarTests: XCTestCase {
  @MainActor private final class Stage {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 180, width: 300, height: 400))
    private var errors: [String] = []

    /// `bar <id> <depth> <payload>` puts a bar under `depth` views, `set <id> <payload>` changes it. `both` sets two bars
    /// in one commit, `remove <id>` takes one away. `displayed <id> <yes>` shows or hides the outermost view over a bar, and
    /// more pairs of `set` can follow in the same commit.
    init() {
      let owner = UIViewController()
      owner.view.addSubview(root)
      window.rootViewController = owner
      window.isHidden = false
      window.layoutIfNeeded()
      root.onJsLog = { [weak self] level, message in if level >= 2 { self?.errors.append(message) } }
      let js = """
        const bars = {}, parents = {}, outer = {};
        const set = ([id, payload]) => __bn.customPayload(bars[id], JSON.stringify(payload));
        globalThis.__bakeHostEvent = (name, json) => {
          if (!["bar", "set", "both", "displayed", "remove"].includes(name)) return;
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
          } else if (name === "set") set(args);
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
    /// The first tab of the bar that a finger at the bottom of the root meets.
    var pressed: String? {
      var view = window.hitTest(root.convert(CGPoint(x: 75, y: 375 - root.safeAreaInsets.bottom), to: window), with: nil)
      while let at = view, !(at is BakeTabBarView) { view = at.superview }
      return items(of: view as? BakeTabBarView).first?.title
    }
    var bar: BakeTabBarView? { root.subviews.lazy.compactMap { $0 as? BakeTabBarView }.first }
    func items(of bar: BakeTabBarView?) -> [UITabBarItem] {
      (bar?.subviews.first as? UITabBar)?.items ?? []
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
