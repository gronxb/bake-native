import CoreGraphics
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

/// Rows of a List that are 0 high. `docs/design/list-place/empty-rows.json` has the rule which of them get a cell.
final class BakeListEmptyRowsTests: XCTestCase {
  private func metrics(_ rows: [CGFloat], flags: BakeListFlags = []) -> BakeListMetrics {
    var list = BakeListMetrics()
    list.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
    list.syncConfig(
      itemCount: rows.count, itemHeight: 50, horizontal: false, flags: flags.union(.dynamicHeight), currentScrollOffset: 0
    )
    for (row, height) in rows.enumerated() {
      list.recordMeasuredExtent(row: row, extent: height, currentScrollOffset: list.scrollOffset)
    }
    return list
  }

  func testAnEmptyRowTakesNoPlaceAndIsMeasuredAgain() {
    var list = metrics([50, 50, 50, 0, 0, 0, 50, 50])
    XCTAssertEqual(list.totalExtent, 250)
    XCTAssertEqual([list.emptyRows, list.markedRows], [3, 0])
    list.measureAgain(0..<100)
    XCTAssertEqual([list.emptyRows, list.markedRows], [3, 3], "only the empty ones")
    XCTAssertEqual(list.totalExtent, 250, "they keep their height")
    for row in 3...5 { list.recordMeasuredExtent(row: row, extent: 0, currentScrollOffset: 0) }
    XCTAssertEqual([list.emptyRows, list.markedRows], [3, 0])
    list.recordMeasuredExtent(row: 4, extent: 20, currentScrollOffset: 0)
    XCTAssertEqual([list.emptyRows, list.markedRows], [2, 2], "the rows next to it may have grown with it")
    list.apply(BakeListRows(edits: [0, 0, 2, 5, 1, 0], oldRow: 0, newRow: 2), count: 9, currentScrollOffset: 0)
    XCTAssertEqual([list.emptyRows, list.markedRows], [1, 1], "row 3 is row 5 now, and row 5 went")
    list.syncConfig(itemCount: 5, itemHeight: 50, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0)
    XCTAssertEqual([list.emptyRows, list.markedRows], [0, 0])
    XCTAssertEqual(list.totalExtent, 250)
  }

  func testAHeightThatMayChangeLeavesTheEmptyRowToBeMeasuredAgain() {
    var list = metrics([50, 50])
    list.syncConfig(itemCount: 3, itemHeight: 50, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0)
    list.recordMeasuredExtent(row: 2, extent: 0, currentScrollOffset: 0, mayChange: true)
    XCTAssertTrue(list.isMarked(2))
    list.recordMeasuredExtent(row: 2, extent: 0, currentScrollOffset: 0)
    XCTAssertFalse(list.isMarked(2))
    XCTAssertEqual(list.emptyRows, 1)
  }

  func testTheEmptyRowsAtTheEdgesOfAPlaceAreInIt() {
    var list = metrics([0, 0, 100, 100, 0, 0, 100, 0])
    func rows(_ y: CGFloat, _ height: CGFloat) -> Range<Int> { list.visibleRowRange(in: CGRect(x: 0, y: y, width: 300, height: height)) }
    XCTAssertEqual(rows(0, 50), 0..<3)
    XCTAssertEqual(rows(0, 200), 0..<6)
    XCTAssertEqual(rows(110, 50), 3..<6)
    XCTAssertEqual(rows(200, 100), 4..<8)
    XCTAssertEqual((0..<8).filter { list.hasCell(at: $0) }, [2, 3, 6])
    list.shownEmptyRows = [1, 5]
    XCTAssertEqual((0..<8).filter { list.hasCell(at: $0) }, [1, 2, 3, 5, 6])
    XCTAssertEqual(metrics([0, 0, 0]).visibleRowRange(in: CGRect(x: 0, y: 0, width: 300, height: 200)), 0..<3)
    var empty = BakeListEmptyRuns()
    for _ in 0..<2 {
      empty.find(in: list)
      empty.look(at: 2..<4, in: list, offset: 0, slots: 24)
    }
    XCTAssertEqual(empty.runs, [0, 2, 4, 6, 7, 8])
    XCTAssertEqual(empty.tops, [0, 200, 300])
    XCTAssertEqual(empty.inView, 2)
  }

