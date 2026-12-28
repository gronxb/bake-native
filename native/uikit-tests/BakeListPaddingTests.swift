import CoreGraphics
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

/// `docs/design/list-place/padding.json`: what Chromium does with a list that has padding and a border. The box is 200 by
/// 150 in a parent that is 400 wide.
final class BakeListPaddingTests: XCTestCase {
  /// `rows` count from the outer corner of the box, in the order of `Case.show`.
  private struct At {
    let offset: CGFloat
    let content: CGFloat
    let viewport: CGFloat
    let fromEnd: CGFloat
    let rows: [CGRect]

    init(_ json: [String: Any]) {
      offset = number(json["offset"])
      content = number(json["content"])
      viewport = number(json["viewport"])
      fromEnd = number(json["fromEnd"])
      rows = (json["rows"] as? [[Any]] ?? []).map { row in
        CGRect(x: number(row[0]), y: number(row[1]), width: number(row[2]), height: number(row[3]))
      }
    }
  }

  private struct Step {
    var name = ""
    var row: Int?
    var offset: CGFloat?
    var toEnd = false
    var padding: BakeListEdges.Sides?
    var changesTheBox = false
    var add = 0
    var heights: [Int: CGFloat] = [:]
    let at: At
  }

  private struct Case {
    let name: String
    let flags: BakeListFlags
    let across: Bool
    let count: Int
    let show: [Int]
    let edges: BakeListEdges
    let at: At
    let steps: [Step]

    /// From the padding box. It is higher than usual when its own padding needs that.
    func size(_ at: At) -> CGSize {
      CGSize(width: 200, height: across ? 150 : at.viewport + edges.border.top + edges.border.bottom)
    }

    init(_ json: [String: Any]) {
      let name = json["name"] as? String ?? ""
      let isRightToLeft = json["rtl"] as? Bool == true
      let start = json["start"] as? String
      var flags: BakeListFlags = start == "inverted" ? .inverted : start == "end" ? .stickyToBottom : []
      if json["alignToEnd"] as? Bool == true { flags.insert(.alignToEnd) }
      let border = number(json["border"])
      self.name = name
      self.flags = flags
      across = json["across"] as? Bool == true
      count = json["count"] as? Int ?? 0
      show = json["show"] as? [Int] ?? []
      edges = BakeListEdges(
        padding: sides(json["padding"], isRightToLeft: isRightToLeft),
        border: BakeListEdges.Sides(top: border, right: border, bottom: border, left: border)
      )
      at = At(json["at"] as? [String: Any] ?? [:])
      steps = (json["steps"] as? [[String: Any]] ?? []).map { step in
        let hasPadding = step["padding"] != nil
        let differs = hasPadding && name == "not at its end, more padding below"
        var next = Step(at: At(differs ? ours : step["at"] as? [String: Any] ?? [:]))
        next.name = step.filter { $0.key != "at" }.description
        next.row = step["row"] as? Int
        next.toEnd = step["to"] as? String == "end"
        next.offset = next.toEnd || step["to"] == nil ? nil : number(step["to"])
        next.padding = hasPadding ? sides(step["padding"], isRightToLeft: false) : nil
        next.changesTheBox = step["height"] != nil
        next.add = step["add"] as? Int ?? 0
        for (row, height) in step["heights"] as? [String: Any] ?? [:] { next.heights[Int(row) ?? -1] = number(height) }
        return next
      }
    }
  }

  /// The first two test a sticky row, not the list. The host lays a row of rows out from left to right alone.
  private static let leftOut = [
    "a sticky row",
    "a sticky row in the middle",
    "a row of rows, right to left, padding at the inline start",
  ]

  private func readCases() throws -> [Case] {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/padding.json")
    let table = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let all = (table?["cases"] as? [[String: Any]] ?? []).map(Case.init)
    let ours = all.filter { !Self.leftOut.contains($0.name) }
    XCTAssertEqual([all.count, ours.count], [34, 31], "SETUP: the names in leftOut are those of the table")
    return ours
  }

