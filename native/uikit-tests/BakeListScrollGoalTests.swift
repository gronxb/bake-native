import CoreGraphics
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit
#endif

/// A scroll of the app ends at its row, also when rows become another height on the way.
final class BakeListScrollGoalTests: XCTestCase {
  /// 100 rows with an estimate of 40 in a view of 200.
  private func rows(_ flags: BakeListFlags = .dynamicHeight) -> BakeListMetrics {
    var list = BakeListMetrics()
    list.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
    list.syncConfig(itemCount: 100, itemHeight: 40, horizontal: false, flags: flags, currentScrollOffset: 0)
    return list
  }

  /// The place in each frame of 1/60 s. Rows that come into view get `height`.
  private func way(to goal: BakeListScrollGoal, in list: inout BakeListMetrics, height: CGFloat) -> [CGFloat] {
    var goal = goal
    var places = [goal.current]
    var frame = 0
    repeat {
      // Lower rows bring more rows into view in the same frame.
      var changed = true
      while changed {
        changed = false
        for row in list.visibleRowRange(in: CGRect(x: 0, y: goal.current, width: 300, height: 200)) {
          let now = goal.current
          let next = list.recordMeasuredExtent(
            row: row, extent: height, currentScrollOffset: now, onItsWay: goal.isMoving
          )
          guard next.changed else { continue }
          goal.follow(list, contentMovedBy: next.nextScrollOffset - now)
          changed = true
        }
      }
      if frame > 0 { places.append(goal.current) }
      frame += 1
      goal.move(to: Double(frame) / 60)
    } while frame < 40
    return places
  }

  private func scroll(_ place: BakeListScrollGoal.Place, in list: BakeListMetrics, from start: CGFloat = 0)
    -> BakeListScrollGoal
  {
    var goal = BakeListScrollGoal(place, offset: start + 1, from: start, animated: true)
    goal.follow(list, contentMovedBy: 0)
    return goal
  }

  /// What a film of `setContentOffset(_:animated: true)` showed on iOS 26.4: 0 to 20 rows in 18 frames.
  func testWithoutAChangeTheWayIsTheOneOfUIKit() {
    var goal = BakeListScrollGoal(.offset, offset: 20, from: 0, animated: true)
    let film: [CGFloat] = [
      0.15, 0.6, 1.34, 2.34, 3.57, 5.0, 6.58, 8.27, 10.0, 11.73, 13.42, 15.0, 16.43, 17.66, 18.66, 19.4, 19.85, 20.0,
    ]
    for (i, seen) in film.enumerated() {
      goal.move(to: Double(i + 1) / 60)
      XCTAssertEqual(goal.current, seen, accuracy: 0.01, "frame \(i + 1)")
    }
    XCTAssertFalse(goal.isMoving)
  }

  func testTheWayEndsAtItsPlaceWithoutAJumpAndNeverGoesBack() {
    for place in [BakeListScrollGoal.Place.row(20), .row(99), .end] {
      for height: CGFloat in [20, 40, 50, 90] {
        var list = rows()
        let places = way(to: scroll(place, in: list), in: &list, height: height)
        let end = place == .row(20) ? list.rowOrigin(at: 20) : list.maxScroll
        XCTAssertEqual(places.last!, end, accuracy: 0.5, "\(place), \(height)")
        let steps = zip(places, places.dropFirst()).map { $1 - $0 }
        // The end of lower rows can move above the list while it is there, and it cannot stay below its end.
        XCTAssertLessThanOrEqual(steps.filter { $0 < 0 }.count, place == .row(20) || height > 20 ? 0 : 1, "back")
        XCTAssertGreaterThanOrEqual(Set(places).count, 16, "\(place), \(height)")
        // The fastest frame of UIKit's curve is a 23rd of the way.
        XCTAssertLessThan(steps.max()!, end / 5, "\(place), \(height): a jump")
      }
    }
  }

