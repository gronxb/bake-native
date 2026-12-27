#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// Each row in view has a slot, whatever number of slots a List starts with. The list asks JavaScript for the slots that
/// it lacks: it names a slot that is not there yet for the row that needs it.
final class BakeListGrowingSlotsTests: XCTestCase {
  /// The slots of the renderers: an ask gives as many slots and a quarter more, and a new slot shows its named row first.
  @MainActor
  private final class Page {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    let list = BakeCollectionList()
    private(set) var slots: [UIView] = []
    private var shown: [Int: Int] = [:]
    private(set) var named: [Int: Int] = [:]
    private(set) var drawn: [Int: Int] = [:]
    private(set) var binds: [[Int]] = []
    private(set) var asks = 0
    private(set) var renders = 0
    private var capacity: Int
    private var isRendering = false
    /// Off: a render waits for `render()`.
    private let answers: Bool
    private let high: CGFloat
    private let rows: Int

    init(rows: Int = 400, slots: Int = 3, flags: BakeListFlags, estimate: CGFloat, high: CGFloat, answers: Bool = true) {
      capacity = slots
      self.answers = answers
      self.high = high
      self.rows = rows
      list.setBindHandlers(
        onBind: { [weak self] slot, row in self?.bind(slot, row) }, onUnbind: nil,
        onAskForSlot: { [weak self] slot, row in self?.ask(slot, row) }
      )
      render()
      list.setListConfig(itemCount: rows, itemHeight: estimate, flags: flags)
      list.applyFrame(CGRect(x: 40, y: 120, width: 300, height: 200))
      window.addSubview(list)
      window.isHidden = false
    }

    private func bind(_ slot: Int, _ row: Int) {
      if slot == BakeEventFlagDecoder.listAsksForItems { return }
      XCTAssertLessThan(slot, slots.count, "a bind is for a slot that is there")
      binds.append([slot, row])
      draw(slot, row)
    }

    private func ask(_ slot: Int, _ row: Int) {
      asks += 1
      named[slot] = row
      // From the ask on: an inverted list gives the first slots, which JavaScript has drawn already, to other rows.
      drawn[row] = nil
      if slot >= capacity { capacity = slot + 1 + (slot + 4) / 4 }
      if !answers || isRendering { return }
      isRendering = true
      DispatchQueue.main.async { [weak self] in
        self?.isRendering = false
        self?.render()
      }
    }

    private func draw(_ slot: Int, _ row: Int) {
      if shown.updateValue(row, forKey: slot) == row { return }
      drawn[row, default: 0] += 1
      slots[slot].frame.size = CGSize(width: 300, height: high)
    }

    func render() {
      renders += 1
      while slots.count < min(capacity, rows) {
        let slot = UIView()
        slots.append(slot)
        draw(slots.count - 1, named[slots.count - 1] ?? slots.count - 1)
        list.registerSlot(slot, at: slots.count - 1)
      }
      list.syncDynamicSlotMeasurements()
    }

    func frames(_ count: Int) {
      for _ in 0..<count { RunLoop.main.run(until: Date(timeIntervalSinceNow: 1.0 / 60)) }
    }

    func scroll(to offset: CGFloat) {
      list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
      frames(10)
    }

    /// The rows in view that no slot shows.
    var blank: [Int] {
      list.visibleCells.compactMap { cell in
        guard cell.frame.intersects(list.bounds), let row = list.indexPath(for: cell)?.item else { return nil }
        let slot = (cell as? BakeListSlotCell)?.hostedSlotView
        return slot != nil && (cell as? BakeListSlotCell)?.boundRow == row ? nil : row
      }.sorted()
    }
  }

  @MainActor
  func testEachRowInViewHasASlotWhateverTheFirstNumberIs() {
    let cases: [(String, BakeListFlags, CGFloat, CGFloat)] = [
      ("one height", [], 20, 20),
      ("as high as the estimate", .dynamicHeight, 20, 20),
      ("lower than the estimate", .dynamicHeight, 40, 15),
      ("stickyToBottom", [.dynamicHeight, .stickyToBottom], 20, 20),
      ("from the last row to the first", [.dynamicHeight, .inverted], 20, 20),
    ]
    for (what, flags, estimate, high) in cases {
      let page = Page(flags: flags, estimate: estimate, high: high)
      defer { page.window.isHidden = true }
      page.frames(20)
      XCTAssertEqual(page.blank, [], "\(what): rows without a slot")
      XCTAssertEqual(page.named.values.filter { page.drawn[$0, default: 0] > 1 }.sorted(), [], "\(what): named rows that are drawn twice")
      if estimate == high { XCTAssertEqual(page.asks, 7, "\(what): 10 rows in view and 3 slots, asked for once") }
      let before = page.renders
      for offset: CGFloat in [910, 5000, 105] {
        page.scroll(to: offset)
        XCTAssertEqual(page.blank, [], "\(what): at \(offset)")
      }
      XCTAssertLessThanOrEqual(page.renders, before + 1, "\(what): a scroll finds the slots")
    }
  }

