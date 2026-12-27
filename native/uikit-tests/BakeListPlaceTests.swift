import CoreGraphics
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit
#endif

/// `docs/design/list-place/cases.json`: what Chromium does when rows come or go. The core chose the row in `keep`.
final class BakeListPlaceTests: XCTestCase {
  private struct Table: Decodable {
    let viewport: CGFloat
    let cases: [Case]
  }

  private struct Case: Decodable {
    let name: String
    let start: String
    let offset: CGFloat
    let edits: [Int]
    let rows: [CGFloat]
    let added: [CGFloat]
    let changed: [String: CGFloat]
    let keep: [Int]
    let expected: CGFloat

    var rowsAfter: [CGFloat] {
      let old = rows.enumerated().map { changed["\($0.offset)"] ?? $0.element }
      var fresh = added[...]
      var next: [CGFloat] = []
      var from = 0
      for e in stride(from: 0, to: edits.count, by: 3) {
        next += old[from..<edits[e]] + fresh.prefix(edits[e + 2])
        fresh = fresh.dropFirst(edits[e + 2])
        from = edits[e] + edits[e + 1]
      }
      return next + old[from...]
    }
  }

  /// `docs/design/list-place/hold.json`.
  private struct Hold: Decodable {
    struct Case: Decodable {
      let name: String
      let edits: [Int]
      let keep: [Int]
      let holds: Bool
      let stays: [Int]
    }
    let viewport: CGFloat
    let estimate: CGFloat
    let height: CGFloat
    let rows: Int
    let upper: Int
    let cases: [Case]
  }

  private func table() throws -> Table { try decode("cases.json") }

  /// The same with rows that are 0 high.
  private func zeroTable() throws -> Table { try decode("zero.json") }

  private func decode<Value: Decodable>(_ name: String) throws -> Value {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/" + name)
    return try JSONDecoder().decode(Value.self, from: Data(contentsOf: file))
  }

  private func offset(after c: Case, viewport: CGFloat, keep: [Int]) -> CGFloat {
    let start: BakeListFlags = c.start == "inverted" ? .inverted : c.start == "end" ? .stickyToBottom : []
    let flags = start.union(.dynamicHeight)
    var list = BakeListMetrics()
    func config(_ count: Int) {
      list.syncConfig(
        itemCount: count, itemHeight: 50, horizontal: false, flags: flags, currentScrollOffset: list.scrollOffset
      )
    }
    func measure(_ rows: [CGFloat]) {
      for (row, height) in rows.enumerated() {
        list.recordMeasuredExtent(row: row, extent: height, currentScrollOffset: list.scrollOffset)
      }
    }
    list.setViewport(size: CGSize(width: 300, height: viewport), currentScrollOffset: 0)
    config(c.rows.count)
    measure(c.rows)
    list.onUserScroll(offset: c.offset)
    let next = c.rowsAfter
    if !c.edits.isEmpty {
      let rows = BakeListRows(edits: c.edits, oldRow: keep[0], newRow: keep[1])
      list.apply(rows, count: next.count, currentScrollOffset: list.scrollOffset)
    }
    config(next.count)
    measure(next)
    return list.scrollOffset
  }

  func testRowsThatGetTheirHeightAfterScrollToIndexLeaveThatRowWhereItIs() {
    for (start, rowsFirst) in [(BakeListFlags.stickyToBottom, false), (.stickyToBottom, true), (.inverted, false), (.inverted, true)] {
      var list = BakeListMetrics()
      list.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
      list.syncConfig(
        itemCount: 30, itemHeight: 50, horizontal: false, flags: start.union(.dynamicHeight), currentScrollOffset: 0
      )
      // A new message comes at the end. In an `inverted` list the end is row 0, and row 12 becomes row 13.
      let inverted = start == .inverted
      let target = inverted ? 13 : 12
      let edits = [inverted ? 0 : 30, 0, 1]
      if rowsFirst {
        list.apply(BakeListRows(edits: edits, oldRow: -2, newRow: -2), count: 31, currentScrollOffset: list.scrollOffset)
        list.onProgrammaticScroll(offset: list.scrollOffsetForIndex(target))
      } else {
        list.onProgrammaticScroll(offset: list.scrollOffsetForIndex(12))
        let row = inverted ? 12 : 15
        let rows = BakeListRows(edits: edits, oldRow: row, newRow: inverted ? row + 1 : row)
        list.apply(rows, count: 31, currentScrollOffset: list.scrollOffset)
      }
      for row in 10..<18 {
        list.recordMeasuredExtent(row: row, extent: 70, currentScrollOffset: list.scrollOffset)
      }
      // An `inverted` list holds the lower edge of the row at its own lower edge.
      let top = list.rowOrigin(at: target) - list.scrollOffset
      XCTAssertEqual(top, inverted ? 130 : 0, accuracy: 0.01, "inverted \(inverted), rows first \(rowsFirst)")
    }
  }

