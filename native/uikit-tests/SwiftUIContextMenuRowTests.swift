#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `<ContextMenu.Trigger><BakeView><Pressable>` in the rows of a `List`: a long press opens the menu, and a tap keeps
/// its own meaning. Each row takes its press itself, and it stays the press of the right row when the list uses the
/// cell again. The root is smaller than the window and not at its corner.
///
/// Whether UIKit gives a real touch to the tap, to the menu or to a swipe is not decided here: this process has no
/// `UIApplication`, so no touch goes through UIKit's gestures.
@MainActor
final class SwiftUIContextMenuRowTests: XCTestCase {
  private struct NotInAHost: Error {
    let row: Int
    let path: [String]
  }

  private static let rowHeight: CGFloat = 64
  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window.isHidden = true
    window = nil
  }

  /// A line of text that names what was pressed, and a list of 60 rows with 12 slots. As the renderers do, a slot has
  /// one `Host`, and the content of its `BakeView` stands in a portal outside of the list.
  private func show() async throws -> BakeCollectionList {
    root = BakeNativeRootView(frame: CGRect(x: 24, y: 100, width: 280, height: 460))
    try XCTUnwrap(window.rootViewController).view.addSubview(root)
    let page = """
      var VIEW = 0, TEXT = 1, LIST = 4, SWIFTUI = 5, PRESS = 1;
      var rowOf = [], pressSlot = {}, hostSlot = {}, heard = [], hosts = [], labels = [];
      function node(parent, style, made) {
        made = made === undefined ? __bn.create(VIEW) : made;
        __bn.attr(made, "style", style);
        if (parent !== null) __bn.insert(parent, made, null);
        return made;
      }
      var line = __bn.create(TEXT);
      __bn.insert(__bn.root(), line, null);
      var portals = node(__bn.root(), "position: absolute; top: 0; left: 0; width: 100%; height: 0; overflow: hidden");
      __bn.customPayload(portals, "bake-portal-root");
      var list = __bn.create(LIST);
      __bn.attr(list, "style", "width: 260px; height: 320px; flex-shrink: 0");
      __bn.style(list, 110, 60, 0);
      __bn.style(list, 111, \(Int(Self.rowHeight)), 0);
      __bn.handlers(list, 2);

      // `<Host><ContextMenu><ContextMenu.Trigger><BakeView/></…><ContextMenu.Items><Button/></…></…></Host>`
      function menu(slot) {
        var id = 100 * (slot + 1);
        function el(at, kind, props, children) {
          return { id: id + at, kind: kind, props: props, text: "", children: children };
        }
        __bn.customPayload(hosts[slot], JSON.stringify(el(0, "host", {}, [
          el(1, "contextmenu", {}, [
            el(2, "contextmenutrigger", {}, [el(3, "bakeview", {}, [])]),
            el(4, "contextmenuitems", {}, [el(5, "button", { label: "Mute " + rowOf[slot] }, [])])
          ])
        ])));
        __bn.text(labels[slot], "Row " + rowOf[slot]);
      }
      for (var i = 0; i < 12; i++) {
        var slot = node(list, "width: 260px; height: \(Int(Self.rowHeight))px");
        var host = node(slot, "width: 260px; height: \(Int(Self.rowHeight))px", __bn.createCustom(SWIFTUI));
        var portal = node(portals, "position: absolute; top: 0; left: 0; width: 100%");
        __bn.customPayload(portal, "bake-portal:" + 100 * (i + 1) + ":" + (100 * (i + 1) + 3));
        var pressable = node(portal, "width: 260px; height: \(Int(Self.rowHeight))px");
        __bn.handlers(pressable, PRESS);
        var label = __bn.create(TEXT);
        __bn.insert(pressable, label, null);
        rowOf.push(i);
        hosts.push(host);
        labels.push(label);
        pressSlot[__bn.key(pressable)] = i;
        hostSlot[__bn.key(host)] = i;
        menu(i);
      }
      __bn.insert(__bn.root(), list, null);
      function tell(what) {
        heard.push(what);
        __bn.text(line, "heard " + heard.join(" "));
        __bn.commit();
      }
      globalThis.__bnDispatch = function (key, type, payload) {
        if (type === "press" && key in pressSlot) tell("press-" + rowOf[pressSlot[key]]);
        if (type === "swiftui" && key in hostSlot) tell("menu-" + rowOf[hostSlot[key]]);
        if (type === "bind") {
          var slot = Math.floor(payload / 16777216), row = payload - slot * 16777216;
          if (rowOf[slot] !== row) {
            rowOf[slot] = row;
            menu(slot);
            __bn.commit();
          }
        }
        return 0;
      };
      __bn.text(line, "heard");
      __bn.commit();
      """
    root.loadBundle(
      baked: nil, bundle: Data(page.utf8), initialSize: CGSize(width: 280, height: 460), deferHermes: false
    )
    await settle()
    return try XCTUnwrap(view(in: root) { $0 as? BakeCollectionList }, "SETUP: no list")
  }

  private func settle() async {
    for _ in 0..<5 {
      window.layoutIfNeeded()
      try? await Task.sleep(nanoseconds: 17_000_000)
      await drainMainQueue()
    }
    window.layoutIfNeeded()
  }

  private func view<Found: UIView>(in top: UIView, _ match: (UIView) -> Found?) -> Found? {
    if let found = match(top) { return found }
    for child in top.subviews {
      if let found = view(in: child, match) { return found }
    }
    return nil
  }

  private func heard() throws -> [String] {
    let nodes = try XCTUnwrap(root.e2eLayoutDump()?["nodes"] as? [[String: Any]])
    let line = try XCTUnwrap(nodes.compactMap { $0["text"] as? String }.first { $0.hasPrefix("heard") }, "no line")
    return line.split(separator: " ").dropFirst().map(String.init)
  }

  /// The row that a finger finds: from the view it hits up to the first one with a press, and the `Host` around both.
  private func touch(
    row: Int, in list: BakeCollectionList
  ) throws -> (press: BakeNativeTapGesture, host: BakeSwiftUIHostView) {
    let middle = CGPoint(x: list.bounds.midX, y: (CGFloat(row) + 0.5) * Self.rowHeight)
    XCTAssertTrue(list.bounds.contains(middle), "SETUP: row \(row) is in view")
    let hit = window.hitTest(list.convert(middle, to: window), with: nil)
    var press: BakeNativeTapGesture?
    var path: [String] = []
    var at = hit
    while let view = at, view !== list {
      path.append("\(type(of: view))")
      press = press ?? (view.gestureRecognizers ?? []).lazy.compactMap { $0 as? BakeNativeTapGesture }.first
      if let host = view as? BakeSwiftUIHostView {
        return (try XCTUnwrap(press, "row \(row): no press inside the menu's trigger: \(path)"), host)
      }
      at = view.superview
    }
    throw NotInAHost(row: row, path: path)
  }

  /// The label of the one item in the menu of `host`, and its id.
  private func item(of host: BakeSwiftUIHostView) throws -> SUINode {
    let menu = try XCTUnwrap(host.model.root.children.first)
    XCTAssertEqual(menu.kind, "contextmenu", "SETUP")
    return try XCTUnwrap(SUIContextMenuSlots.extract(from: menu).items.first)
  }

  /// A tap on `row` presses it, and its menu is the menu of that row.
  private func check(_ rows: [Int], in list: BakeCollectionList) async throws {
    for row in rows {
      let before = try heard()
      let found = try touch(row: row, in: list)
      found.press.invoke()
      await settle()
      XCTAssertEqual(try heard(), before + ["press-\(row)"])
      let item = try item(of: found.host)
      XCTAssertEqual(item.string("label"), "Mute \(row)")
      found.host.model.send(item.id, "click", [:])
      await settle()
      XCTAssertEqual(try heard(), before + ["press-\(row)", "menu-\(row)"])
    }
  }

  func testATapOnARowWithAContextMenuReachesThePressOfTheApp() async throws {
    let list = try await show()
    XCTAssertEqual(try heard(), [], "SETUP")
    try await check([0, 1, 2, 3], in: list)
  }

  func testTheTapAndTheMenuBelongToTheNewRowWhenTheListUsesACellAgain() async throws {
    let list = try await show()
    var seen: [ObjectIdentifier: Set<Int>] = [:]
    for first in [0, 20, 41, 3] {
      list.setContentOffset(CGPoint(x: 0, y: CGFloat(first) * Self.rowHeight), animated: false)
      await settle()
      let rows = Array(first..<first + 4)
      for row in rows { seen[ObjectIdentifier(try touch(row: row, in: list).host), default: []].insert(row) }
      try await check(rows, in: list)
    }
    XCTAssertTrue(seen.values.contains { $0.count > 1 }, "SETUP: no Host was used for a second row")
  }
}
#endif