  @MainActor
  func testRowsThatStandAtTheEndOfTheListHaveTheirSlots() {
    let page = Page(rows: 8, flags: [.dynamicHeight, .alignToEnd], estimate: 20, high: 20)
    defer { page.window.isHidden = true }
    page.frames(20)
    let end = page.list.visibleCells.map { $0.frame.maxY - page.list.bounds.minY }.max()
    XCTAssertEqual(end ?? 0, 200, accuracy: 0.5, "the last of 8 rows is at the end of the 200")
    XCTAssertEqual(page.blank, [], "rows without a slot")
    XCTAssertEqual(page.slots.count, 8, "slots")
    XCTAssertEqual(page.asks, 5, "asked for once")
  }

  /// JavaScript drew row i in slot i, so the first binds bring no commit. The page has 3 slots and makes those that the
  /// list asks for.
  @MainActor
  func testTheFirstScreenOfAPageFillsWithoutAnotherCommit() throws {
    for (what, flags) in [("one height", BakeListFlags()), ("dynamic", .dynamicHeight)] {
      let js = """
        var root = __bn.root(), list = __bn.create(4), slots = 0;
        __bn.style(list, 3, 280, 0);
        __bn.style(list, 4, 200, 0);
        __bn.style(list, 110, 400, 0);
        __bn.style(list, 111, 20, 0);
        __bn.style(list, 113, \(flags.rawValue), 0);
        __bn.handlers(list, 2);
        function grow(count) {
          for (; slots < count; slots++) {
            var slot = __bn.create(0);
            __bn.style(slot, 3, 280, 0);
            __bn.style(slot, 4, 20, 0);
            __bn.insert(list, slot, null);
          }
          __bn.commit();
        }
        __bn.insert(root, list, null);
        globalThis.__bnDispatch = function(key, type, payload) {
          var slot = Math.floor(payload / 16777216);
          if (type === "bind" && slot !== 0xffff && slot >= slots) grow(slot + 1);
        };
        grow(3);
      """
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-list-grows-\(UUID().uuidString)")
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
      defer {
        root.destroy()
        window.isHidden = true
      }
      root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
      func list(in view: UIView) -> BakeCollectionList? {
        (view as? BakeCollectionList) ?? view.subviews.lazy.compactMap { list(in: $0) }.first
      }
      let page = try XCTUnwrap(list(in: root))
      for _ in 0..<20 { RunLoop.main.run(until: Date(timeIntervalSinceNow: 1.0 / 60)) }
      let shown = page.visibleCells.compactMap { ($0 as? BakeListSlotCell)?.hostedSlotView == nil ? nil : page.indexPath(for: $0)?.item }
      XCTAssertEqual(shown.sorted(), Array(0..<10), "\(what): the rows in view that have a slot")
      XCTAssertEqual(page.registeredSlotCount, 10, "\(what): slots")
    }
  }

  @MainActor
  func testASlowRenderIsAskedForOnceAndALargerViewAsksAgain() {
    let page = Page(flags: [], estimate: 20, high: 20, answers: false)
    defer { page.window.isHidden = true }
    page.frames(10)
    XCTAssertEqual(page.asks, 7, "10 rows in view and 3 slots")
    XCTAssertEqual(page.named.values.sorted(), Array(3...9), "each new slot is for a row that lacks one")
    for step in 1...5 { page.scroll(to: CGFloat(20 * step)) }
    XCTAssertEqual(page.asks, 7, "the render is on its way")
    page.list.applyFrame(CGRect(x: 40, y: 120, width: 300, height: 400))
    page.frames(10)
    XCTAssertEqual(page.asks, 7 + 17, "20 rows in view")
    page.render()
    page.list.layoutIfNeeded()
    XCTAssertEqual(page.blank, [], "the layout after the commit shows them")
    page.frames(10)
    XCTAssertEqual([page.renders, page.asks], [2, 7 + 17], "one render")
  }

  /// JavaScript makes no more slots here. A row that is in view keeps the one that it has.
  @MainActor
  func testAVisibleRowKeepsItsSlotHoweverManyRowsLackOne() {
    for flags in [BakeListFlags(), .dynamicHeight] {
      let page = Page(slots: 6, flags: flags, estimate: 20, high: 20, answers: false)
      defer { page.window.isHidden = true }
      page.frames(10)
      XCTAssertEqual(Set(page.binds), Set((0..<6).map { [$0, $0] }), "\(flags): no slot is bound to a second row")
      XCTAssertEqual(page.blank, [6, 7, 8, 9], "\(flags)")
      page.scroll(to: 40)
      XCTAssertTrue(Set(page.blank).isDisjoint(with: 2..<6), "\(flags): \(page.blank) have no slot")
      XCTAssertEqual(page.blank.count, 4, "\(flags): the two slots of rows 0 and 1 are in use again")
    }
  }