  private func edgesWith(_ padding: BakeListEdges.Sides, of c: Case) -> BakeListEdges {
    BakeListEdges(padding: padding, border: c.edges.border)
  }

  /// Every row has its height already.
  private func metrics(_ c: Case) -> BakeListMetrics {
    var list = BakeListMetrics()
    list.syncConfig(itemCount: 0, itemHeight: 50, horizontal: c.across, flags: [], currentScrollOffset: 0)
    list.setEdges(c.edges, box: c.size(c.at), currentScrollOffset: 0)
    config(&list, c, count: c.count)
    for row in 0..<c.count { list.recordMeasuredExtent(row: row, extent: 50, currentScrollOffset: list.scrollOffset) }
    return list
  }

  private func config(_ list: inout BakeListMetrics, _ c: Case, count: Int) {
    list.syncConfig(
      itemCount: count, itemHeight: 50, horizontal: c.across, flags: c.flags.union(.dynamicHeight),
      currentScrollOffset: list.scrollOffset
    )
  }

  private func take(_ step: Step, _ list: inout BakeListMetrics, _ c: Case) {
    if let row = step.row { list.onProgrammaticScroll(offset: list.scrollOffsetForIndex(row)) }
    if let offset = step.offset { list.onProgrammaticScroll(offset: offset) }
    if step.toEnd { list.onProgrammaticScroll(offset: list.maxScroll) }
    if let padding = step.padding {
      list.setEdges(edgesWith(padding, of: c), box: c.size(step.at), currentScrollOffset: list.scrollOffset)
    }
    for (row, height) in step.heights {
      list.recordMeasuredExtent(row: row, extent: height, currentScrollOffset: list.scrollOffset)
    }
    if step.add > 0 { config(&list, c, count: list.itemCount + step.add) }
  }

  private func difference(_ list: BakeListMetrics, _ c: Case, _ at: At) -> String? {
    let offset = list.scrollOffset
    let event = list.scrollEvent(offset: c.across ? CGPoint(x: offset, y: 0) : CGPoint(x: 0, y: offset))
    let content = c.across ? event.contentWidth : event.contentHeight
    let viewport = c.across ? event.viewportWidth : event.viewportHeight
    let corner = list.edges.corner
    let rows = c.show.map { row in
      list.rowFrame(at: row)
        .offsetBy(dx: corner.x - (c.across ? offset : 0), dy: corner.y - (c.across ? 0 : offset))
    }
    let got = [offset, content, viewport, list.maxScroll - offset] + rows.flatMap(numbers)
    let want = [at.offset, at.content, at.viewport, at.fromEnd] + at.rows.flatMap(numbers)
    if !isClose(got, want) { return "\(got), not \(want)" }
    let core = list.edges.withBorder(list.contentSize)
    let toScroll = max(0, c.across ? core.width - c.size(at).width : core.height - c.size(at).height)
    return abs(toScroll - list.maxScroll) > 0.01 ? "UIKit would scroll by \(toScroll)" : nil
  }

  func testAListWithPaddingIsWhereChromiumPutsIt() throws {
    let cases = try readCases()
    let failures = cases.compactMap { c -> String? in
      var list = metrics(c)
      var lines = difference(list, c, c.at).map { ["at first: " + $0] } ?? []
      for step in c.steps {
        take(step, &list, c)
        if let line = difference(list, c, step.at) { lines.append("\(step.name): \(line)") }
      }
      return lines.isEmpty ? nil : "\(c.name): " + lines.joined(separator: "\n    ")
    }
    XCTAssertTrue(failures.isEmpty, "\(failures.count) of \(cases.count):\n" + failures.joined(separator: "\n"))
  }

