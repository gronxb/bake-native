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

  private func table() throws -> Table {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/cases.json")
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: file))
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

  func testTheListIsWhereChromiumHasIt() throws {
    let table = try table()
    XCTAssertEqual(table.cases.count, 48)
    for c in table.cases {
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

  @MainActor
  func testAnAnimatedScrollToIndexGoesOnToItsRow() {
    let (window, list) = makeList(at: 225)
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    frames(5) {}
    let before = list.contentOffset.y
    XCTAssertGreaterThan(before, 225, "SETUP: the scroll runs")
    XCTAssertLessThan(before, 1000, "SETUP: the scroll runs")
    addTwoRowsAtTheFront(of: list)
    list.layoutIfNeeded()
    var last = before + 100
    var jumps = 0
    frames(90) {
      if list.contentOffset.y < last - 1 { jumps += 1 }
      last = list.contentOffset.y
    }
    XCTAssertEqual(jumps, 0, "it never goes back")
    XCTAssertEqual(list.contentOffset.y, 1100, accuracy: 0.5, "row 20 is row 22 now")
  }
#endif
}