  /// Rows above the view push it down while they get their heights.
  func testTheWayUpEndsAtItsRowToo() {
    for height: CGFloat in [20, 90] {
      var list = rows()
      let places = way(to: scroll(.row(10), in: list, from: 3000), in: &list, height: height)
      XCTAssertEqual(places.last!, list.rowOrigin(at: 10), accuracy: 0.5, "\(height)")
    }
  }

  /// A goal that only knows its first offset stops short, so the checks above can fail.
  func testAFixedOffsetMissesTheRow() {
    var list = rows()
    let places = way(to: BakeListScrollGoal(.offset, offset: 800, from: 0, animated: true), in: &list, height: 50)
    XCTAssertEqual(list.rowOrigin(at: 20) - places.last!, 200, accuracy: 0.5)
  }

  func testRowsThatComeOrGoTakeTheGoalAlong() {
    let list = rows()
    let front = BakeListRows(edits: [0, 0, 2], oldRow: 0, newRow: 2)
    var row = scroll(.row(20), in: list)
    row.rowsChanged(front, followsEnd: false)
    XCTAssertEqual(row.place, .row(22))
    row.rowsChanged(nil, followsEnd: false)
    XCTAssertEqual(row.place, .row(22), "rows at the end")
    row.rowsChanged(BakeListRows(edits: [22, 1, 0], oldRow: 0, newRow: 0), followsEnd: false)
    XCTAssertEqual(row.place, .offset, "its row left")
    for follows in [true, false] {
      var end = scroll(.end, in: list)
      end.rowsChanged(nil, followsEnd: follows)
      XCTAssertEqual(end.place, follows ? .end : .offset)
    }
  }

  func testEachChangeIsReportedOnce() {
    var reports = BakeListReports()
    let slot = NSObject()
    XCTAssertTrue(reports.offsetChanged(to: CGPoint(x: 0, y: 5)))
    XCTAssertFalse(reports.offsetChanged(to: CGPoint(x: 0, y: 5.005)))
    XCTAssertTrue(reports.contentSizeChanged(to: .zero), "nothing was reported before")
    XCTAssertFalse(reports.contentSizeChanged(to: .zero))
    XCTAssertTrue(reports.slotChanged(ObjectIdentifier(slot), row: 1, origin: .zero))
    XCTAssertFalse(reports.slotChanged(ObjectIdentifier(slot), row: 1, origin: .zero))
    XCTAssertTrue(reports.slotChanged(ObjectIdentifier(slot), row: 2, origin: .zero))
    reports.forget(ObjectIdentifier(slot))
    XCTAssertTrue(reports.slotChanged(ObjectIdentifier(slot), row: 2, origin: .zero))
  }

#if canImport(UIKit)
  /// 40 rows of 50 in a list of 300 x 200 that is offset in its window.
  @MainActor
  private func makeList(flags: BakeListFlags = [], rows: Int = 40, estimate: CGFloat = 50, viewport: CGFloat = 200)
    -> (window: UIWindow, list: BakeCollectionList)
  {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    let list = BakeCollectionList()
    list.frame = CGRect(x: 40, y: 120, width: 300, height: viewport)
    window.addSubview(list)
    window.isHidden = false
    for _ in 0..<10 { list.registerSlot(UIView(), at: -1) }
    list.setListConfig(itemCount: rows, itemHeight: estimate, flags: flags)
    list.layoutIfNeeded()
    return (window, list)
  }

  /// Each row that comes into view gets `height`, until no other one does.
  @MainActor
  private func measure(_ list: BakeCollectionList, height: CGFloat, empty: Int? = nil) {
    for _ in 0..<10 {
      for case let cell as BakeListSlotCell in list.visibleCells {
        cell.hostedSlotView?.bakeLayoutFrame = CGRect(
          x: 0, y: 0, width: 300, height: cell.boundRow == empty ? 0 : height
        )
      }
      list.syncDynamicSlotMeasurements()
      list.setNeedsLayout()
      list.layoutIfNeeded()
    }
  }