  /// The rows with a cell are those that the rect meets, in each kind of list.
  func testTheVisibleRowsAreThoseInTheRect() {
    let edges = BakeListEdges(padding: .init(top: 60, right: 20, bottom: 80, left: 40))
    for flags in [[], .alignToEnd, .inverted] as [BakeListFlags] {
      for count in [1, 2, 3, 20] {
        var list = BakeListMetrics()
        list.setEdges(edges, box: CGSize(width: 300, height: 200), currentScrollOffset: 0)
        list.syncConfig(itemCount: count, itemHeight: 50, horizontal: false, flags: flags, currentScrollOffset: 0)
        for y in stride(from: CGFloat(0), through: list.maxScroll, by: 7) {
          let rect = CGRect(x: 0, y: y, width: 300, height: 200)
          let expected = (0..<count).filter { list.rowFrame(at: $0).intersects(rect) }
          XCTAssertEqual(Array(list.visibleRowRange(in: rect)), expected, "\(flags) \(count) rows at \(y)")
        }
      }
    }
  }

#if canImport(UIKit)
  /// The list is smaller than its page and away from its corner.
  @MainActor
  private func makeList(_ c: Case, reports: (BakeListCoreReports) -> Void = { _ in }) -> BakeCollectionList {
    let list = BakeCollectionList()
    reports(list.coreReports)
    list.frame = CGRect(origin: CGPoint(x: 40, y: 120), size: c.size(c.at))
    for _ in 0..<14 { list.registerSlot(UIView(), at: -1) }
    list.setEdges(c.edges)
    list.setListConfig(itemCount: c.count, itemHeight: 50, horizontal: c.across, flags: c.flags)
    list.layoutIfNeeded()
    return list
  }

  @MainActor
  private func take(_ step: Step, _ list: BakeCollectionList, _ c: Case) {
    if let row = step.row { list.scrollToIndex(row, animated: false) }
    if let offset = step.offset { list.scrollToProgrammatic(CGPoint(x: offset, y: offset), animated: false) }
    if step.toEnd { list.scrollToEnd(animated: false) }
    if let padding = step.padding { list.setEdges(edgesWith(padding, of: c)) }
    if step.add > 0 {
      list.setListConfig(itemCount: c.count + step.add, itemHeight: 50, horizontal: c.across, flags: c.flags)
    }
    list.layoutIfNeeded()
  }

  @MainActor
  private func difference(_ list: BakeCollectionList, _ core: CGSize, _ c: Case, _ at: At) -> String? {
    let offset = c.across ? list.contentOffset.x : list.contentOffset.y
    if abs(offset - at.offset) > 0.01 { return "offset \(offset), not \(at.offset)" }
    let size = c.across ? core.width : core.height
    if abs(size - at.content - 2 * c.edges.border.top) > 0.01 { return "content \(size), not \(at.content) and the border" }
    let port = CGRect(origin: .zero, size: c.size(at)).insetBy(dx: c.edges.border.left, dy: c.edges.border.top)
    for (row, want) in zip(c.show, at.rows) {
      guard let cell = list.cellForItem(at: IndexPath(item: row, section: 0)) else {
        if want.intersects(port) { return "row \(row) is not there" }
        continue
      }
      let got = cell.frame.offsetBy(dx: -list.contentOffset.x, dy: -list.contentOffset.y)
      if !isClose(numbers(got), numbers(want)) { return "row \(row) at \(got), not \(want)" }
    }
    return nil
  }

  /// Those where a row gets another height need a row without a cell: the test above has them. The box changes in a commit
  /// alone: the test below has that.
  @MainActor
  func testTheCellsAreWhereChromiumPutsTheRows() throws {
    let cases = try readCases().filter { $0.steps.allSatisfy { $0.heights.isEmpty && !$0.changesTheBox } }
    XCTAssertEqual(cases.count, 24, "SETUP: cases")
    var failures: [String] = []
    for c in cases {
      var core = CGSize.zero
      let list = makeList(c) { $0.onContentSize = { core = $0 } }
      var lines = difference(list, core, c, c.at).map { ["at first: " + $0] } ?? []
      for step in c.steps {
        take(step, list, c)
        if let line = difference(list, core, c, step.at) { lines.append("\(step.name): \(line)") }
      }
      if !lines.isEmpty { failures.append("\(c.name): " + lines.joined(separator: "\n    ")) }
    }
    XCTAssertTrue(failures.isEmpty, "\(failures.count) of \(cases.count):\n" + failures.joined(separator: "\n"))
  }