  /// Row 9 is cut by the upper edge, and row 10 starts at 30. A height that may change is no first one.
  func testTheHeightOfARowIsItsFirstOneUntilACommitConfirmsIt() {
    for (mayChange, expected) in [(true, CGFloat(30)), (false, 70)] {
      var list = BakeListMetrics()
      list.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
      list.syncConfig(
        itemCount: 30, itemHeight: 100, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0
      )
      list.onUserScroll(offset: 970)
      list.recordMeasuredExtent(row: 9, extent: 50, currentScrollOffset: list.scrollOffset, mayChange: mayChange)
      XCTAssertEqual(list.rowOrigin(at: 10) - list.scrollOffset, 30, accuracy: 0.01)
      list.recordMeasuredExtent(row: 9, extent: 90, currentScrollOffset: list.scrollOffset)
      XCTAssertEqual(list.rowOrigin(at: 10) - list.scrollOffset, expected, accuracy: 0.01, "may change: \(mayChange)")
      // From here on it is measured: it grows below its own top.
      let top = list.rowOrigin(at: 9) - list.scrollOffset
      list.recordMeasuredExtent(row: 9, extent: 120, currentScrollOffset: list.scrollOffset)
      XCTAssertEqual(list.rowOrigin(at: 9) - list.scrollOffset, top, accuracy: 0.01)
    }
  }

  /// Which change of the rows ends the hold after a scroll of the app.
  func testTheHoldEndsWhenRowsComeOrGoBetweenTheUpperRowAndTheKeptOne() throws {
    let hold: Hold = try decode("hold.json")
    XCTAssertEqual(hold.cases.count, 13)
    for c in hold.cases {
      var list = BakeListMetrics()
      list.setViewport(size: CGSize(width: 300, height: hold.viewport), currentScrollOffset: 0)
      func config(_ count: Int) {
        list.syncConfig(
          itemCount: count, itemHeight: hold.estimate, horizontal: false, flags: [.dynamicHeight, .stickyToBottom],
          currentScrollOffset: list.scrollOffset
        )
      }
      config(hold.rows)
      list.onProgrammaticScroll(offset: list.scrollOffsetForIndex(hold.upper))
      for row in hold.upper..<hold.upper + Int(hold.viewport / hold.estimate) {
        list.recordMeasuredExtent(row: row, extent: hold.estimate, currentScrollOffset: list.scrollOffset)
      }
      let rows = BakeListRows(edits: c.edits, oldRow: c.keep[0], newRow: c.keep[1])
      let count = rows.countAfter(hold.rows)
      list.apply(rows, count: count, currentScrollOffset: list.scrollOffset)
      config(count)
      func top(_ row: Int) -> CGFloat { list.rowOrigin(at: row) - list.scrollOffset }
      let visible = (0..<count).filter { top($0) + hold.estimate > 0 && top($0) < hold.viewport }
      for row in visible {
        list.recordMeasuredExtent(row: row, extent: hold.height, currentScrollOffset: list.scrollOffset)
      }
      XCTAssertEqual(top(c.stays[1]), c.holds ? 0 : hold.viewport - hold.height, accuracy: 0.01, c.name)
    }
  }

