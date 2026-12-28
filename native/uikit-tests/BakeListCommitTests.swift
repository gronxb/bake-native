import CoreGraphics
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

/// `docs/design/list-place/commits.json` in a list of the host, with what the core and JavaScript hear in their order.
final class BakeListCommitTests: XCTestCase {
  private func table() throws -> [String: Any] {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/commits.json")
    return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
  }

  /// Rows that have been measured count with their own heights. The two cases without another estimate: with one, iOS
  /// forgets the heights and measures the rows again.
  func testMeasuredRowsCountWithTheirOwnHeights() throws {
    let all = try table()["heights"] as? [[String: Any]] ?? []
    let cases = all.filter { ($0["set"] as? [String: Any])?["row"] == nil }
    XCTAssertEqual([all.count, cases.count], [5, 2], "SETUP")
    for one in cases {
      let name = one["name"] as? String ?? ""
      let set = one["set"] as? [String: Any] ?? [:]
      let heights = (one["heights"] as? [Any] ?? []).map(number)
      var list = BakeListMetrics()
      list.setEdges(BakeListEdges(), box: CGSize(width: 200, height: 150), currentScrollOffset: 0)
      func config(rows: Int) {
        list.syncConfig(
          itemCount: rows, itemHeight: number(one["estimate"]), horizontal: false, flags: .dynamicHeight,
          currentScrollOffset: list.scrollOffset
        )
      }
      config(rows: heights.count)
      for (row, height) in heights.enumerated() { list.recordMeasuredExtent(row: row, extent: height, currentScrollOffset: 0) }
      list.openCommit(at: number(one["at"]))
      config(rows: set["count"] as? Int ?? 0)
      _ = list.closeCommit(onItsWay: false)
      list.onProgrammaticScroll(offset: number(set["to"]))
      XCTAssertEqual([list.maxScroll, list.scrollOffset], [number(one["end"]), number(one["offset"])], name)
    }
  }

  /// A finger comes down while the parts of a commit come in. It is on the rows of before the commit.
  func testAReaderInAnOpenCommitStaysWhereTheyAre() {
    for (offset, rows, want) in [(420, 12, 420), (420, 10, 350), (445, 12, 450)] as [(CGFloat, Int, CGFloat)] {
      var list = BakeListMetrics()
      let box = CGSize(width: 200, height: 150)
      func config(rows: Int) {
        list.syncConfig(
          itemCount: rows, itemHeight: 50, horizontal: false, flags: .stickyToBottom, currentScrollOffset: list.scrollOffset
        )
      }
      list.setEdges(BakeListEdges(padding: .init(bottom: 100)), box: box, currentScrollOffset: 0)
      config(rows: 10)
      list.onUserScroll(offset: offset)
      list.openCommit(at: offset)
      list.setEdges(BakeListEdges(), box: box, currentScrollOffset: list.scrollOffset)
      list.onUserScroll(offset: offset)
      config(rows: rows)
      XCTAssertEqual(list.closeCommit(onItsWay: false), want, "at \(offset), \(rows) rows")
    }
  }

#if canImport(UIKit)
  /// A page of the host with one list, 200 wide, at 40 and 120 on it.
  @MainActor
  private final class Page {
    let host = BakeUIKitHost()
    let page: UIView
    let doc: OpaquePointer
    let node: OpaquePointer
    let slots: [OpaquePointer]
    var left = 40
    var box = 150
    var padding = "0"
    var border = 0
    var list: BakeCollectionList!