  /// Rows 2 and 3 are closed, the others 100 high. The reader is 150 past them.
  func testTheCellOfAClosedRowReachesForTheReaderWhereTheOffsetGoesAlong() {
    for flags in [BakeListFlags(), .inverted] {
      var list = metrics([100, 100, 0, 0, 100, 100, 100, 100], flags: flags)
      let up = flags.contains(.inverted)
      let offset: CGFloat = up ? 50 : 350
      func cells(_ y: CGFloat) -> [Int] {
        var rows: [Int] = []
        list.forEachCell(in: CGRect(x: 0, y: y, width: 300, height: 200)) { rows.append($0) }
        // UIKit does not care for the order.
        return rows.sorted()
      }
      func choose(slots: Int) {
        var empty = BakeListEmptyRuns()
        empty.find(in: list)
        empty.look(at: list.rowsWithHeight(in: list.viewport(at: offset)), in: list, offset: offset, slots: slots)
        list.emptyRowsChanged = false
        XCTAssertTrue(empty.rests)
        list.emptyRuns = empty
        list.shownEmptyRows = [3]
      }
      choose(slots: 24)
      XCTAssertEqual(list.cellFrame(at: 3), CGRect(x: 0, y: 200, width: 300, height: 200), "\(flags)")
      XCTAssertEqual(list.cellIndex(at: 3), up ? BakeListCellIndex.reachesUp : BakeListCellIndex.reachesDown)
      XCTAssertEqual(list.rowFrame(at: 3).height, 0, "the row has its height")
      XCTAssertEqual(cells(offset), [3, 5, 6, 7], "\(flags)")
      XCTAssertEqual(cells(up ? 0 : 400), [6, 7], "\(flags): more than a viewport away")
      choose(slots: 3)
      XCTAssertEqual(cells(offset), [5, 6, 7], "\(flags): each slot has a row with a height")
      XCTAssertEqual(list.cellIndex(at: 3), 0)
    }
  }

#if canImport(UIKit)
  /// 400 rows that render nothing, then 5 of 100, in 24 slots. JavaScript commits after a bind only when the slot looks
  /// other than before. `open` gives row 200 another item, which is 50 high; `openUntold` says nothing of it.
  @MainActor
  private func makeRoot(rows: Int = 405, height: String = "row < 400 ? 0 : 100", flags: BakeListFlags = []) throws -> (window: UIWindow, root: BakeNativeRootView, list: BakeCollectionList) {
    let js = """
      var root = __bn.root(), list = __bn.create(4), slots = [], rows = [], shown = [], asked = 0, open = -1;
      __bn.style(list, 3, 280, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, \(rows), 0);
      __bn.style(list, 111, 50, 0);
      __bn.style(list, 113, \(flags.union(.dynamicHeight).rawValue), 0);
      __bn.handlers(list, 2);
      function heightOf(row) { return row === open ? 50 : \(height); }
      function show(slot) {
        var height = heightOf(rows[slot]);
        if (shown[slot] === height) return false;
        shown[slot] = height;
        __bn.style(slots[slot], 4, height, 0);
        return true;
      }
      for (var i = 0; i < 24; i++) {
        slots.push(__bn.create(0));
        rows.push(i);
        __bn.style(slots[i], 3, 280, 0);
        show(i);
        __bn.insert(list, slots[i], null);
      }
      __bn.insert(root, list, null);
      globalThis.__bnDispatch = function(key, type, payload) {
        if (type !== "bind") return;
        var slot = Math.floor(payload / 16777216);
        if (slot === 0xffff) {
          if (payload % 16777216 < 2) asked++;
          return;
        }
        // This page makes no more slots than it has.
        if (slot >= slots.length) return;
        rows[slot] = payload - slot * 16777216;
        if (show(slot)) __bn.commit();
      };
      globalThis.__bnHostEvent = function(name) {
        if (name !== "open" && name !== "openUntold") return;
        open = 200;
        // As the slot pool does: nobody hears of the item who did not ask, once.
        if (name === "open" && asked === 1) __bn.attr(list, "data-bake-list-changed", "1:200:1");
        for (var i = 0; i < 24; i++) show(i);
        __bn.commit();
      };
      __bn.commit();
    """
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-list-empty-\(UUID().uuidString)")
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
    func list(in view: UIView) -> BakeCollectionList? {
      (view as? BakeCollectionList) ?? view.subviews.lazy.compactMap { list(in: $0) }.first
    }
    return (window, root, try XCTUnwrap(list(in: root)))
  }

