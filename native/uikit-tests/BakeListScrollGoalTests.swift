import CoreGraphics
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit
#endif

extension BakeListRows {
  /// The new index of an old row, or nil when it went.
  func rowAfter(_ row: Int) -> Int? {
    let place = BakeListScrollGoal.Place.row(row).after(self, count: .max, staysAtStart: false)
    return if case .row(let now) = place { now } else { nil }
  }
}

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
  private func step(_ list: BakeCollectionList, to time: TimeInterval, isTouched: Bool = false) {
    list.appScroll.move(to: time)
    list.standAtAppScroll(isTouched: isTouched)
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
    let histories: [History]
  }

  /// Rule 8 step by step.
  private struct History: Decodable {
    struct Step: Decodable {
      let view: CGFloat?
      let row: Int?
      let end: Bool?
      let offset: CGFloat?
      let reader: CGFloat?
      let edits: [Int]?
      let keep: [Int]?
      let count: Int?
      let measure: CGFloat?
      let heights: [String: CGFloat]?
    }
    let name: String
    let count: Int
    let estimate: CGFloat
    let sticky: Bool?
    let inverted: Bool?
    let fixed: Bool?
    let steps: [Step]
    /// The history is for a screen with this many pixels for each point.
    let pixels: CGFloat?
    let expected: CGFloat
    /// With 2 or 3 pixels for each point an offset loses less than a point.
    let exact: CGFloat?

    /// UIKit puts a list on whole pixels. With 3 of them for each point, 240.5 becomes 240.67: that is two pixels
    /// from the edge at 240, and the history is about one.
    func fits(scale: CGFloat) -> Bool {
      steps.compactMap(\.offset).allSatisfy { abs($0 * scale - ($0 * scale).rounded()) < 0.01 }
    }
  }

  private func goals() throws -> Goals {
    let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let file = repository.appendingPathComponent("docs/design/list-place/goals.json")
    return try JSONDecoder().decode(Goals.self, from: Data(contentsOf: file))
  }

  @MainActor
  private func measure(_ list: BakeCollectionList, _ heights: [String: CGFloat]) {
    for case let cell as BakeListSlotCell in list.visibleCells {
      guard let height = heights[String(cell.boundRow)] else { continue }
      cell.hostedSlotView?.bakeLayoutFrame = CGRect(x: 0, y: 0, width: 300, height: height)
    }
    list.syncDynamicSlotMeasurements()
    list.setNeedsLayout()
    list.layoutIfNeeded()
  }

  @MainActor
  private func take(_ step: History.Step, _ flags: BakeListFlags, _ estimate: CGFloat, in list: BakeCollectionList) {
    if let edits = step.edits, let keep = step.keep, let count = step.count {
      list.applyRows(BakeListRows(edits: edits, oldRow: keep[0], newRow: keep[1]), count: count)
    }
    if let count = step.count { list.setListConfig(itemCount: count, itemHeight: estimate, flags: flags) }
    if let view = step.view { list.applyFrame(CGRect(x: 40, y: 120, width: 300, height: view)) }
    if let row = step.row { list.scrollToIndex(row, animated: false) }
    if step.end == true { list.scrollToEnd(animated: false) }
    if let offset = step.offset { list.scrollToProgrammatic(CGPoint(x: 0, y: offset), animated: false) }
    if let offset = step.reader { list.contentOffset.y = offset }
    list.setNeedsLayout()
    list.layoutIfNeeded()
    if let height = step.measure { measure(list, height: height) }
    if let heights = step.heights { measure(list, heights) }
  }

  @MainActor
  func testAScrollEndsWhereTheHistoriesSay() throws {
    let all = try goals().histories
    XCTAssertEqual(all.count, 41)
    // The others are in `testARowWithLessThanAPixelInViewIsNotInView`, which has no screen.
    let scale = UIScreen.main.scale
    let histories = all.filter { $0.pixels == nil || $0.fits(scale: scale) }
    XCTAssertEqual(histories.count, scale == 3 ? 33 : 29)
    for history in histories {
      var flags: BakeListFlags = history.fixed == true ? [] : .dynamicHeight
      if history.sticky == true { flags.insert(.stickyToBottom) }
      if history.inverted == true { flags.insert(.inverted) }
      let (window, list) = makeList(flags: flags, rows: history.count, estimate: history.estimate, viewport: 0)
      defer { window.isHidden = true }
      for step in history.steps { take(step, flags, history.estimate, in: list) }
      XCTAssertEqual(list.contentOffset.y, history.exact ?? history.expected, accuracy: 0.5, history.name)
    }
  }

  /// A probe, not for a merge: prints where UIKit has the list after each step of the 20 histories about pixels.
  @MainActor
  func testProbeThePlacesOnThisScreen() throws {
    print("PLACES screen \(UIScreen.main.scale)")
    for history in try goals().histories where history.pixels != nil {
      var flags: BakeListFlags = .dynamicHeight
      if history.inverted == true { flags.insert(.inverted) }
      let (window, list) = makeList(flags: flags, rows: history.count, estimate: history.estimate, viewport: 0)
      defer { window.isHidden = true }
      var places: [String] = []
      for step in history.steps {
        take(step, flags, history.estimate, in: list)
        places.append("\(list.contentOffset.y) row1 at \(list.metrics.rowOrigin(at: 1))")
      }
      let asked = history.steps.compactMap(\.offset).first ?? -1
      print("PLACES \(history.name) | asked \(asked) | \(places.joined(separator: " > "))")
    }
  }

  /// The histories for a screen with 1 to 3 pixels for each point, all of them on any device: no UIKit rounds here.
  func testARowWithLessThanAPixelInViewIsNotInView() throws {
    let histories = try goals().histories.filter { $0.pixels != nil }
    XCTAssertEqual(histories.count, 20)
    for history in histories {
      var flags: BakeListFlags = .dynamicHeight
      if history.inverted == true { flags.insert(.inverted) }
      var list = BakeListMetrics()
      list.syncConfig(
        itemCount: history.count, itemHeight: history.estimate, horizontal: false, flags: flags, currentScrollOffset: 0
      )
      for step in history.steps {
        if let view = step.view {
          list.setViewport(size: CGSize(width: 300, height: view), currentScrollOffset: list.scrollOffset)
        }
        if let offset = step.offset { list.onProgrammaticScroll(offset: offset) }
        for row in 0..<history.count {
          guard let height = step.heights?[String(row)] else { continue }
          list.recordMeasuredExtent(row: row, extent: height, currentScrollOffset: list.scrollOffset)
        }
      }
      XCTAssertEqual(list.scrollOffset, history.exact ?? history.expected, accuracy: 0.01, history.name)
    }
  }

  /// A list at its end follows the end from the call on, also while the scroll is on its way.
  @MainActor
  func testAnAnimatedScrollOfAStickyListToItsLastRowGoesToTheNewEnd() throws {
    let (window, list) = makeList(flags: [.dynamicHeight, .stickyToBottom])
    defer { window.isHidden = true }
    list.contentOffset.y = 0
    list.layoutIfNeeded()
    list.scrollToIndex(39, animated: true)
    step(list, to: 0.15)
    _ = try change(list, [40, 0, 6], kept: 20)
    list.layoutIfNeeded()
    step(list, to: 0.3)
    XCTAssertEqual(list.metrics.maxScroll, 2100, "SETUP: 46 rows of 50")
    XCTAssertEqual(list.contentOffset.y, 2100, accuracy: 0.5)
  }

  /// The finger only stops the scroll and does not move the list.
  @MainActor
  func testATouchEndsAnAnimatedScrollWhereItIs() {
    let (window, list) = makeList()
    defer { window.isHidden = true }
    list.scrollToIndex(20, animated: true)
    step(list, to: 0.15)
    XCTAssertEqual(list.contentOffset.y, 500, accuracy: 0.5, "SETUP: half of the way")
    step(list, to: 0.2, isTouched: true)
    XCTAssertNil(list.appScroll.goal)
    step(list, to: 0.3)
    XCTAssertEqual(list.contentOffset.y, 500, accuracy: 0.5, "nothing takes it on")
  }

  /// An app scrolls from `onPressIn`: the finger was down before the scroll began, and it does not move.
  @MainActor
  func testAFingerThatWasDownBeforeTheScrollDoesNotEndIt() {
    let (window, list) = makeList()
    defer { window.isHidden = true }
    list.isTouched = { _ in true }
    list.scrollToIndex(20, animated: true)
    step(list, to: 0.15, isTouched: true)
    XCTAssertEqual(list.contentOffset.y, 500, accuracy: 0.5, "half of the way")
    step(list, to: 0.2)
    step(list, to: 0.25, isTouched: true)
    XCTAssertNil(list.appScroll.goal, "another touch ends it")
  }

  /// What a scroll goes to when rows change before their heights are known.
  @MainActor
  func testAScrollEndsWhereTheTableSays() throws {
    let table = try goals()
    XCTAssertEqual(table.cases.count, 14)
    for c in table.cases {
      let flags: BakeListFlags = c.inverted ? [.dynamicHeight, .inverted] : .dynamicHeight
      let (window, list) = makeList(
        flags: flags, rows: table.rows, estimate: table.estimate, viewport: table.viewport
      )
      defer { window.isHidden = true }
      if c.goal < 0 {
        list.scrollToEnd(animated: false)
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