    init(at place: CGRect, flags: BakeListFlags, box: Int = 150, padding: String, border: Int = 0, item: Double = 50) throws {
      page = UIView(frame: place)
      host.rootView = page
      var table = host.nativeHost.makeVTable()
      let made = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(page).toOpaque()))
      doc = made
      host.docPtr = BakeDocument(made, host: host, content: page)
      node = try XCTUnwrap(bake_native_node_create(made, 4))
      slots = try (0..<14).map { _ in try XCTUnwrap(bake_native_node_create(made, BAKE_VIEW_KIND_VIEW)) }
      self.box = box
      self.padding = padding
      self.border = border
      style(113, Double(flags.rawValue))
      style(110, 10)
      style(111, item)
      for slot in slots {
        bake_native_node_set_style(slot, 4, 50, UInt8(BAKE_UNIT_POINT))
        bake_native_node_insert(node, slot, nil)
      }
      bake_native_node_insert(try XCTUnwrap(bake_native_doc_root(doc)), node, nil)
      commit()
      list = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeCollectionList)
      list.layoutIfNeeded()
    }

    func style(_ key: Int32, _ value: Double) {
      bake_native_node_set_style(node, numericCast(key), value, UInt8(BAKE_UNIT_POINT))
    }

    /// `scroll`: the core tells it at the end of its commit.
    func commit(scroll offset: CGFloat? = nil, animated: Bool = false) {
      let style = "width:200px;height:\(box)px;margin:120px 0 0 \(left)px;border:\(border)px solid;padding:\(padding)"
      bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
      _ = bake_native_doc_commit(doc, 400, 500)
      if let offset { host.scroll(list, x: 0, y: Float(offset), animated: animated ? 1 : 0) }
      host.flushPendingListUpdates()
      list?.layoutIfNeeded()
    }

    func scrolls(to payload: String) {
      let name = "data-bake-scroll-index"
      bake_native_node_set_attr(node, name, name.utf8.count, payload, payload.utf8.count)
    }

    func slot(at row: Int) throws -> OpaquePointer {
      let cell = try XCTUnwrap(list.cellForItem(at: [0, row]) as? BakeListSlotCell, "SETUP: row \(row) is in view")
      let shown = try XCTUnwrap(cell.hostedSlotView)
      return try XCTUnwrap(slots.first { slot in
        guard let view = bake_native_node_view(slot) else { return false }
        return bakeMountedView(view) === shown
      })
    }

    func close() { host.docPtr = nil }
  }

  /// Everything in the order in which the list says it, and as often.
  @MainActor
  private final class Heard {
    var offsets: [CGFloat] = []
    var scrolls: [CGFloat] = []
    var rows: [Int] = []
    /// Said while parts of the commit were still missing.
    var early: [String] = []

    init(_ list: BakeCollectionList) {
      let onScrollOffset = list.onScrollOffset
      list.onScrollOffset = { [unowned self, unowned list] view, offset in
        if list.metrics.inCommit { early.append("offset \(offset.y)") }
        offsets.append(offset.y)
        onScrollOffset?(view, offset)
      }
      list.setBindHandlers(
        onBind: { [unowned self, unowned list] _, row in
          if list.metrics.inCommit { early.append("bind \(row)") }
          rows.append(row)
        },
        onUnbind: { [unowned self, unowned list] slot in
          if list.metrics.inCommit { early.append("unbind \(slot)") }
        },
        onScroll: { [unowned self, unowned list] event in
          if list.metrics.inCommit { early.append("scroll \(event.y)") }
          scrolls.append(event.y)
        }
      )
    }

    var description: String { "offsets \(offsets), scrolls \(scrolls), rows \(rows), early \(early)" }
  }

  /// Observe the reports at their source, before the host can queue them until after its patch.
  @MainActor
  func testRemovedRowsUnbindAtTheFinalOffsetBeforeAnyNewBind() throws {
    for (count, scroll, target) in [(9, true, 100), (9, false, 300), (0, false, 0)] as [(Int, Bool, CGFloat)] {
      let page = try Page(at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: [], padding: "0 0 60px")
      defer { page.close() }
      page.commit(scroll: 400)
      let list = try XCTUnwrap(page.list)
      let removed = try list.cells.owners.values.filter { $0.boundRow >= count }.map { cell in
        let slot = try XCTUnwrap(cell.hostedSlotView)
        return try XCTUnwrap(list.cells.slots.index(of: slot))
      }.sorted()
      XCTAssertFalse(removed.isEmpty, "SETUP")
      var core: [Int] = []
      var js: [Int] = []
      var bound = false
      var height: CGFloat?
      list.coreReports.onContentSize = { height = $0.height }
      list.coreReports.onSlotLayout = { [unowned list] view, row, origin in
        XCTAssertFalse(list.metrics.inCommit)
        if row >= 0 {
          bound = true
          return
        }
        guard let slot = list.cells.slots.index(of: view), removed.contains(slot) else { return }
        XCTAssertFalse(bound)
        XCTAssertEqual(origin, .zero)
        XCTAssertEqual(list.contentOffset.y, target)
        XCTAssertEqual(height, count == 0 ? 150 : 450)
        core.append(slot)
      }
      list.setBindHandlers(
        onBind: { _, _ in bound = true },
        onUnbind: { [unowned list] slot in
          XCTAssertFalse(list.metrics.inCommit)
          guard removed.contains(slot) else { return }
          XCTAssertFalse(bound)
          XCTAssertEqual(list.contentOffset.y, target)
          XCTAssertTrue(core.contains(slot))
          js.append(slot)
        }
      )
      XCTAssertTrue(list.beginCommit())
      list.setListConfig(itemCount: count, itemHeight: 50)
      list.setEdges(BakeListEdges())
      if scroll { list.wish = BakeListWish(place: .offset, offset: CGPoint(x: 0, y: target)) }
      XCTAssertTrue(core.isEmpty && js.isEmpty)
      list.endCommit()
      XCTAssertEqual(core.sorted(), removed)
      XCTAssertEqual(js.sorted(), removed)
      list.layoutIfNeeded()
      XCTAssertEqual(bound, count > 0)
      XCTAssertEqual(core.sorted(), removed)
      XCTAssertEqual(js.sorted(), removed)
    }
  }

  /// The list goes from where it was to where the scroll ends, and binds no row that shows only on the way.
  @MainActor
  func testAScrollInACommitGoesThereInOneStep() throws {
    let cases = (try table()["cases"] as? [[String: Any]] ?? []).filter { ($0["set"] as? [String: Any])?["to"] != nil }
    XCTAssertEqual(cases.count, 46, "SETUP")
    var wrong: [String] = []
    for one in cases {
      let name = one["name"] as? String ?? ""
      let set = one["set"] as? [String: Any] ?? [:]
      let isAtEnd = one["atEnd"] != nil
      var flags: BakeListFlags = set["measured"] == nil ? [] : .dynamicHeight
      if isAtEnd { flags.insert(.stickyToBottom) }
      let page = try Page(at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: flags, padding: "0 0 60px")
      defer { page.close() }
      let list = try XCTUnwrap(page.list)
      if !isAtEnd { page.commit(scroll: 400) }
      XCTAssertEqual(list.contentOffset.y, isAtEnd ? 410 : 400, "SETUP: \(name)")

      let box = set["box"] as? Int ?? 150
      let below = set["below"] as? Int ?? 60
      let row = set["row"] as? Int ?? 50
      let measured = set["measured"] as? Int
      page.box = box
      page.padding = "0 0 \(below)px"
      if let measured { bake_native_node_set_style(try page.slot(at: 8), 4, Double(measured), UInt8(BAKE_UNIT_POINT)) }
      if set["follows"] != nil { page.style(113, Double(flags.union(.stickyToBottom).rawValue)) }
      page.style(110, Double(set["count"] as? Int ?? 10))
      page.style(111, Double(row))
      let heard = Heard(list)
      let request = number(set["to"])
      page.commit(scroll: request)

      // The table gives metrics a literal box. CSS floors the content box at zero, so the
      // borderless list on this page is at least as tall as its bottom padding.
      let content = number(one["rows"]) + CGFloat(below)
      let rawEnd = max(0, content - CGFloat(box))
      XCTAssertEqual(number(one["end"]), rawEnd, name)
      XCTAssertEqual(number(one["offset"]), min(max(0, request), rawEnd), name)
      let viewport = max(box, below)
      XCTAssertEqual(list.bounds.height, CGFloat(viewport), name)
      let want = min(max(0, request), max(0, content - CGFloat(viewport)))
      let first = Int(want) / max(50, row) - 1
      let last = (Int(want) + viewport) / min(row, measured ?? 50) + 1
      let far = heard.rows.filter { !(first...last).contains($0) }
      let isRight = list.contentOffset.y == want && heard.offsets == [want] && heard.scrolls.count <= 1
        && heard.scrolls.allSatisfy { $0 == want } && far.isEmpty && heard.early.isEmpty
      if !isRight { wrong.append("\(name): at \(list.contentOffset.y), not \(want); \(heard.description), far \(far)") }
    }
    XCTAssertTrue(wrong.isEmpty, "\(wrong.count) of \(cases.count):\n" + wrong.joined(separator: "\n"))
  }

  /// A row and the end are where the rows of the whole commit put them. Two rows come, and the 100 pt below the rows go.
  @MainActor
  func testAScrollToARowInACommitCountsWithTheRowsOfThatCommit() throws {
    for (payload, want) in [("1:3:0", 150), ("1:end:0", 450)] as [(String, CGFloat)] {
      let page = try Page(at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: [], padding: "0 0 100px")
      defer { page.close() }
      page.commit(scroll: 420)
      XCTAssertEqual(page.list.contentOffset.y, 420, "SETUP")
      page.padding = "0"
      page.style(110, 12)
      page.scrolls(to: payload)
      let heard = Heard(page.list)
      page.commit()
      XCTAssertEqual(heard.offsets, [want], "\(payload): \(heard.description)")
      XCTAssertEqual(page.list.contentOffset.y, want, "\(payload): \(heard.description)")
    }
  }

  /// Within 24 pt of its end a `stickyToBottom` list follows it, but only a new end or a new box takes it there. The list
  /// moves on its page, and its rows are measured again and are as high as before.
  @MainActor
  func testAListThatOnlyMovesOnItsPageStaysNearItsEnd() throws {
    let page = try Page(
      at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: [.stickyToBottom, .dynamicHeight], padding: "0"
    )
    defer { page.close() }
    page.commit(scroll: 340)
    XCTAssertTrue(page.list.metrics.followsItsEnd, "SETUP")
    XCTAssertEqual(page.list.contentOffset.y, 340, "SETUP")
    let heard = Heard(page.list)
    page.left = 50
    page.commit()
    XCTAssertEqual(page.list.frame.minX, 50, "it is at its new place")
    XCTAssertEqual(page.list.contentOffset.y, 340, "\(heard.description)")
    XCTAssertEqual(heard.scrolls, [])
    page.padding = "0 0 0 5px"
    page.commit()
    XCTAssertEqual(page.list.contentOffset.y, 350, "a new padding is a new box")
  }

  /// The rows are 50 high and the app said 40. They are measured as a finger brings them in, without a commit. The core
  /// limits a scroll of the app by the end it heard last, so it hears of each new one in the same layout.
  @MainActor
  func testAnEndThatAFingerFindsIsKnownBeforeTheNextScrollOfTheApp() throws {
    let page = try Page(at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: .dynamicHeight, padding: "0", item: 40)
    defer { page.close() }
    let list = try XCTUnwrap(page.list)
    var core = list.metrics.maxScroll
    XCTAssertLessThan(core, 350, "SETUP: rows that were not in view yet")
    let onContentSize = list.coreReports.onContentSize
    list.coreReports.onContentSize = { core = $0.height - 150; onContentSize?($0) }
    for _ in 0..<15 {
      list.setContentOffset(CGPoint(x: 0, y: min(list.metrics.maxScroll, list.contentOffset.y + 30)), animated: false)
      list.layoutIfNeeded()
      XCTAssertEqual(core, list.metrics.maxScroll, "at \(list.contentOffset.y)")
    }
    XCTAssertEqual(core, 350, "SETUP: every row was in view")
    list.setContentOffset(.zero, animated: false)
    list.layoutIfNeeded()
    bake_native_node_list_scroll_to(page.doc, page.node, 9999, 0)
    page.host.flushPendingListUpdates()
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 350)
  }

  /// Ten rows of 50 that the app said are 40, all of them measured, in a list that stands at `offset`.
  @MainActor
  private func measuredPage(at offset: CGFloat, below: Int = 0) throws -> Page {
    let page = try Page(
      at: CGRect(x: 0, y: 0, width: 400, height: 500), flags: .dynamicHeight, padding: "0 0 \(below)px", item: 40
    )
    for _ in 0..<15 {
      let next = min(page.list.metrics.maxScroll, page.list.contentOffset.y + 30)
      page.list.setContentOffset(CGPoint(x: 0, y: next), animated: false)
      page.list.layoutIfNeeded()
    }
    XCTAssertEqual(page.list.metrics.maxScroll, 350 + CGFloat(below), "SETUP: every row was in view")
    page.list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
    page.list.layoutIfNeeded()
    return page
  }

  /// The padding of the commit makes the end that the scroll goes to. The scroll starts from where the commit left the list.
  @MainActor
  func testAnAnimatedScrollInACommitStartsWhenTheCommitIsOver() throws {
    for (asked, want) in [(380, 380), (9999, 390)] as [(CGFloat, CGFloat)] {
      let page = try measuredPage(at: 350)
      defer { page.close() }
      let list = try XCTUnwrap(page.list)
      let heard = Heard(list)
      page.padding = "0 0 40px"
      page.commit(scroll: asked, animated: true)
      XCTAssertTrue(list.appScroll.isMoving, "to \(asked): \(heard.description)")
      XCTAssertEqual(list.programmaticScrollTarget?.y, want, "to \(asked)")
      XCTAssertEqual(list.contentOffset.y, 350, "to \(asked)")
      XCTAssertEqual(heard.early, [], "to \(asked)")
      list.appScroll.move(to: 0.3)
      list.standAtAppScroll(isTouched: false)
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, want, "to \(asked)")
      XCTAssertEqual(heard.offsets.last, want, "to \(asked): \(heard.description)")
    }
  }

  /// The list is where the scroll ends. The core counted with its own guess, so it hears the place once.
  @MainActor
  func testAScrollThatMovesNothingAtTheEndOfTheCommitLeavesNoGoal() throws {
    for animated in [true, false] {
      for asked in [390, 9999] as [CGFloat] {
        let page = try measuredPage(at: 390, below: 40)
        defer { page.close() }
        let list = try XCTUnwrap(page.list)
        let heard = Heard(list)
        page.box = 152
        page.padding = "0 0 42px"
        page.commit(scroll: asked, animated: animated)
        let what = "to \(asked), animated \(animated): \(heard.description)"
        XCTAssertFalse(list.appScroll.isMoving, what)
        XCTAssertNil(list.programmaticScrollTarget, what)
        XCTAssertEqual(list.contentOffset.y, 390, what)
        XCTAssertEqual(heard.offsets, [390], what)
        XCTAssertEqual(heard.early, [], what)
      }
    }
  }

  /// The root is smaller than its window and away from its corner. What the list tells the core, what is on the screen and
  /// what a finger finds there are the same rows.
  @MainActor
  func testInASmallerRootTheListSaysWhereItsRowsAre() throws {
    let window = UIView(frame: CGRect(x: 0, y: 0, width: 800, height: 1200))
    let page = try Page(
      at: CGRect(x: 60, y: 200, width: 400, height: 500), flags: [], padding: "10px 20px 30px 40px", border: 2
    )
    defer { page.close() }
    window.addSubview(page.page)
    let list = try XCTUnwrap(page.list)
    var places: [Int: CGPoint] = [:]
    let onSlotLayout = list.coreReports.onSlotLayout
    list.coreReports.onSlotLayout = { slot, row, origin in
      places[row] = origin
      onSlotLayout?(slot, row, origin)
    }
    let heard = Heard(list)
    // Two parts of a commit and a scroll. Row 0 goes under the border.
    page.padding = "10px 20px 60px 41px"
    page.style(110, 12)
    page.commit(scroll: 20)
    XCTAssertEqual(heard.offsets, [20])
    for row in 0...2 {
      let place = try XCTUnwrap(places[row], "row \(row)")
      let cell = try XCTUnwrap(list.cellForItem(at: [0, row]), "row \(row)")
      XCTAssertEqual(cell.convert(CGPoint.zero, to: window), CGPoint(x: 100 + place.x, y: 320 + place.y - 20), "row \(row)")
    }
    let first = try XCTUnwrap(list.cellForItem(at: [0, 0]))
    func hit(_ x: CGFloat, _ y: CGFloat) -> UIView? { window.hitTest(CGPoint(x: x, y: y), with: nil) }
    XCTAssertTrue(hit(200, 321) === list, "the border")
    XCTAssertTrue(hit(200, 323)?.isDescendant(of: first) == true, "the row below it")
    XCTAssertTrue(hit(110, 323) === list, "the padding beside it")
  }
#endif
}

private func number(_ value: Any?) -> CGFloat { CGFloat((value as? NSNumber)?.doubleValue ?? .nan) }