  /// The rows with a height on the screen, and their tops, once nothing moves for 10 frames.
  @MainActor
  private func onScreen(_ list: BakeCollectionList) -> [String] {
    var (last, still) = ([String](), 0)
    for _ in 0..<300 where still < 10 {
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 1.0 / 60))
      let rows = list.indexPathsForVisibleItems.map(\.item).sorted().filter { list.metrics.rowExtent(at: $0) > 0 }
      let now = rows.map { "\($0) at \(Int((list.metrics.rowOrigin(at: $0) - list.contentOffset.y).rounded()))" }
      still = now == last ? still + 1 : 0
      last = now
    }
    return last
  }

  /// UIKit has to make a cell for an item that is 0 high.
  @MainActor
  func testUIKitMakesACellForARowThatIsNotHigh() throws {
    let (window, root, list) = try makeRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }
    _ = onScreen(list)
    let empty = list.indexPathsForVisibleItems.filter { list.metrics.isEmpty($0.item) }.count
    print("cells of empty rows: \(empty), chosen: \(list.metrics.shownEmptyRows), all: \(list.visibleCells.count)")
    XCTAssertGreaterThan(empty, 0)
    XCTAssertLessThanOrEqual(list.visibleCells.count, 24)
  }

  @MainActor
  func testTheScreenFillsBehindManyEmptyRowsWithoutAnotherEvent() throws {
    let (window, root, list) = try makeRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }
    XCTAssertEqual(onScreen(list), ["400 at 0", "401 at 100"])
    XCTAssertFalse(list.metrics.isMeasured(404), "it was never on the screen, so it has its estimate")
    XCTAssertEqual(list.contentSize.height, 450, accuracy: 0.5)
  }

  /// 17 headers and 17 closed sections are on the screen.
  @MainActor
  func testAHeaderOnTheScreenHasASlotBeforeAnyClosedSection() throws {
    let (window, root, list) = try makeRoot(rows: 660, height: "row % 11 ? 0 : 12")
    defer {
      root.destroy()
      window.isHidden = true
    }
    for offset in [0, 240, 480, 0] {
      list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
      let headers = onScreen(list).count
      XCTAssertTrue((17...18).contains(headers), "\(headers) headers at \(offset)")
      let bare = list.visibleCells.compactMap { $0 as? BakeListSlotCell }
        .filter { $0.frame.height > 0 && ($0.hostedSlotView == nil || $0.boundRow != list.indexPath(for: $0)?.item) }
      XCTAssertTrue(bare.isEmpty, "\(bare.count) headers have no slot at \(offset)")
    }
    XCTAssertTrue(list.metrics.emptyRuns.isShort)
  }

  /// A list of a baked first screen has its rows before JavaScript runs, and nobody hears what it asks then.
  @MainActor
  func testAListAsksForItemsWhenJavaScriptTookOver() throws {
    let host = BakeUIKitHost()
    host.isRuntimeReady = false
    var asked: [Int] = []
    let list = try closedSection(in: host) { asked.append($0) }
    XCTAssertEqual(asked, [], "before JavaScript")
    host.flushPendingCustomEvents()
    list.layoutIfNeeded()
    XCTAssertEqual(asked, [BakeEventFlagDecoder.listNewsAsk])
  }

  /// What JavaScript heard is state of the view: when the host makes the view again, the new one asks again.
  @MainActor
  func testANewViewOfAListAsksForTheItemsAgain() throws {
    let host = BakeUIKitHost()
    for view in 0..<2 {
      var asked: [Int] = []
      let list = try closedSection(in: host) { asked.append($0) }
      XCTAssertEqual(asked, [BakeEventFlagDecoder.listNewsAsk], "view \(view)")
      list.setNeedsLayout()
      list.layoutIfNeeded()
      XCTAssertEqual(asked, [BakeEventFlagDecoder.listNewsAsk], "a view asks once")
    }
  }

  /// A new List of 405 rows that are 0 high, more than its 24 slots can show. `ask` hears what it asks JavaScript.
  @MainActor
  private func closedSection(in host: BakeUIKitHost, ask: @escaping @MainActor (Int) -> Void) throws -> BakeCollectionList {
    let list = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_LIST) as? BakeCollectionList)
    list.setBindHandlers(onBind: { slot, row in if slot == 0xffff { ask(row) } }, onUnbind: nil)
    let slots = (0..<24).map { _ in UIView() }
    for (index, slot) in slots.enumerated() { list.registerSlot(slot, at: index) }
    list.applyFrame(CGRect(x: 0, y: 0, width: 280, height: 200))
    list.setListConfig(itemCount: 405, itemHeight: 50, flags: .dynamicHeight)
    for _ in 0..<30 {
      list.layoutIfNeeded()
      for slot in slots { list.onSlotMeasuredExtent(slot, size: CGSize(width: 280, height: 0)) }
    }
    XCTAssertGreaterThan(list.metrics.emptyRows, list.metrics.shownEmptyRows.count, "SETUP: empty rows without a cell")
    return list
  }

  /// A fling can move the list by almost its own height in one frame.
  @MainActor
  func testClosedRowsThatOpenAboveTheReaderAreAllSeenOnTheWayUp() throws {
    let (window, root, list) = try makeRoot(rows: 133, height: "row < 3 || row > 102 ? 100 : open < 0 ? 0 : 40")
    defer {
      root.destroy()
      window.isHidden = true
    }
    _ = onScreen(list)
    // Row 4 is at 300 with its estimate. The first scroll has it on the screen, and all closed rows are measured.
    for offset in [340, 350] {
      list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
      _ = onScreen(list)
    }
    XCTAssertEqual(onScreen(list), ["103 at -50", "104 at 50", "105 at 150"], "SETUP")
    root.sendEvent("openUntold")
    XCTAssertTrue(onScreen(list).contains("104 at 50"), "the reader stays")
    // The first step takes row 104 off the screen.
    var seen = rowsInView(list)
    for _ in 0..<100 where list.contentOffset.y > 0 {
      list.setContentOffset(CGPoint(x: 0, y: max(0, list.contentOffset.y - 150)), animated: false)
      _ = onScreen(list)
      seen.formUnion(rowsInView(list))
      XCTAssertLessThanOrEqual(list.visibleCells.count, 24)
      // Some of these cells were the one of a closed row before.
      for case let cell as BakeListSlotCell in list.visibleCells where list.metrics.rowExtent(at: cell.boundRow) > 0 {
        XCTAssertEqual(cell.frame, list.metrics.rowFrame(at: cell.boundRow), "row \(cell.boundRow)")
        XCTAssertEqual(cell.contentView.frame, cell.bounds, "row \(cell.boundRow)")
        XCTAssertTrue(cell.isUserInteractionEnabled, "row \(cell.boundRow)")
      }
    }
    XCTAssertEqual((0..<105).filter { !seen.contains($0) }, [], "rows never seen")
  }

  /// The same from its end: there the lower edge stays, and the reader comes back down to the start.
  @MainActor
  func testClosedRowsThatOpenBelowTheReaderOfAnInvertedListAreAllSeenOnTheWayDown() throws {
    let height = "row < 3 || row > 102 ? 100 : open < 0 ? 0 : 40"
    let (window, root, list) = try makeRoot(rows: 133, height: height, flags: .inverted)
    defer {
      root.destroy()
      window.isHidden = true
    }
    _ = onScreen(list)
    for fromEnd in [340, 350] {
      list.setContentOffset(CGPoint(x: 0, y: list.metrics.maxScroll - CGFloat(fromEnd)), animated: false)
      _ = onScreen(list)
    }
    XCTAssertEqual(onScreen(list), ["103 at 150", "104 at 50", "105 at -50"], "SETUP")
    root.sendEvent("openUntold")
    XCTAssertTrue(onScreen(list).contains("104 at 50"), "the reader stays")
    var seen = rowsInView(list)
    for _ in 0..<100 where list.contentOffset.y < list.metrics.maxScroll {
      list.setContentOffset(CGPoint(x: 0, y: min(list.metrics.maxScroll, list.contentOffset.y + 150)), animated: false)
      _ = onScreen(list)
      seen.formUnion(rowsInView(list))
    }
    XCTAssertEqual((0..<105).filter { !seen.contains($0) }, [], "rows never seen")
  }

  /// The cell of a closed section lies under the rows on the screen. The list is 200 high in a window of 800.
  @MainActor
  func testTheCellThatReachesForTheReaderIsInNobodysWay() throws {
    for flags in [BakeListFlags(), .inverted] {
      let (window, root, list) = try makeRoot(rows: 133, height: "row < 3 || row > 102 ? 100 : 0", flags: flags)
      defer {
        root.destroy()
        window.isHidden = true
      }
      _ = onScreen(list)
      for distance in [340, 350] {
        let offset = flags.contains(.inverted) ? list.metrics.maxScroll - CGFloat(distance) : CGFloat(distance)
        list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        _ = onScreen(list)
      }
      let cells = list.visibleCells.compactMap { $0 as? BakeListSlotCell }
      let closed = cells.filter { list.metrics.isEmpty($0.boundRow) }
      XCTAssertEqual(closed.map(\.boundRow), [102], "\(flags): one cell for the section")
      let cell = try XCTUnwrap(closed.first)
      XCTAssertEqual(cell.frame.height, 200, "the list's viewport, not the window's")
      XCTAssertTrue(cell.frame.intersects(list.bounds))
      XCTAssertEqual(list.metrics.rowFrame(at: 102).height, 0)
      XCTAssertEqual(list.metrics.prefixSum(103), list.metrics.prefixSum(3), "the section adds no height")

      // A tap, a long press and a drag start at the view that this finds.
      list.bringSubviewToFront(cell)
      cell.layer.zPosition = 1
      for y in stride(from: 5, to: 200, by: 10) {
        let point = CGPoint(x: 140, y: list.bounds.minY + CGFloat(y))
        var hit = list.hitTest(point, with: nil)
        while let view = hit, !(view is BakeListSlotCell) { hit = view.superview }
        let row = (hit as? BakeListSlotCell)?.boundRow
        let expected = cells.first { $0 !== cell && $0.frame.contains(point) }?.boundRow
        XCTAssertNotNil(expected)
        XCTAssertEqual(row, expected, "\(flags): at \(y)")
      }

      XCTAssertFalse(cell.isAccessibilityElement)
      XCTAssertEqual(cell.accessibilityFrame.height, 0, "no large element")
      // The window of a unit test is on no screen, so this looks at what the cell converts to a place on it.
      func place(_ cell: BakeListSlotCell) -> CGRect { cell.convert(cell.contentView.frame, to: list) }
      XCTAssertEqual(cell.accessibilityFrame, UIAccessibility.convertToScreenCoordinates(cell.contentView.frame, in: cell))
      for cell in cells { XCTAssertEqual(place(cell), list.metrics.rowFrame(at: cell.boundRow), "row \(cell.boundRow)") }
      let order = cells.sorted { place($0).midY < place($1).midY }.map(\.boundRow)
      XCTAssertEqual(order, flags.contains(.inverted) ? [105, 104, 103, 102] : [102, 103, 104, 105], "the order of the rows")
    }
  }

  /// A scroll lays out again only when other cells are needed: once, when a section with more cells left the screen.
  @MainActor
  func testAScrollChoosesOtherCellsOnlyWhenASectionLeavesTheScreen() throws {
    // Headers of 12: no slot is left for a section beside the screen. Of 40: there is one for each. Of 20: for some.
    for (rows, height, most) in [
      (133, "row < 3 || row > 102 ? 100 : 0", 1), (660, "row % 11 ? 0 : 12", 0),
      (660, "row % 11 ? 0 : 40", 0), (660, "row % 11 ? 0 : 20", 240 / 20),
    ] {
      let (window, root, list) = try makeRoot(rows: rows, height: height)
      defer {
        root.destroy()
        window.isHidden = true
      }
      for offset in [0, 340, 200] {
        list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        _ = onScreen(list)
      }
      var metrics = list.metrics
      if rows == 660 {
        // As if each row was on the screen once. Rows with their estimate would need cells too.
        let header = CGFloat(Int(height.suffix(2))!)
        for row in 0..<rows { metrics.recordMeasuredExtent(row: row, extent: row % 11 == 0 ? header : 0, currentScrollOffset: 0) }
        XCTAssertEqual(metrics.markedRows, 0, "SETUP")
      }
      metrics.emptyRowsChanged = true
      _ = metrics.chooseEmptyRows(offset: 200, slots: 24)
      var changes = 0
      for offset in 201...440 where metrics.chooseEmptyRows(offset: CGFloat(offset), slots: 24) { changes += 1 }
      print("\(rows) rows, \(height): \(changes) of 240 steps choose other cells")
      XCTAssertLessThanOrEqual(changes, most)
    }
  }

  /// The same scrolls in the real list: in the layout of each step, each row on the screen has its slot and its content.
  @MainActor
  func testEachStepOfAScrollHasEveryRowOnTheScreen() throws {
    for (rows, height) in [
      (133, "row < 3 || row > 102 ? 100 : 0"), (660, "row % 11 ? 0 : 12"), (660, "row % 11 ? 0 : 40"),
      (660, "row % 11 ? 0 : 20"),
    ] {
      let (window, root, list) = try makeRoot(rows: rows, height: height)
      defer {
        root.destroy()
        window.isHidden = true
      }
      // The first way down measures the rows.
      for offset in [0, 150, 300, 440, 300, 200] {
        list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        _ = onScreen(list)
      }
      var (seen, missing, late) = (0, [String](), [String]())
      for offset in 201...440 {
        list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        list.layoutIfNeeded()
        XCTAssertEqual(list.contentOffset.y, CGFloat(offset), "SETUP: nothing moves the list")
        var slots: [Int: UIView] = [:]
        for case let cell as BakeListSlotCell in list.visibleCells {
          if let slot = cell.hostedSlotView, cell.boundRow == list.indexPath(for: cell)?.item { slots[cell.boundRow] = slot }
        }
        let metrics = list.metrics
        metrics.forEachRowWithHeight(in: metrics.rowsWithHeight(in: metrics.viewport(at: CGFloat(offset)))) { row in
          seen += 1
          guard let slot = slots[row] else { return missing.append("row \(row) at \(offset)") }
          if abs(slot.bakeLayoutFrame.height - metrics.rowExtent(at: row)) > 0.5 { late.append("row \(row) at \(offset)") }
        }
      }
      print("\(rows) rows, \(height): \(seen) rows on the screen in 240 steps, \(missing.count) without a slot, \(late.count) with old content")
      XCTAssertGreaterThanOrEqual(seen, 2 * 240, "SETUP: rows are on the screen")
      XCTAssertEqual(missing.prefix(10), [], "no slot")
      XCTAssertEqual(late.prefix(10), [], "the slot has another height")
    }
  }

  /// How many rows the list looks at in 60 steps of a scroll does not depend on how many rows it has.
  @MainActor
  func testAScrollLooksOnlyAtTheRowsNearTheScreen() throws {
    #if DEBUG
    @MainActor
    func looks(rows: Int, height: String, isClosed: (Int) -> Bool, extent: CGFloat) throws -> (all: Int, forEmpty: Int) {
      let (window, root, list) = try makeRoot(rows: rows, height: height)
      defer {
        root.destroy()
        window.isHidden = true
      }
      // As if each row was on the screen once.
      for row in 0..<rows {
        list.metrics.recordMeasuredExtent(row: row, extent: isClosed(row) ? 0 : extent, currentScrollOffset: 0)
      }
      list.collectionViewLayout.invalidateLayout()
      for offset in [200, 0] {
        list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        _ = onScreen(list)
      }
      XCTAssertEqual(list.metrics.markedRows, 0, "SETUP")
      // A slot that gets a row of another height brings a commit, and that reads each bound slot again. Which slot a
      // row gets differs from run to run, so those reads count apart.
      let settle = root.host.onCommit
      var (commits, inCommits) = (0, 0)
      root.host.onCommit = { stats in
        let before = BakeHeightIndex.looks
        settle?(stats)
        commits += 1
        inCommits += BakeHeightIndex.looks - before
      }
      BakeHeightIndex.looks = 0
      for step in 1...60 {
        list.setContentOffset(CGPoint(x: 0, y: 7 * step), animated: false)
        list.layoutIfNeeded()
      }
      let all = BakeHeightIndex.looks - inCommits
      print("\(rows) rows, \(height): \(commits) commits, \(inCommits) rows looked at in them")
      // A commit reads the bound slots alone, however many rows there are. One read looks at the row 3 times. Each slot
      // is read 4 times: in two rounds of `settlePendingLayoutUpdates` and twice after them. The slot with the new
      // height is read once more, for its frame.
      XCTAssertLessThanOrEqual(inCommits, commits * 3 * (4 * 24 + 1), "\(rows) rows, \(height)")
      // What only a list with empty rows does.
      var metrics = list.metrics
      BakeHeightIndex.looks = 0
      for step in 1...60 { _ = metrics.chooseEmptyRows(offset: CGFloat(7 * step), slots: 24) }
      return (all, BakeHeightIndex.looks)
    }
    for (name, height, isClosed) in [
      ("many closed sections", "row % 11 ? 0 : 40", { $0 % 11 != 0 }),
      ("one closed section", "row > 2 && row < ROWS - 30 ? 0 : 40", nil),
      ("no closed row", "40", { _ in false }),
    ] as [(String, String, ((Int) -> Bool)?)] {
      let counts = try [1000, 10000].map { rows in
        try looks(
          rows: rows, height: height.replacingOccurrences(of: "ROWS", with: "\(rows)"),
          isClosed: isClosed ?? { $0 > 2 && $0 < rows - 30 }, extent: 40
        )
      }
      print("\(name): \(counts.map { $0.all }) rows looked at in 60 steps with 1000 and 10000 rows, \(counts.map { $0.forEmpty }) to choose cells")
      XCTAssertLessThanOrEqual(abs(counts[0].all - counts[1].all), 24, name)
      if name == "no closed row" { XCTAssertEqual(counts.map { $0.forEmpty }, [0, 0], name) }
    }
    #endif
  }

  /// A list without rows that are 0 high does nothing for them.
  func testAListWithoutEmptyRowsChoosesNoCells() {
    var list = metrics([50, 50, 50, 50, 50, 50, 50, 50])
    XCTAssertFalse(list.emptyRowsChanged)
    var cells: [Int] = []
    list.forEachCell(in: list.viewport(at: 100)) { cells.append($0) }
    XCTAssertEqual(cells, [2, 3, 4, 5])
    #if canImport(UIKit)
    XCTAssertFalse((0...200).contains { list.chooseEmptyRows(offset: CGFloat($0), slots: 24) }, "no layout is asked for")
    #endif
    XCTAssertTrue(list.emptyRuns.runs.isEmpty)
    XCTAssertTrue(list.emptyRuns.reaching.isEmpty)
  }

  /// The rows with a height that have a cell with their slot in the viewport.
  @MainActor
  private func rowsInView(_ list: BakeCollectionList) -> Set<Int> {
    let cells = list.visibleCells.compactMap { $0 as? BakeListSlotCell }
    return Set(cells.filter { $0.boundRow >= 0 && $0.frame.height > 0 && $0.frame.intersects(list.bounds) }.map(\.boundRow)
      .filter { list.metrics.rowExtent(at: $0) > 0 })
  }

  @MainActor
  func testAnEmptyRowWithoutACellOpensWhenItGetsAnotherItem() throws {
    for (event, expected) in [("open", ["200 at 0", "400 at 50", "401 at 150"]), ("openUntold", ["400 at 0", "401 at 100"])] {
      let (window, root, list) = try makeRoot()
      defer {
        root.destroy()
        window.isHidden = true
      }
      XCTAssertEqual(onScreen(list), ["400 at 0", "401 at 100"], "SETUP")
      XCTAssertFalse(list.metrics.hasCell(at: 200), "SETUP: row 200 has no cell")
      root.sendEvent(event)
      XCTAssertEqual(onScreen(list), expected, event)
    }
  }
#endif
}