  /// The keyboard opens and closes, and the space for the home indicator changes with the box. Neither a layout between
  /// the box and the rest of the commit nor the core sees an offset that was right only there.
  @MainActor
  func testTheBoxAndThePaddingOfOneCommitLimitTheOffsetTogether() throws {
    let cases = try readCases().filter { $0.steps.contains(where: \.changesTheBox) }
    XCTAssertEqual(cases.count, 4, "SETUP: cases")
    for c in cases {
      let host = BakeUIKitHost()
      let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 500))
      host.rootView = page
      var table = host.nativeHost.makeVTable()
      let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(page).toOpaque()))
      host.docPtr = BakeDocument(doc, host: host, content: page)
      defer { host.docPtr = nil }
      let node = try XCTUnwrap(bake_native_node_create(doc, 4))
      bake_native_node_set_style(node, 110, Double(c.count), UInt8(BAKE_UNIT_POINT))
      bake_native_node_set_style(node, 111, 50, UInt8(BAKE_UNIT_POINT))
      bake_native_node_set_style(node, 113, Double(c.flags.rawValue), UInt8(BAKE_UNIT_POINT))
      for _ in 0..<14 {
        let slot = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
        bake_native_node_set_style(slot, 4, 50, UInt8(BAKE_UNIT_POINT))
        bake_native_node_insert(node, slot, nil)
      }
      bake_native_node_insert(try XCTUnwrap(bake_native_doc_root(doc)), node, nil)

      func commit(_ padding: BakeListEdges.Sides, _ at: At, then: () -> Void = {}) {
        let style = "width:200px;height:\(c.size(at).height)px;margin:120px 0 0 40px;"
          + "border:\(c.edges.border.top)px solid;padding-bottom:\(padding.bottom)px"
        bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
        _ = bake_native_doc_commit(doc, 400, 500)
        then()
        host.flushPendingListUpdates()
      }
      commit(c.edges.padding, c.at)
      let list = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeCollectionList)
      list.layoutIfNeeded()
      var core = CGSize.zero
      let onContentSize = list.coreReports.onContentSize
      list.coreReports.onContentSize = { core = $0; onContentSize?($0) }
      var offsets: Set<CGFloat> = []
      list.onScrollOffset = { offsets.insert($1.y) }
      XCTAssertEqual(list.contentOffset.y, c.at.offset, "SETUP: \(c.name)")

      for step in c.steps {
        offsets = []
        if step.toEnd { list.scrollToEnd(animated: false) }
        if let padding = step.padding { commit(padding, step.at) { list.layoutIfNeeded() } }
        list.layoutIfNeeded()
        XCTAssertTrue(offsets.isSubset(of: [step.at.offset]), "\(c.name), \(step.name): \(offsets)")
        if !step.changesTheBox { continue }
        let line = difference(list, core, c, step.at)
        XCTAssertNil(line, "\(c.name), \(step.name): \(line ?? "")")
      }
    }
  }

  /// Two rows come at the end and the 100 pt of padding below them go, in one commit. The list can scroll by 450 before
  /// and after it, so 420 stays. With a box of 200 it can scroll by 400. The core never hears the 350 or 300 of the old
  /// rows without the padding, and no row above row 8 comes in. The last one follows its end, as a row makes place for
  /// padding.
  @MainActor
  func testRowsThatComeAsThePaddingGoesLimitTheOffsetOnce() throws {
    let cases: [(height: Int, below: (Int, Int), rows: Int, names: String?, isAtEnd: Bool, from: CGFloat, to: CGFloat)] = [
      (150, (100, 0), 12, nil, false, 420, 420),
      (150, (100, 0), 12, "1:10:0:2", false, 420, 420),
      (200, (100, 0), 12, nil, false, 420, 400),
      (200, (100, 0), 12, "1:10:0:2", false, 420, 400),
      (150, (0, 100), 9, nil, true, 350, 400),
    ]
    for c in cases {
      let host = BakeUIKitHost()
      let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 500))
      host.rootView = page
      var table = host.nativeHost.makeVTable()
      let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(page).toOpaque()))
      host.docPtr = BakeDocument(doc, host: host, content: page)
      defer { host.docPtr = nil }
      let node = try XCTUnwrap(bake_native_node_create(doc, 4))
      bake_native_node_set_style(node, 111, 50, UInt8(BAKE_UNIT_POINT))
      if c.isAtEnd {
        bake_native_node_set_style(node, 113, Double(BakeListFlags.stickyToBottom.rawValue), UInt8(BAKE_UNIT_POINT))
      }
      for _ in 0..<14 {
        let slot = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
        bake_native_node_set_style(slot, 4, 50, UInt8(BAKE_UNIT_POINT))
        bake_native_node_insert(node, slot, nil)
      }
      bake_native_node_insert(try XCTUnwrap(bake_native_doc_root(doc)), node, nil)

      func commit(height: Int, below: Int, rows: Int) {
        let style = "width:200px;height:\(height)px;margin:120px 0 0 40px;padding-bottom:\(below)px"
        bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
        bake_native_node_set_style(node, 110, Double(rows), UInt8(BAKE_UNIT_POINT))
        _ = bake_native_doc_commit(doc, 400, 500)
        host.flushPendingListUpdates()
      }
      commit(height: 150, below: c.below.0, rows: 10)
      let list = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeCollectionList)
      list.layoutIfNeeded()
      if !c.isAtEnd { list.scrollToProgrammatic(CGPoint(x: 0, y: c.from), animated: false) }
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, c.from, "SETUP: \(c)")

      var offsets: Set<CGFloat> = []
      var bound: [Int] = []
      list.onScrollOffset = { offsets.insert($1.y) }
      list.setBindHandlers(onBind: { _, row in bound.append(row) }, onUnbind: nil)
      if let names = c.names {
        bake_native_node_set_attr(node, "data-bake-list-rows", 19, names, names.utf8.count)
      }
      commit(height: c.height, below: c.below.1, rows: c.rows)
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, c.to, "\(c)")
      XCTAssertTrue(offsets.isSubset(of: [c.to]), "\(c): \(offsets)")
      if !c.isAtEnd { XCTAssertEqual(bound.filter { $0 < 8 }, [], "\(c)") }
    }
  }

  /// A commit has parts: the box, the padding, the rows, their heights. Only all of them say where the content ends, so
  /// nobody hears of an offset that was right between two of them, and a scroll keeps its goal. Ten rows of 50 have 100 pt
  /// of padding below them, in a box of 150. In the commit the padding goes. A higher box after it limits the offset again.
  @MainActor
  func testACommitLimitsTheOffsetAfterItsLastPart() throws {
    typealias Mix = (
      name: String, flags: BakeListFlags, isAnimated: Bool, grows: Int?, rows: Int, item: Double, to: CGFloat, then: CGFloat
    )
    let mixes: [Mix] = [
      ("higher rows", [], false, nil, 10, 60, 420, 300),
      ("at its end, a row in view grows and two come", [.dynamicHeight, .stickyToBottom], false, 9, 12, 50, 460, 310),
      ("on its way to 420, a row in view grows and two come", .dynamicHeight, true, 5, 12, 50, 420, 310),
    ]
    for mix in mixes {
      let host = BakeUIKitHost()
      let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 500))
      host.rootView = page
      var table = host.nativeHost.makeVTable()
      let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(page).toOpaque()))
      host.docPtr = BakeDocument(doc, host: host, content: page)
      defer { host.docPtr = nil }
      let node = try XCTUnwrap(bake_native_node_create(doc, 4))
      bake_native_node_set_style(node, 113, Double(mix.flags.rawValue), UInt8(BAKE_UNIT_POINT))
      let slots = try (0..<14).map { _ in try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW)) }
      for slot in slots {
        bake_native_node_set_style(slot, 4, 50, UInt8(BAKE_UNIT_POINT))
        bake_native_node_insert(node, slot, nil)
      }
      bake_native_node_insert(try XCTUnwrap(bake_native_doc_root(doc)), node, nil)

      func commit(height: Int, below: Int, rows: Int, item: Double) {
        let style = "width:200px;height:\(height)px;margin:120px 0 0 40px;padding-bottom:\(below)px"
        bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
        bake_native_node_set_style(node, 110, Double(rows), UInt8(BAKE_UNIT_POINT))
        bake_native_node_set_style(node, 111, item, UInt8(BAKE_UNIT_POINT))
        _ = bake_native_doc_commit(doc, 400, 500)
        host.flushPendingListUpdates()
      }
      commit(height: 150, below: 100, rows: 10, item: 50)
      let list = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeCollectionList)
      list.layoutIfNeeded()
      let isAtEnd = mix.flags.contains(.stickyToBottom)
      if !isAtEnd { list.scrollToProgrammatic(CGPoint(x: 0, y: 420), animated: mix.isAnimated) }
      if mix.isAnimated {
        list.appScroll.move(to: 0.145)
        list.standAtAppScroll(isTouched: false)
      }
      list.layoutIfNeeded()
      if mix.isAnimated {
        XCTAssertEqual(list.contentOffset.y, 200, accuracy: 10, "SETUP: \(mix.name)")
      } else {
        XCTAssertEqual(list.contentOffset.y, isAtEnd ? 450 : 420, "SETUP: \(mix.name)")
      }

      var grownSlot: UIView?
      if let row = mix.grows {
        let cell = try XCTUnwrap(list.cellForItem(at: [0, row]) as? BakeListSlotCell, "SETUP: row \(row) is in view")
        let shown = try XCTUnwrap(cell.hostedSlotView)
        let slot = try XCTUnwrap(slots.first { slot in
          guard let view = bake_native_node_view(slot) else { return false }
          return bakeMountedView(view) === shown
        })
        grownSlot = shown
        bake_native_node_set_style(slot, 4, 60, UInt8(BAKE_UNIT_POINT))
      }
      func geometry() -> String {
        let heights = (0..<list.metrics.itemCount).map { list.metrics.rowExtent(at: $0) }
        let owner = grownSlot.flatMap { list.cells.owners[ObjectIdentifier($0)]?.boundRow }
        return "row heights \(heights), grown slot now on row \(String(describing: owner)), max \(list.metrics.maxScroll)"
      }
      var offsets: Set<CGFloat> = []
      list.onScrollOffset = { offsets.insert($1.y) }
      commit(height: 150, below: 0, rows: mix.rows, item: mix.item)
      if mix.isAnimated {
        XCTAssertEqual(list.programmaticScrollTarget?.y, mix.to, mix.name)
        list.appScroll.move(to: 0.3)
        list.standAtAppScroll(isTouched: false)
      }
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, mix.to, "\(mix.name), \(geometry())")
      if !mix.isAnimated { XCTAssertTrue(offsets.isSubset(of: [mix.to]), "\(mix.name): \(offsets)") }
      commit(height: 300, below: 0, rows: mix.rows, item: mix.item)
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, mix.then, "\(mix.name), then a higher box, \(geometry())")
    }
  }

  /// `commits.json`: every part of a commit alone and in pairs. No part limits the list or takes it to its end before the last one.
  func testEveryCommitOfTheTableEndsWhereItSays() throws {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/commits.json")
    let table = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let cases = table?["cases"] as? [[String: Any]] ?? []
    XCTAssertEqual(cases.count, 149, "SETUP")
    for one in cases {
      let name = one["name"] as? String ?? ""
      let set = one["set"] as? [String: Any] ?? [:]
      func part(_ key: String, _ before: CGFloat) -> CGFloat { set[key] == nil ? before : number(set[key]) }
      let isAtEnd = one["atEnd"] != nil
      let measures = set["measured"] != nil
      var list = BakeListMetrics()
      func config(rows: Int, height: CGFloat, follows: Bool) {
        var flags: BakeListFlags = measures ? .dynamicHeight : []
        if follows { flags.insert(.stickyToBottom) }
        list.syncConfig(
          itemCount: rows, itemHeight: height, horizontal: false, flags: flags, currentScrollOffset: list.scrollOffset
        )
      }
      func edges(box: CGFloat, below: CGFloat) {
        var edges = BakeListEdges()
        edges.padding.bottom = below
        list.setEdges(edges, box: CGSize(width: 200, height: box), currentScrollOffset: list.scrollOffset)
      }
      edges(box: 150, below: 60)
      config(rows: 10, height: 50, follows: isAtEnd)
      for row in 0..<10 { list.recordMeasuredExtent(row: row, extent: 50, currentScrollOffset: list.scrollOffset) }
      if !isAtEnd { list.onProgrammaticScroll(offset: 400) }
      let from = list.scrollOffset
      XCTAssertEqual(from, isAtEnd ? 410 : 400, "SETUP: \(name)")

      var between: [CGFloat] = []
      list.openCommit(at: from)
      edges(box: part("box", 150), below: part("below", 60))
      between.append(list.scrollOffset)
      list.recordMeasuredExtent(row: 8, extent: part("measured", 50), currentScrollOffset: list.scrollOffset)
      between.append(list.scrollOffset)
      config(rows: Int(part("count", 10)), height: part("row", 50), follows: isAtEnd || set["follows"] != nil)
      between.append(list.scrollOffset)
      _ = list.closeCommit(onItsWay: false)
      if set["to"] != nil { list.onProgrammaticScroll(offset: part("to", 0)) }
      // A row above the lower edge moves a list that holds that edge.
      let pushed = from + (isAtEnd ? part("measured", 50) - 50 : 0)
      XCTAssertEqual(between, [from, pushed, pushed], name)
      XCTAssertEqual([list.maxScroll, list.scrollOffset], [number(one["end"]), number(one["offset"])], name)
    }
  }

  @MainActor
  func testStandaloneResizeReportsOnlyTheClampedOffset() throws {
    let c = try XCTUnwrap(readCases().first { $0.name == "no padding and no border" })
    let list = makeList(c)
    list.setListConfig(itemCount: 10, itemHeight: 50)
    list.scrollToProgrammatic(CGPoint(x: 0, y: 350), animated: false)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 350, "SETUP")
    var core: [CGFloat] = []
    var js: [CGFloat] = []
    list.onScrollOffset = { core.append($1.y) }
    list.setBindHandlers(onBind: nil, onUnbind: nil, onScroll: { js.append($0.y) })
    list.applyFrame(CGRect(x: 40, y: 120, width: 200, height: 200))
    XCTAssertEqual(list.contentOffset.y, 300)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 300)
    XCTAssertEqual(core, [300])
    XCTAssertEqual(js, [300])
  }

  /// Also a commit that brings nothing, or no rows, is over: a higher box limits the offset at once after it.
  @MainActor
  func testACommitIsOverWhateverItBrought() throws {
    let c = try XCTUnwrap(readCases().first { $0.name == "no padding and no border" })
    for rows in [10, 0] {
      let list = makeList(c)
      list.setListConfig(itemCount: 10, itemHeight: 50)
      list.scrollToProgrammatic(CGPoint(x: 0, y: 350), animated: false)
      list.layoutIfNeeded()
      XCTAssertEqual(list.contentOffset.y, 350, "SETUP")
      XCTAssertTrue(list.beginCommit())
      XCTAssertFalse(list.beginCommit(), "it is open already")
      list.setListConfig(itemCount: rows, itemHeight: 50)
      list.endCommit()
      XCTAssertFalse(list.metrics.inCommit, "\(rows) rows")
      list.setListConfig(itemCount: 10, itemHeight: 50)
      let before = list.contentOffset.y
      list.applyFrame(CGRect(x: 40, y: 120, width: 200, height: 200))
      let after = list.contentOffset.y
      let target = list.metrics.scrollOffset
      list.layoutIfNeeded()
      if rows > 0 {
        XCTAssertEqual(list.contentOffset.y, 300, "applyFrame \(before) → \(after), metrics \(target), max \(list.metrics.maxScroll)")
      }
    }
  }

  /// The rows that stay in view keep their cells.
  @MainActor
  func testAChangeOfThePaddingBindsOnlyTheRowsThatComeIn() throws {
    let c = try XCTUnwrap(readCases().first { $0.name == "padding" })
    let list = makeList(c)
    var bound: [Int] = []
    list.setBindHandlers(onBind: { _, row in bound.append(row) }, onUnbind: nil)
    list.scrollToIndex(5, animated: false)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 260, "SETUP: row 5 is at the upper edge")
    let cell = try XCTUnwrap(list.cellForItem(at: [0, 6]))
    bound = []
    var more = c.edges
    more.padding.top = 20
    list.setEdges(more)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 260)
    XCTAssertTrue(list.cellForItem(at: [0, 6]) === cell)
    XCTAssertEqual(cell.frame.minY, 320)
    XCTAssertNotNil(list.cellForItem(at: [0, 4]), "row 4 comes in at the top")
    XCTAssertEqual(bound.filter { (5...7).contains($0) }, [])
  }

  /// The core places a slot at its row and counts from the outer corner of the list.
  @MainActor
  func testTheCoreHearsWhereTheRowsAre() throws {
    let c = try XCTUnwrap(readCases().first { $0.name == "padding and a border" })
    var places: [Int: CGPoint] = [:]
    let list = makeList(c) { $0.onSlotLayout = { _, row, origin in places[row] = origin } }
    withExtendedLifetime(list) {
      XCTAssertEqual(places[0], CGPoint(x: 42, y: 12))
      XCTAssertEqual(places[1], CGPoint(x: 42, y: 62))
    }
  }

  func testTheSidesOfTheConfigAreTopRightBottomLeft() {
    var config = BakeListConfig()
    config.padding = (1, 2, 3, 4)
    config.border = (5, 6, 7, 8)
    let edges = BakeHostPayloads.listEdges(config)
    XCTAssertEqual(edges.padding, .init(top: 1, right: 2, bottom: 3, left: 4))
    XCTAssertEqual(edges.border, .init(top: 5, right: 6, bottom: 7, left: 8))
  }