  /// JavaScript is slow, or its page never makes more slots: a layout that finds nothing new does not ask the core.
  @MainActor
  func testAListThatWaitsForItsSlotsAsksTheCoreOnce() {
    let page = Page(flags: [], estimate: 20, high: 20, answers: false)
    defer { page.window.isHidden = true }
    page.frames(10)
    for _ in 0..<10 {
      page.list.setNeedsLayout()
      page.list.layoutIfNeeded()
    }
    XCTAssertEqual([page.list.slotNeed.questions, page.asks], [1, 7], "10 rows in view and 3 slots")
    page.list.applyFrame(CGRect(x: 40, y: 120, width: 300, height: 220))
    page.frames(10)
    XCTAssertEqual([page.list.slotNeed.questions, page.asks], [2, 7 + 8], "11 rows in view")
  }

  /// The first commit says that 4 rows are in view, not the 10 of the estimate. The 10 cells stand until the next layout.
  @MainActor
  func testACommitThatChangesHeightsAsksForTheRowsOfTheNextLayout() {
    let page = Page(flags: .dynamicHeight, estimate: 20, high: 20, answers: false)
    defer { page.window.isHidden = true }
    for slot in page.slots { slot.frame.size = .zero }
    page.list.layoutIfNeeded()
    XCTAssertEqual([page.list.visibleCells.count, page.asks], [10, 0], "SETUP: no slot has a height yet")
    for slot in page.slots { slot.frame.size = CGSize(width: 300, height: 60) }
    page.list.syncDynamicSlotMeasurements()
    page.frames(10)
    XCTAssertEqual(page.list.visibleCells.count, 4, "SETUP")
    XCTAssertEqual([page.asks, page.named[3] ?? -1], [1, 3], "one row lacks a slot")
  }

  /// The first heights are those of the estimate, so they move no row. The padding or the box of the same commit does: 5
  /// rows are in view after it, and the 10 cells of before stand until the next layout.
  @MainActor
  func testACommitThatChangesThePaddingOrTheBoxAsksForTheRowsOfTheNextLayout() {
    for (what, top, height) in [("padding", 100, 200), ("box and padding", 40, 140), ("box", 0, 100)] as [(String, CGFloat, CGFloat)] {
      let page = Page(flags: .dynamicHeight, estimate: 20, high: 20, answers: false)
      defer { page.window.isHidden = true }
      for slot in page.slots { slot.frame.size = .zero }
      page.list.layoutIfNeeded()
      XCTAssertEqual([page.list.visibleCells.count, page.asks], [10, 0], "SETUP: \(what): no slot has a height yet")
      for slot in page.slots { slot.frame.size = CGSize(width: 300, height: 20) }
      // The order of a commit of the host: the edges are named, the box comes, then the edges and the heights.
      let edges = BakeListEdges(padding: .init(top: top))
      page.list.nextEdges = edges
      page.list.applyFrame(CGRect(x: 40, y: 120, width: 300, height: height))
      page.list.setEdges(edges)
      page.list.syncDynamicSlotMeasurements()
      page.frames(10)
      XCTAssertEqual(page.list.visibleCells.count, 5, "SETUP: \(what)")
      XCTAssertEqual(page.named, [3: 3, 4: 4], "\(what): two rows lack a slot")
    }
  }

  /// By the estimate more rows are in view than there are slots. The ones that have a slot say that 2 are.
  @MainActor
  func testAnEstimateThatIsTooLowAsksForNothing() {
    let page = Page(slots: 24, flags: .dynamicHeight, estimate: 5, high: 100)
    defer { page.window.isHidden = true }
    page.frames(20)
    XCTAssertEqual(page.blank, [])
    XCTAssertEqual([page.asks, page.slots.count], [0, 24])
  }

  /// Of rows without a height more and more fit into the view. The list looks at them with the slots it has.
  @MainActor
  func testRowsOfHeight0AskForNoSlots() {
    let page = Page(slots: 24, flags: .dynamicHeight, estimate: 50, high: 0)
    defer { page.window.isHidden = true }
    for _ in 0..<100 where page.list.metrics.emptyRows < 400 || page.list.metrics.markedRows > 0 {
      page.frames(1)
      page.list.syncDynamicSlotMeasurements()
    }
    page.frames(10)
    XCTAssertEqual(page.list.metrics.emptyRows, 400, "each row was looked at")
    XCTAssertEqual([page.asks, page.slots.count], [0, 24])
  }
}
#endif