  func testTheListIsWhereChromiumHasIt() throws {
    let table = try table()
    let zero = try zeroTable()
    XCTAssertEqual([table.cases.count, zero.cases.count], [59, 30])
    XCTAssertEqual(table.viewport, zero.viewport, "SETUP")
    for c in table.cases + zero.cases {
      let got = offset(after: c, viewport: table.viewport, keep: c.keep)
      XCTAssertEqual(got, c.expected, accuracy: 0.01, "\(c.start): \(c.name)")
    }
  }

  func testAListThatOnlyKeepsItsOffsetFailsTheTable() throws {
    let table = try table()
    let failing = table.cases.filter { offset(after: $0, viewport: table.viewport, keep: [-1, -1]) != $0.expected }
    XCTAssertGreaterThanOrEqual(failing.count, 20)
  }

  func testValuesMoveWithTheirRows() {
    let rows = BakeListRows(edits: [1, 0, 2, 5, 2, 0], oldRow: 0, newRow: 0)
    XCTAssertEqual([0, 1, 4, 5, 6, 7].map(rows.rowAfter), [0, 3, 6, nil, nil, 7])
    XCTAssertEqual(rows.move(Array(0..<8), fill: -1, count: 8), [0, -1, -1, 1, 2, 3, 4, 7])
    XCTAssertEqual(rows.move(Array(0..<8), fill: -1, count: 10), [0, -1, -1, 1, 2, 3, 4, 7, -1, -1])
    XCTAssertEqual(rows.move(Array(0..<8), fill: -1, count: 5), [0, -1, -1, 1, 2])
    XCTAssertEqual(rows.countAfter(8), 8)
  }

#if canImport(UIKit)
  /// 40 rows of 50 in a list of 300 x 200 in a window, at `offset`. `rows` has what each slot shows.
  @MainActor
  private func makeList(at offset: CGFloat) -> (window: UIWindow, list: BakeCollectionList) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    let list = BakeCollectionList()
    list.frame = CGRect(x: 40, y: 120, width: 300, height: 200)
    window.addSubview(list)
    window.isHidden = false
    for _ in 0..<10 { list.registerSlot(UIView(), at: -1) }
    list.setListConfig(itemCount: 40, itemHeight: 50)
    list.layoutIfNeeded()
    list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
    list.layoutIfNeeded()
    return (window, list)
  }

  @MainActor
  private func addTwoRowsAtTheFront(of list: BakeCollectionList) {
    let first = Int(list.contentOffset.y / 50)
    list.applyRows(BakeListRows(edits: [0, 0, 2], oldRow: first, newRow: first + 2), count: list.metrics.itemCount + 2)
  }

  @MainActor
  private func frames(_ count: Int, _ each: () -> Void) {
    for _ in 0..<count {
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 1.0 / 60))
      each()
    }
  }

  @MainActor
  func testRowsAndOffsetChangeBeforeTheNextFrame() {
    let (window, list) = makeList(at: 225)
    defer { window.isHidden = true }
    addTwoRowsAtTheFront(of: list)
    XCTAssertEqual(list.contentOffset.y, 325)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 325)
    XCTAssertEqual(list.contentSize.height, 42 * 50)
    XCTAssertEqual(list.indexPathsForVisibleItems.map(\.item).min(), 6)
  }

  /// The offset after it stands still for 10 frames, or after 5 seconds.
  @MainActor
  private func offsetAtRest(of list: BakeCollectionList) -> CGFloat {
    var (last, still) = (list.contentOffset.y, 0)
    for _ in 0..<300 where still < 10 {
      frames(1) {}
      still = list.contentOffset.y == last ? still + 1 : 0
      last = list.contentOffset.y
    }
    return last
  }

  /// This reads the goal, right after the rows came. `place.e2e.ts` sees the scroll on the screen.
  @MainActor
  func testRowsThatComeDuringAnAnimatedScrollToIndexMoveItsGoalWithItsRow() {
    let (window, list) = makeList(at: 225)
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    XCTAssertEqual(list.programmaticScrollTarget?.y, 1000)
    let before = list.contentOffset.y
    addTwoRowsAtTheFront(of: list)
    XCTAssertEqual(list.programmaticScrollTarget?.y, 1100, "row 20 is row 22 now")
    XCTAssertEqual(list.contentOffset.y, before + 100, accuracy: 0.5, "it goes on from where it was")
  }

  /// The scrolls of the app that have a row or the end as their goal.
  @MainActor
  private func scroll(_ list: BakeCollectionList, to goal: String, animated: Bool) {
    switch goal {
    case "row 20": list.scrollToIndex(20, animated: animated)
    case "last row": list.scrollToIndex(39, animated: animated)
    default: list.scrollToEnd(animated: animated)
    }
  }

  @MainActor
  private func place(of goal: String, in list: BakeCollectionList) -> CGFloat {
    goal == "row 20" ? list.metrics.rowOrigin(at: 20) : list.metrics.maxScroll
  }

  /// The rows in view get another height while the scroll is on its way. Without that the goal stays.
  @MainActor
  func testAnAnimatedScrollGoesToItsRowAlsoWhenRowsBecomeHigherOrLower() throws {
    for goal in ["row 20", "last row", "end"] {
      for height in [70, 30, 50] {
        let (window, root) = try makeRoot(first: 50)
        defer {
          root.destroy()
          window.isHidden = true
        }
        let list = try XCTUnwrap(list(in: root))
        frames(3) {}
        scroll(list, to: goal, animated: true)
        let before = place(of: goal, in: list)
        XCTAssertEqual(try XCTUnwrap(list.programmaticScrollTarget).y, before, accuracy: 0.5, "SETUP: \(goal)")
        root.sendEvent("height \(height)")
        list.layoutIfNeeded()
        let after = place(of: goal, in: list)
        XCTAssertEqual(after > before + 0.5, height > 50, "SETUP: \(goal), \(height)")
        XCTAssertEqual(after < before - 0.5, height < 50, "SETUP: \(goal), \(height)")
        XCTAssertEqual(try XCTUnwrap(list.programmaticScrollTarget).y, after, accuracy: 0.5, "\(goal), \(height)")
      }
    }
  }

  /// The rows at the goal have the estimate until the list is there.
  @MainActor
  func testAScrollWithoutAnimationEndsAtItsRowAlsoWhenRowsAreNotAsHighAsTheEstimate() throws {
    for goal in ["row 20", "last row", "end"] {
      for estimate in [30, 80] {
        let (window, root) = try makeRoot(estimate: estimate, first: 50)
        defer {
          root.destroy()
          window.isHidden = true
        }
        let list = try XCTUnwrap(list(in: root))
        frames(3) {}
        scroll(list, to: goal, animated: false)
        let rest = offsetAtRest(of: list)
        XCTAssertEqual(rest, place(of: goal, in: list), accuracy: 0.5, "\(goal), \(estimate)")
        let row = goal == "row 20" ? 20 : 39
        XCTAssertTrue(list.indexPathsForVisibleItems.contains(IndexPath(item: row, section: 0)), "\(goal), \(estimate)")
        XCTAssertEqual(list.metrics.rowExtent(at: row), 50, accuracy: 0.5, "SETUP: the row has its own height")
      }
    }
  }

  /// JavaScript scrolls and then adds two rows in one event, so the host sees both at once.
  @MainActor
  func testRowsThatComeAfterAScrollInOneEventDoNotChangeItsRow() throws {
    for event in ["scrollThenAdd", "glideThenAdd"] {
      let (window, root) = try makeRoot()
      defer {
        root.destroy()
        window.isHidden = true
      }
      let list = try XCTUnwrap(list(in: root))
      root.sendEvent(event)
      list.layoutIfNeeded()
      XCTAssertEqual(list.metrics.itemCount, 42)
      XCTAssertEqual(offsetAtRest(of: list), list.metrics.rowOrigin(at: 22), accuracy: 0.5, event)
    }
  }

  /// Where two rows of 50 are in a list of 200, before and after a commit that adds a row at `at` and gives the list the
  /// flags `next`.
  @MainActor
  private func topsAroundNewFlags(
    from start: BakeListFlags, to next: BakeListFlags, at: Int, rows: [Int]
  ) throws -> (before: [CGFloat], after: [CGFloat]) {
    let (window, root) = try makeRoot(estimate: 100, first: 50, flags: start)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    func tops() -> [CGFloat] {
      list.layoutIfNeeded()
      let offset = offsetAtRest(of: list)
      return rows.map { (list.metrics.rowOrigin(at: $0) - offset).rounded() }
    }
    let before = tops()
    root.sendEvent("flags \(next.union(.dynamicHeight).rawValue) \(at)")
    let after = tops()
    XCTAssertEqual(list.metrics.itemCount, 41, "SETUP: the row came")
    return (before, after)
  }

  /// A part of a chat opens behind row 38, and the app turns `stickyToBottom` off in the same commit. The list no
  /// longer follows its end, so the rows on the screen stay.
  @MainActor
  func testAListAtItsEndThatStopsBeingStickyKeepsItsRowsWhenOneComes() throws {
    let tops = try topsAroundNewFlags(from: .stickyToBottom, to: [], at: 39, rows: [38, 39])
    XCTAssertEqual(tops.before, [100, 150], "SETUP: the list is at its end")
    XCTAssertEqual(tops.after, [100, 150])
  }

  @MainActor
  func testAListThatBecomesStickyWhenARowComesGoesToItsEnd() throws {
    let tops = try topsAroundNewFlags(from: [], to: .stickyToBottom, at: 39, rows: [39, 40])
    XCTAssertGreaterThan(tops.before[0], 200, "SETUP: the list is at its top")
    XCTAssertEqual(tops.after, [100, 150])
  }

  /// Row 0 is at the lower edge of an `inverted` list, and stays there with both values.
  @MainActor
  func testAnInvertedListStaysAtItsStartWhenStickyChangesAndARowComes() throws {
    let both: BakeListFlags = [.inverted, .stickyToBottom]
    for (start, next) in [(both, BakeListFlags.inverted), (.inverted, both)] {
      let tops = try topsAroundNewFlags(from: start, to: next, at: 1, rows: [1, 0])
      XCTAssertEqual(tops.before, [100, 150], "SETUP: from \(start.rawValue)")
      XCTAssertEqual(tops.after, [100, 150], "from \(start.rawValue) to \(next.rawValue)")
    }
  }

  /// A root with a list, offset and smaller than its window. Row `high` is `first` high. As the renderers do,
  /// JavaScript makes slot i with row i, and commits after a bind only when the slot gets another row.
  @MainActor
  private func makeRoot(
    estimate: Int = 50, first: Int = 90, others: Int = 50, high: Int = 0, count: Int = 40, pool: Int = 10,
    flags: BakeListFlags = []
  ) throws -> (window: UIWindow, root: BakeNativeRootView) {
    let flags = flags.union(.dynamicHeight)
    let js = """
      var root = __bn.root(), page = __bn.create(0), list = null, slots = [], shown = [], count = \(count), high = \(high), others = \(others), late = null;
      __bn.style(page, 3, 280, 0);
      __bn.style(page, 4, 300, 0);
      function heightOf(row) { return row === high ? \(first) : others; }
      function make(changes) {
        list = __bn.create(4);
        slots = [];
        shown = [];
        __bn.style(list, 3, 200, 0);
        __bn.style(list, 4, 200, 0);
        __bn.style(list, 110, count, 0);
        __bn.style(list, 111, \(estimate), 0);
        __bn.style(list, 113, \(flags.rawValue), 0);
        __bn.handlers(list, 2);
        if (changes) __bn.attr(list, "data-bake-list-rows", changes);
        for (var i = 0; i < Math.min(count, \(pool)); i++) {
          var slot = __bn.create(0);
          __bn.style(slot, 3, 200, 0);
          __bn.style(slot, 4, heightOf(i), 0);
          __bn.insert(list, slot, null);
          slots.push(slot);
          shown.push(i);
        }
        __bn.insert(page, list, null);
      }
      make(null);
      __bn.insert(root, page, null);
      globalThis.__bnDispatch = function(key, type, payload) {
        if (type !== "bind") return;
        if (late) late.push(payload); else show(payload);
      };
      function show(payload) {
        var slot = Math.floor(payload / 16777216), row = payload - slot * 16777216;
        if (shown[slot] === row) return;
        shown[slot] = row;
        __bn.style(slots[slot], 4, heightOf(row), 0);
        __bn.commit();
      }
      function change(added, changes) {
        count += added;
        high += added;
        __bn.attr(list, "data-bake-list-rows", changes);
        __bn.style(list, 110, count, 0);
        __bn.commit();
      }
      globalThis.__bnHostEvent = function(name) {
        if (name === "addTwice") {
          change(2, "1:0:0:2");
          change(3, "1:0:0:2;2:0:0:3");
        } else if (name === "addOne") {
          change(1, "1:0:0:2;2:0:0:3;3:0:0:1");
        } else if (name === "addAboveTheLastWithSlots") {
          // Fewer rows than `initialCount`: each new row brings its slot.
          for (var n = 0; n < 3; n++) {
            var fresh = __bn.create(0);
            __bn.style(fresh, 3, 200, 0);
            __bn.style(fresh, 4, others, 0);
            __bn.insert(list, fresh, null);
            shown.push(slots.push(fresh) - 1);
          }
          high -= 3;
          change(3, "1:" + (count - 1) + ":0:3");
        } else if (name === "scrollThenAdd" || name === "glideThenAdd") {
          __bn.attr(list, "data-bake-scroll-index", name === "glideThenAdd" ? "1:20:1:0" : "1:20:0:0");
          __bn.commit();
          change(2, "1:0:0:2");
        } else if (name.indexOf("flags ") === 0) {
          var flagsAndPlace = name.split(" ");
          count++;
          __bn.attr(list, "data-bake-list-rows", "1:" + flagsAndPlace[2] + ":0:1");
          __bn.style(list, 110, count, 0);
          __bn.style(list, 113, Number(flagsAndPlace[1]), 0);
          __bn.commit();
        } else if (name.indexOf("height ") === 0) {
          others = Number(name.slice(7));
          for (var i = 0; i < slots.length; i++) __bn.style(slots[i], 4, heightOf(shown[i]), 0);
          __bn.commit();
        } else if (name === "commitLater") {
          late = [];
        } else if (name === "commitNow") {
          var binds = late;
          late = null;
          binds.forEach(show);
        } else if (name === "makeAgain") {
          high = 0;
          __bn.remove(page, list);
          make("1:0:0:2;2:0:0:3");
          __bn.attr(list, "data-bake-scroll-index", "1:5:0");
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-list-place-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    try "body { margin: 0 }".write(to: folder.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: folder.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    let controller = UIViewController()
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 300))
    controller.view.addSubview(root)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
    return (window, root)
  }

  @MainActor
  private func list(in view: UIView) -> BakeCollectionList? {
    if let list = view as? BakeCollectionList { return list }
    return view.subviews.lazy.compactMap { self.list(in: $0) }.first
  }

  /// The list of the root, scrolled to 265.
  @MainActor
  private func scrolledList(in root: BakeNativeRootView) throws -> BakeCollectionList {
    let list = try XCTUnwrap(list(in: root))
    list.layoutIfNeeded()
    XCTAssertEqual(list.metrics.rowExtent(at: 0), 90, accuracy: 0.5, "SETUP: the first row is measured")
    list.setContentOffset(CGPoint(x: 0, y: 265), animated: false)
    list.layoutIfNeeded()
    return list
  }

  /// Each slot was made with its own row, so the bind changes nothing and no commit comes after it.
  @MainActor
  func testTheFirstRowsHaveTheirOwnHeightWithoutAnotherCommit() throws {
    let (window, root) = try makeRoot(estimate: 100)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    frames(3) {}
    XCTAssertEqual((0..<4).map { list.metrics.rowExtent(at: $0) }, [90, 50, 50, 50])
    let cells = list.visibleCells.map(\.frame).sorted { $0.minY < $1.minY }
    XCTAssertEqual(cells.map(\.minY), [0, 90, 140, 190], "a row starts where the one before it ends")
    XCTAssertEqual(list.contentOffset.y, 0)
  }

  /// The first commit is over before the first layout, as on a page that a push shows later. No commit comes then.
  /// The whole root is out of the window: nothing but the test puts it back.
  @MainActor
  func testAListWhosePageIsLaidOutLaterHasTheHeightsOfItsRows() throws {
    let (window, root) = try makeRoot(estimate: 100)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    let parent = try XCTUnwrap(root.superview)
    root.removeFromSuperview()
    frames(3) {}
    XCTAssertNil(list.window, "SETUP: the page is out of the window")
    XCTAssertEqual(list.metrics.rowExtent(at: 0), 100, "SETUP: no layout has read a row yet")
    parent.addSubview(root)
    parent.layoutIfNeeded()
    // In the layout itself: work that waits for the run loop, a commit too, has not run.
    XCTAssertEqual((0..<2).map { list.metrics.rowExtent(at: $0) }, [90, 50], "the first layout reads the rows")
    frames(3) {}
    XCTAssertEqual((0..<4).map { list.metrics.rowExtent(at: $0) }, [90, 50, 50, 50])
    let tops = list.visibleCells.map(\.frame.minY).sorted()
    XCTAssertEqual(tops, [0, 90, 140, 190], "a row starts where the one before it ends")
  }

  @MainActor
  func testAListThatOpensAtItsEndHasTheHeightsOfItsRows() throws {
    for flags in [BakeListFlags.stickyToBottom, .inverted] {
      // With 3 rows the slots keep the rows they were made with, with 40 they get others.
      for count in [3, 40] {
        let (window, root) = try makeRoot(estimate: 100, count: count, flags: flags)
        defer {
          root.destroy()
          window.isHidden = true
        }
        let list = try XCTUnwrap(list(in: root))
        frames(5) {}
        let visible = list.indexPathsForVisibleItems.map(\.item).sorted()
        XCTAssertEqual(visible.contains(flags == .inverted ? 0 : count - 1), true, "SETUP: it is at its end")
        for row in visible {
          XCTAssertEqual(list.metrics.rowExtent(at: row), row == 0 ? 90 : 50, accuracy: 0.5, "\(flags) \(count): \(row)")
        }
        XCTAssertEqual(list.contentOffset.y, list.metrics.maxScroll, accuracy: 0.5)
      }
    }
  }

  /// Each row looks like the one that its slot had before, so no commit comes after a bind.
  @MainActor
  func testEqualRowsHaveTheirOwnHeightAfterAScroll() throws {
    let (window, root) = try makeRoot(estimate: 100, first: 50)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    list.layoutIfNeeded()
    for _ in 0..<20 {
      list.setContentOffset(CGPoint(x: 0, y: list.contentOffset.y + 60), animated: false)
      list.layoutIfNeeded()
    }
    let visible = list.indexPathsForVisibleItems.map(\.item).sorted()
    XCTAssertGreaterThan(visible.first ?? 0, 9, "SETUP: these rows have the slots of others")
    XCTAssertEqual(visible.filter { abs(list.metrics.rowExtent(at: $0) - 50) > 0.5 }, [], "rows that kept the estimate")
  }

  /// The slot still has the 50 of its old row when row 19 comes into view, and its own 90 a frame later.
  @MainActor
  func testACommitOneFrameAfterTheBindDoesNotMoveTheRowsInView() throws {
    let (window, root) = try makeRoot(estimate: 100, high: 19)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    list.layoutIfNeeded()
    list.scrollToIndex(20, animated: false)
    list.layoutIfNeeded()
    root.sendEvent("commitLater")
    list.setContentOffset(CGPoint(x: 0, y: list.contentOffset.y - 30), animated: false)
    list.layoutIfNeeded()
    func top() -> CGFloat { list.metrics.rowOrigin(at: 20) - list.contentOffset.y }
    XCTAssertEqual(list.metrics.rowExtent(at: 19), 50, accuracy: 0.5, "SETUP: the height of the old row")
    XCTAssertEqual(top(), 30, accuracy: 0.5)
    frames(1) {}
    root.sendEvent("commitNow")
    list.layoutIfNeeded()
    XCTAssertEqual(list.metrics.rowExtent(at: 19), 90, accuracy: 0.5)
    XCTAssertEqual(top(), 30, accuracy: 0.5, "row 20 stays")
  }

  /// Each pass brings about two more rows into view, so three passes are not enough.
  @MainActor
  func testRowsMuchLowerThanTheEstimateSettleAndThenAskForNoLayout() throws {
    let (window, root) = try makeRoot(estimate: 100, first: 10, others: 10, pool: 24)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    frames(20) {}
    XCTAssertEqual((0..<20).map { list.metrics.rowExtent(at: $0) }, Array(repeating: 10, count: 20))
    let tops = list.visibleCells.map(\.frame.minY).sorted()
    XCTAssertEqual(Array(tops.prefix(20)), (0..<20).map { CGFloat($0 * 10) })
    let (extent, offset) = (list.metrics.contentExtent, list.contentOffset.y)
    frames(10) { XCTAssertFalse(list.layer.needsLayout(), "nothing asks for a layout any more") }
    XCTAssertEqual(list.metrics.contentExtent, extent)
    XCTAssertEqual(list.contentOffset.y, offset)
  }

  @MainActor
  func testTwoChangesInOneEventBothCount() throws {
    let (window, root) = try makeRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try scrolledList(in: root)
    root.sendEvent("addTwice")
    list.layoutIfNeeded()
    XCTAssertEqual(list.metrics.itemCount, 45)
    XCTAssertEqual(list.metrics.rowExtent(at: 5), 90, accuracy: 0.5, "the height went with its row")
    XCTAssertEqual(list.contentOffset.y, 265 + 250, accuracy: 0.5, "five rows of 50 came above")
    root.sendEvent("addOne")
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 265 + 300, accuracy: 0.5, "a later change counts once")
  }

  /// By its number each new slot is in view. It never showed an old row, so the list must not keep the place of one.
  @MainActor
  func testRowsWithNewSlotsBelowTheViewDoNotMoveTheReader() throws {
    let (window, root) = try makeRoot(estimate: 30, count: 5, flags: .stickyToBottom)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(list(in: root))
    frames(5) {}
    XCTAssertEqual(list.contentOffset.y, 90, accuracy: 0.5, "SETUP: at the end")
    list.setContentOffset(CGPoint(x: 0, y: 10), animated: false)
    frames(5) {}
    XCTAssertEqual(list.contentOffset.y, 10, accuracy: 0.5, "SETUP: not at the end")
    root.sendEvent("addAboveTheLastWithSlots")
    frames(5) {}
    XCTAssertEqual(list.metrics.itemCount, 8)
    XCTAssertEqual(list.contentOffset.y, 10, accuracy: 0.5)
  }

  @MainActor
  func testAViewThatIsMadeAgainTakesNoOldChange() throws {
    let (window, root) = try makeRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let old = try scrolledList(in: root)
    root.sendEvent("addTwice")
    old.layoutIfNeeded()
    root.sendEvent("makeAgain")
    let list = try XCTUnwrap(list(in: root))
    XCTAssertFalse(list === old, "SETUP: another view")
    frames(3) {
      list.layoutIfNeeded()
      XCTAssertEqual(list.metrics.itemCount, 45)
      XCTAssertEqual(list.contentOffset.y, list.metrics.rowOrigin(at: 5), accuracy: 0.5, "row 5 is the first one")
      XCTAssertGreaterThanOrEqual(list.contentOffset.y, 250 - 0.5)
    }
    let before = list.contentOffset.y
    root.sendEvent("addOne")
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, before + 50, accuracy: 0.5, "the next change counts")
    XCTAssertEqual(list.metrics.itemCount, 46)
  }
#endif
}