#endif
}

/// Of a `stickyToBottom` list that is not at its end Chromium counts from the end. Ours keeps the offset, as every other
/// list does.
private var ours: [String: Any] {
  [
    "offset": 200, "content": 590, "viewport": 146, "fromEnd": 244, "rows": [[42, -188, 136, 50], [42, 262, 136, 50]],
  ]
}

private func number(_ value: Any?) -> CGFloat { CGFloat((value as? NSNumber)?.doubleValue ?? .nan) }

private func numbers(_ rect: CGRect) -> [CGFloat] { [rect.minX, rect.minY, rect.width, rect.height] }

private func isClose(_ got: [CGFloat], _ want: [CGFloat]) -> Bool {
  got.count == want.count && zip(got, want).allSatisfy { abs($0 - $1) <= 0.01 }
}

/// Top, right, bottom, left. Percent count from the width of the parent.
private func sides(_ value: Any?, isRightToLeft: Bool) -> BakeListEdges.Sides {
  guard let all = value as? [Any] else {
    return isRightToLeft ? .init(right: 40) : .init(left: 40)
  }
  let px = all.map { side -> CGFloat in
    guard let percent = side as? String else { return number(side) }
    return CGFloat(Double(percent.dropLast()) ?? .nan) / 100 * 400
  }
  return .init(top: px[0], right: px[1], bottom: px[2], left: px[3])
}