  /// Rows came or went, and `kept` is the row that the core chose.
  @MainActor
  private func change(_ list: BakeCollectionList, _ edits: [Int], kept: Int) throws -> BakeListRows {
    let all = BakeListRows(edits: edits, oldRow: kept, newRow: 0)
    let rows = BakeListRows(edits: edits, oldRow: kept, newRow: try XCTUnwrap(all.rowAfter(kept)))
    list.applyRows(rows, count: rows.countAfter(40))
    return rows
  }

  @MainActor
  private func step(_ list: BakeCollectionList, to time: TimeInterval) {
    list.appScroll.move(to: time)
    list.standAtAppScroll()
    list.layoutIfNeeded()
  }

  @MainActor
  func testTheListIsWhereItsScrollHasIt() {
    let (window, list) = makeList()
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    step(list, to: 0.15)
    XCTAssertEqual(list.contentOffset.y, 500, accuracy: 0.5, "half of the way")
    step(list, to: 0.3)
    XCTAssertEqual(list.contentOffset.y, 1000, accuracy: 0.5)
    XCTAssertNil(list.appScroll.goal, "it is there")
    list.setNeedsLayout()
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 1000, accuracy: 0.5)
  }

  /// A finger, a fling or UIKit's own scroll moves the list: from then on it is theirs.
  @MainActor
  func testAScrollOfTheReaderEndsTheGoal() {
    let (window, list) = makeList()
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    step(list, to: 0.15)
    list.contentOffset.y -= 30
    list.layoutIfNeeded()
    XCTAssertNil(list.appScroll.goal)
    XCTAssertEqual(list.contentOffset.y, 470, accuracy: 0.5)
    step(list, to: 0.3)
    XCTAssertEqual(list.contentOffset.y, 470, accuracy: 0.5, "nothing takes it on")
  }

  /// The list is at its row, but the rows there have no height yet: a chat that opens at its last message while
  /// newer ones come. They are higher than the estimate, so the last row can go up only when they are known.
  @MainActor
  func testRowsThatComeBeforeTheHeightsLeaveTheGoalOfAScrollWithoutAnimation() throws {
    for flags in [BakeListFlags.dynamicHeight, [.dynamicHeight, .inverted]] {
      for (row, kept) in [(39, 37), (20, 20)] {
        for edits in [[0, 0, 2], [40, 0, 2]] {
          let (window, list) = makeList(flags: flags)
          defer { window.isHidden = true }
          list.scrollToIndex(row, animated: false)
          list.layoutIfNeeded()
          XCTAssertNotNil(list.appScroll.goal, "SETUP: no row has its height")
          let now = try XCTUnwrap(change(list, edits, kept: kept).rowAfter(row))
          list.layoutIfNeeded()
          measure(list, height: 90)
          let what = "inverted \(flags.contains(.inverted)), row \(row), \(edits)"
          XCTAssertEqual(list.metrics.rowExtent(at: now), 90, "SETUP: \(what)")
          XCTAssertEqual(list.contentOffset.y, list.metrics.scrollOffsetForIndex(now), accuracy: 0.5, what)
          XCTAssertNil(list.appScroll.goal, "it is there: \(what)")
        }
      }
    }
  }

  @MainActor
  func testAScrollWithoutAnimationEndsWhenItsRowGoes() throws {
    for flags in [BakeListFlags.dynamicHeight, [.dynamicHeight, .inverted]] {
      let (window, list) = makeList(flags: flags)
      defer { window.isHidden = true }
      list.scrollToIndex(20, animated: false)
      list.layoutIfNeeded()
      XCTAssertNotNil(list.appScroll.goal, "SETUP: no row has its height")
      _ = try change(list, [20, 1, 0], kept: 21)
      XCTAssertNil(list.appScroll.goal, "inverted \(flags.contains(.inverted))")
    }
  }

  /// `docs/design/list-place/goals.json`.
  private struct Goals: Decodable {
    struct Case: Decodable {
      let name: String
      let inverted: Bool
      let goal: Int
      let edits: [Int]
      let keep: [Int]
      let count: Int
      let row: Int
      let top: CGFloat
    }
    let viewport: CGFloat
    let estimate: CGFloat
    let height: CGFloat
    let rows: Int
    let cases: [Case]
  }

  /// What a scroll goes to when rows change before their heights are known.
  @MainActor
  func testAScrollEndsWhereTheTableSays() throws {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/goals.json")
    let table = try JSONDecoder().decode(Goals.self, from: Data(contentsOf: file))
    XCTAssertEqual(table.cases.count, 14)
    for c in table.cases {
      let flags: BakeListFlags = c.inverted ? [.dynamicHeight, .inverted] : .dynamicHeight
      let (window, list) = makeList(
        flags: flags, rows: table.rows, estimate: table.estimate, viewport: table.viewport
      )
      defer { window.isHidden = true }
      if c.goal < 0 {
        list.scrollToProgrammatic(CGPoint(x: 0, y: list.metrics.maxScroll), animated: false)
      } else {
        list.scrollToIndex(c.goal, animated: false)
      }
      list.layoutIfNeeded()
      XCTAssertNotNil(list.appScroll.goal, "SETUP: no row has its height: \(c.name)")
      if c.edits.isEmpty {
        list.setListConfig(itemCount: c.count, itemHeight: table.estimate, flags: flags)
      } else {
        list.applyRows(BakeListRows(edits: c.edits, oldRow: c.keep[0], newRow: c.keep[1]), count: c.count)
      }
      list.layoutIfNeeded()
      measure(list, height: table.height)
      let top = list.metrics.rowOrigin(at: c.row) - list.contentOffset.y
      XCTAssertEqual(top, c.top, accuracy: 0.5, c.name)
      XCTAssertNil(list.appScroll.goal, "it is over: \(c.name)")
    }
  }

  /// A row that is 0 high has its height too.
  @MainActor
  func testAScrollIsOverWhenARowInViewIsMeasuredAndEmpty() {
    let (window, list) = makeList(flags: .dynamicHeight)
    defer { window.isHidden = true }
    list.scrollToIndex(39, animated: false)
    list.layoutIfNeeded()
    XCTAssertNotNil(list.appScroll.goal, "SETUP: no row has its height")
    measure(list, height: 90, empty: 38)
    XCTAssertEqual(list.metrics.rowExtent(at: 38), 0, "SETUP")
    XCTAssertNil(list.appScroll.goal)
    XCTAssertEqual(list.contentOffset.y, list.metrics.maxScroll, accuracy: 0.5)
  }

  /// A `stickyToBottom` list at its end goes to the new end, not to the row that was the last one.
  @MainActor
  func testAListThatFollowsItsEndGoesToTheNewEnd() throws {
    let (window, list) = makeList(flags: [.dynamicHeight, .stickyToBottom])
    defer { window.isHidden = true }
    list.scrollToIndex(39, animated: false)
    _ = try change(list, [40, 0, 6], kept: 37)
    list.layoutIfNeeded()
    measure(list, height: 90)
    XCTAssertEqual(list.metrics.rowExtent(at: 45), 90, "SETUP")
    XCTAssertEqual(list.contentOffset.y, list.metrics.maxScroll, accuracy: 0.5)
  }

  @MainActor
  func testAnotherScrollReplacesTheGoal() {
    let (window, list) = makeList()
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    step(list, to: 0.15)
    list.scrollToIndex(2, animated: false)
    step(list, to: 0.3)
    XCTAssertEqual(list.contentOffset.y, 100, accuracy: 0.5)
  }
#endif
}
