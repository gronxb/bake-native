import CoreGraphics
import Foundation
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

/// Pure layout / timeline metrics tests (run on both macOS `swift test` and iOS Simulator `xcodebuild test`).
final class BakeListMetricsTests: XCTestCase {
  func testHeightIndexPrefixSumDynamicUpdatesAndIncrementalExtend() {
    var index = BakeHeightIndex(count: 10, defaultExtent: 50, dynamic: true)
    var expected = Array(repeating: 50.0, count: 10)

    func assertMatchesBruteForce(_ label: String) {
      var running = 0.0
      for i in 0...expected.count {
        XCTAssertEqual(Double(index.prefixSum(i)), running, accuracy: 0.001, "\(label) prefixSum(\(i))")
        if i < expected.count {
          XCTAssertEqual(Double(index.rowExtent(i)), expected[i], accuracy: 0.001, "\(label) rowExtent(\(i))")
          running += expected[i]
        }
      }
      XCTAssertEqual(Double(index.totalExtent), running, accuracy: 0.001, "\(label) totalExtent")
    }

    assertMatchesBruteForce("initial")

    // Updates > 0.5pt apply; updates <= 0.5pt are ignored.
    XCTAssertNil(index.setMeasured(row: 2, extent: 50.4))
    XCTAssertEqual(Double(index.setMeasured(row: 2, extent: 120) ?? 0), 70, accuracy: 0.001)
    expected[2] = 120
    XCTAssertEqual(Double(index.setMeasured(row: 7, extent: 25) ?? 0), -25, accuracy: 0.001)
    expected[7] = 25
    XCTAssertEqual(Double(index.setMeasured(row: 0, extent: 88) ?? 0), 38, accuracy: 0.001)
    expected[0] = 88
    assertMatchesBruteForce("after dynamic updates")

    // Incremental BIT extension (<= 64 appended items).
    index.resize(count: 15, defaultExtent: 50, dynamic: true)
    expected.append(contentsOf: repeatElement(50.0, count: 5))
    assertMatchesBruteForce("after small grow")

    // Measure newly appended rows.
    XCTAssertEqual(Double(index.setMeasured(row: 12, extent: 200) ?? 0), 150, accuracy: 0.001)
    expected[12] = 200
    assertMatchesBruteForce("after measuring appended row")

    // Large grow (> 64 items) triggers full BIT rebuild.
    index.resize(count: 100, defaultExtent: 50, dynamic: true)
    expected.append(contentsOf: repeatElement(50.0, count: 85))
    assertMatchesBruteForce("after large grow")

    // Shrink preserves prefix sums for remaining rows.
    index.resize(count: 8, defaultExtent: 50, dynamic: true)
    expected = Array(expected.prefix(8))
    assertMatchesBruteForce("after shrink")

    // rowAtOffset lookup matches brute force across boundaries.
    XCTAssertEqual(index.rowAtOffset(0), 0)
    XCTAssertEqual(index.rowAtOffset(87.9), 0)
    XCTAssertEqual(index.rowAtOffset(88.0), 1)
    XCTAssertEqual(index.rowAtOffset(137.9), 1)
    XCTAssertEqual(index.rowAtOffset(138.0), 2)
    XCTAssertEqual(index.rowAtOffset(index.totalExtent), 8)

    // Changing defaultExtent resets measured deltas cleanly.
    index.resize(count: 4, defaultExtent: 40, dynamic: true)
    expected = Array(repeating: 40.0, count: 4)
    assertMatchesBruteForce("after defaultExtent change")
  }

  func testDynamicHeightScrollAnchorPreservationAboveAndBelowViewport() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 390, height: 300), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 20,
      itemHeight: 50,
      horizontal: false,
      flags: [.dynamicHeight],
      currentScrollOffset: 0
    )

    // Scroll to y = 250 (viewing rows 5..10; row 2 is above viewport at y = 100, row 6 is inside at y = 300).
    _ = metrics.onUserScroll(offset: 250)
    XCTAssertEqual(metrics.scrollOffset, 250, accuracy: 0.01)

    // Row 2 (above viewport: oldRowTop = 100 < 250) grows by +80 (50 -> 130).
    let row5Before = metrics.rowOrigin(at: 5) - metrics.scrollOffset
    let resAbove = metrics.recordMeasuredExtent(row: 2, extent: 130, currentScrollOffset: metrics.scrollOffset)
    XCTAssertTrue(resAbove.changed)
    XCTAssertEqual(resAbove.delta, 80, accuracy: 0.01)
    XCTAssertEqual(resAbove.nextScrollOffset, 330, accuracy: 0.01)
    let row5After = metrics.rowOrigin(at: 5) - metrics.scrollOffset
    XCTAssertEqual(row5After, row5Before, accuracy: 0.01, "visible row 5 must stay locked to same viewport Y")

    // Row 7 (inside/below viewport: oldRowTop = 430 >= 330) grows by +100 (50 -> 150).
    let resBelow = metrics.recordMeasuredExtent(row: 7, extent: 150, currentScrollOffset: metrics.scrollOffset)
    XCTAssertTrue(resBelow.changed)
    XCTAssertEqual(resBelow.delta, 100, accuracy: 0.01)
    XCTAssertEqual(resBelow.nextScrollOffset, 330, accuracy: 0.01, "growing below viewport must not shift scrollOffset")
    XCTAssertEqual(metrics.rowOrigin(at: 5) - metrics.scrollOffset, row5Before, accuracy: 0.01)

    // Row 2 shrinks back by -80 (130 -> 50): scrollOffset shifts back by -80.
    let resShrink = metrics.recordMeasuredExtent(row: 2, extent: 50, currentScrollOffset: metrics.scrollOffset)
    XCTAssertTrue(resShrink.changed)
    XCTAssertEqual(resShrink.nextScrollOffset, 250, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 5) - metrics.scrollOffset, row5Before, accuracy: 0.01)
  }

  func testStickyToBottomStreamingAppendLiveGrowthUnpinAndRepin() {
    var metrics = BakeListMetrics()
    metrics.syncConfig(
      itemCount: 10,
      itemHeight: 60,
      horizontal: false,
      flags: [.dynamicHeight, .stickyToBottom],
      currentScrollOffset: 0
    )
    // Viewport becomes known (300pt; total = 600pt; maxScroll = 300pt) -> auto-pins to bottom.
    let initialScroll = metrics.setViewport(size: CGSize(width: 390, height: 300), currentScrollOffset: 0)
    XCTAssertTrue(metrics.isPinnedToBottom)
    XCTAssertEqual(initialScroll, 300, accuracy: 0.01)

    // Streaming append while pinned: 10 -> 11 items (total = 660, maxScroll = 360).
    let afterAppend = metrics.syncConfig(
      itemCount: 11,
      itemHeight: 60,
      horizontal: false,
      flags: [.dynamicHeight, .stickyToBottom],
      currentScrollOffset: metrics.scrollOffset
    )
    XCTAssertTrue(metrics.isPinnedToBottom)
    XCTAssertEqual(afterAppend, 360, accuracy: 0.01)

    // Live height growth of the newest row while pinned (60 -> 140, total = 740, maxScroll = 440).
    let liveGrow = metrics.recordMeasuredExtent(row: 10, extent: 140, currentScrollOffset: metrics.scrollOffset)
    XCTAssertTrue(liveGrow.changed)
    XCTAssertTrue(metrics.isPinnedToBottom)
    XCTAssertEqual(liveGrow.nextScrollOffset, 440, accuracy: 0.01)

    // User scrolls away from bottom by > 24pt (440 - 390 = 50 > 24) -> disengages sticky.
    let atBottomAfterUp = metrics.onUserScroll(offset: 390)
    XCTAssertFalse(atBottomAfterUp)
    XCTAssertFalse(metrics.isPinnedToBottom)

    // Streaming append while unpinned MUST NOT yank scrollOffset to bottom.
    let afterUnpinnedAppend = metrics.syncConfig(
      itemCount: 12,
      itemHeight: 60,
      horizontal: false,
      flags: [.dynamicHeight, .stickyToBottom],
      currentScrollOffset: metrics.scrollOffset
    )
    XCTAssertFalse(metrics.isPinnedToBottom)
    XCTAssertEqual(afterUnpinnedAppend, 390, accuracy: 0.01)
    XCTAssertEqual(metrics.maxScroll, 500, accuracy: 0.01)

    // User scrolls back within 24pt of bottom (500 - 480 = 20 <= 24) -> re-engages sticky.
    let atBottomAfterReturn = metrics.onUserScroll(offset: 480)
    XCTAssertTrue(atBottomAfterReturn)
    XCTAssertTrue(metrics.isPinnedToBottom)

    // Next append follows to the new bottom (total = 860, maxScroll = 560).
    let afterRepinAppend = metrics.syncConfig(
      itemCount: 13,
      itemHeight: 60,
      horizontal: false,
      flags: [.dynamicHeight, .stickyToBottom],
      currentScrollOffset: metrics.scrollOffset
    )
    XCTAssertEqual(afterRepinAppend, 560, accuracy: 0.01)

    // Programmatic scroll away disengages; programmatic scroll to bottom re-engages.
    _ = metrics.onProgrammaticScroll(offset: 100)
    XCTAssertFalse(metrics.isPinnedToBottom)
    let pinnedAgain = metrics.onProgrammaticScroll(offset: 10_000)
    XCTAssertEqual(pinnedAgain, 560, accuracy: 0.01)
    XCTAssertTrue(metrics.isPinnedToBottom)
  }

  func testAlignToEndShortAndOverflowingLists() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 390, height: 400), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 2,
      itemHeight: 50,
      horizontal: false,
      flags: [.dynamicHeight, .alignToEnd],
      currentScrollOffset: 0
    )

    // Short list: total = 100 < viewport 400 -> contentHeight = 400, topPad = 300.
    XCTAssertEqual(metrics.totalExtent, 100, accuracy: 0.01)
    XCTAssertEqual(metrics.contentExtent, 400, accuracy: 0.01)
    XCTAssertEqual(metrics.maxScroll, 0, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 0), 300, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 1), 350, accuracy: 0.01)
    XCTAssertEqual(metrics.visibleRowRange(in: CGRect(x: 0, y: 0, width: 390, height: 400)), 0..<2)
    XCTAssertEqual(metrics.visibleRowRange(in: CGRect(x: 0, y: 0, width: 390, height: 250)), 0..<0)

    // Growing row 1 from 50 -> 120 shrinks topPad from 300 -> 230.
    _ = metrics.recordMeasuredExtent(row: 1, extent: 120, currentScrollOffset: 0)
    XCTAssertEqual(metrics.totalExtent, 170, accuracy: 0.01)
    XCTAssertEqual(metrics.contentExtent, 400, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 0), 230, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 1), 280, accuracy: 0.01)

    // Overflowing list: 10 items (total = 570 > 400) -> topPad = 0, row 0 at y = 0.
    metrics.syncConfig(
      itemCount: 10,
      itemHeight: 50,
      horizontal: false,
      flags: [.dynamicHeight, .alignToEnd],
      currentScrollOffset: 0
    )
    XCTAssertEqual(metrics.totalExtent, 570, accuracy: 0.01)
    XCTAssertEqual(metrics.contentExtent, 570, accuracy: 0.01)
    XCTAssertEqual(metrics.maxScroll, 170, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 0), 0, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 1), 50, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 2), 170, accuracy: 0.01)
  }

  func testInvertedTimelineCoordinatesAnchorAndVisibleRange() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 390, height: 400), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 3,
      itemHeight: 60,
      horizontal: false,
      flags: [.dynamicHeight, .inverted],
      currentScrollOffset: 0
    )

    // Short inverted list: total = 180 < viewport 400 -> contentHeight = 400, row 0 flush at bottom.
    XCTAssertEqual(metrics.contentExtent, 400, accuracy: 0.01)
    XCTAssertEqual(metrics.maxScroll, 0, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 0), 340, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 1), 280, accuracy: 0.01)
    XCTAssertEqual(metrics.rowOrigin(at: 2), 220, accuracy: 0.01)
    XCTAssertEqual(metrics.visibleRowRange(in: CGRect(x: 0, y: 0, width: 390, height: 400)), 0..<3)

    // Overflowing inverted list: 10 items of 100pt (total = 1000, maxScroll = 600).
    var long = BakeListMetrics()
    long.setViewport(size: CGSize(width: 390, height: 400), currentScrollOffset: 0)
    let initScroll = long.syncConfig(
      itemCount: 10,
      itemHeight: 100,
      horizontal: false,
      flags: [.dynamicHeight, .inverted],
      currentScrollOffset: 0
    )
    XCTAssertEqual(initScroll, 600, accuracy: 0.01, "inverted list starts at maxScroll so row 0 is at bottom")
    XCTAssertEqual(long.rowOrigin(at: 0), 900, accuracy: 0.01)
    XCTAssertEqual(long.rowOrigin(at: 9), 0, accuracy: 0.01)
    XCTAssertEqual(long.visibleRowRange(in: CGRect(x: 0, y: 600, width: 390, height: 400)), 0..<4)
    XCTAssertEqual(long.visibleRowRange(in: CGRect(x: 0, y: 0, width: 390, height: 400)), 6..<10)

    // Scroll up to read older messages at y = 200 (row 7 is at top edge y = 200).
    _ = long.onUserScroll(offset: 200)
    let row7ViewportYBefore = long.rowOrigin(at: 7) - long.scrollOffset
    XCTAssertEqual(row7ViewportYBefore, 0, accuracy: 0.01)

    // Row 8 (physically above viewport: oldTop = 100 < 200) grows by +50 (100 -> 150).
    let resAbove = long.recordMeasuredExtent(row: 8, extent: 150, currentScrollOffset: long.scrollOffset)
    XCTAssertEqual(resAbove.nextScrollOffset, 250, accuracy: 0.01)
    XCTAssertEqual(long.rowOrigin(at: 7) - long.scrollOffset, row7ViewportYBefore, accuracy: 0.01)

    // Row 2 (physically below viewport: oldTop > scrollOffset) grows by +50 (100 -> 150).
    let resBelow = long.recordMeasuredExtent(row: 2, extent: 150, currentScrollOffset: long.scrollOffset)
    XCTAssertEqual(resBelow.nextScrollOffset, 250, accuracy: 0.01)
    XCTAssertEqual(long.rowOrigin(at: 7) - long.scrollOffset, row7ViewportYBefore, accuracy: 0.01)

    // Loading 2 older messages at the top of an inverted list while unpinned preserves anchor.
    let beforeOlder = long.rowOrigin(at: 7) - long.scrollOffset
    let afterOlder = long.syncConfig(
      itemCount: 12,
      itemHeight: 100,
      horizontal: false,
      flags: [.dynamicHeight, .inverted],
      currentScrollOffset: long.scrollOffset
    )
    XCTAssertEqual(afterOlder, 450, accuracy: 0.01)
    XCTAssertEqual(long.rowOrigin(at: 7) - long.scrollOffset, beforeOlder, accuracy: 0.01)
  }

  func testScrollOffsetForIndexNormalDynamicAndInverted() {
    // Empty list always returns 0.
    let empty = BakeListMetrics()
    XCTAssertEqual(empty.scrollOffsetForIndex(0), 0, accuracy: 0.01)
    XCTAssertEqual(empty.scrollOffsetForIndex(5), 0, accuracy: 0.01)

    // Normal dynamic-height list: heights [50, 120, 80, 160, 70, 90], total = 570, viewport = 300, maxScroll = 270.
    var normal = BakeListMetrics()
    normal.setViewport(size: CGSize(width: 390, height: 300), currentScrollOffset: 0)
    normal.syncConfig(itemCount: 6, itemHeight: 60, horizontal: false, flags: [.dynamicHeight], currentScrollOffset: 0)
    let heights: [CGFloat] = [50, 120, 80, 160, 70, 90]
    for (row, h) in heights.enumerated() {
      _ = normal.recordMeasuredExtent(row: row, extent: h, currentScrollOffset: 0)
    }
    XCTAssertEqual(normal.scrollOffsetForIndex(-5), 0, accuracy: 0.01)
    XCTAssertEqual(normal.scrollOffsetForIndex(0), 0, accuracy: 0.01)
    XCTAssertEqual(normal.scrollOffsetForIndex(1), 50, accuracy: 0.01)
    XCTAssertEqual(normal.scrollOffsetForIndex(2), 170, accuracy: 0.01)
    XCTAssertEqual(normal.scrollOffsetForIndex(3), 250, accuracy: 0.01)
    XCTAssertEqual(normal.scrollOffsetForIndex(4), 270, accuracy: 0.01, "clamped to maxScroll")
    XCTAssertEqual(normal.scrollOffsetForIndex(99), 270, accuracy: 0.01, "out-of-range clamped to maxScroll")

    // Inverted dynamic-height list: 8 items (default 100), row 1 = 150, row 5 = 180, viewport = 400.
    // total = 800 + 50 + 80 = 930, maxScroll = 530.
    var inv = BakeListMetrics()
    inv.setViewport(size: CGSize(width: 390, height: 400), currentScrollOffset: 0)
    inv.syncConfig(itemCount: 8, itemHeight: 100, horizontal: false, flags: [.dynamicHeight, .inverted], currentScrollOffset: 0)
    _ = inv.recordMeasuredExtent(row: 1, extent: 150, currentScrollOffset: inv.scrollOffset)
    _ = inv.recordMeasuredExtent(row: 5, extent: 180, currentScrollOffset: inv.scrollOffset)

    // Row 0 sits at bottom -> scrollOffset == maxScroll (530).
    XCTAssertEqual(inv.scrollOffsetForIndex(0), 530, accuracy: 0.01)
    // Oldest row (row 7) sits at top -> top + extent - viewport = 0 + 100 - 400 -> clamped to 0.
    XCTAssertEqual(inv.scrollOffsetForIndex(7), 0, accuracy: 0.01)
    // Row 3: top = rowOrigin(3), bottom aligned to viewport bottom -> top + 100 - 400.
    let expectedRow3 = max(0, min(inv.maxScroll, inv.rowOrigin(at: 3) + inv.rowExtent(at: 3) - 400))
    XCTAssertEqual(inv.scrollOffsetForIndex(3), expectedRow3, accuracy: 0.01)
    // Verify row 3's bottom aligns flush with viewport bottom at that scroll offset.
    XCTAssertEqual((inv.rowOrigin(at: 3) + inv.rowExtent(at: 3)) - expectedRow3, 400, accuracy: 0.01)
    // Row 5 (measured 180pt): bottom aligns flush with viewport bottom unless clamped to 0.
    let expectedRow5 = max(0, min(inv.maxScroll, inv.rowOrigin(at: 5) + 180 - 400))
    XCTAssertEqual(inv.scrollOffsetForIndex(5), expectedRow5, accuracy: 0.01)
  }

  func testRowsAtTheFrontMoveMeasuredHeightsAndKeepThePlace() {
    func front(_ added: Int, _ row: Int) -> BakeListRows {
      BakeListRows(edits: [0, 0, added], oldRow: row, newRow: row + added)
    }

    // 1. BakeHeightIndex against brute-force sums.
    var idx = BakeHeightIndex(count: 5, defaultExtent: 50, dynamic: true)
    _ = idx.setMeasured(row: 0, extent: 90)
    _ = idx.setMeasured(row: 2, extent: 130)
    _ = idx.setMeasured(row: 4, extent: 75)
    idx.apply(front(3, 0), count: 8)
    let expected: [Double] = [50, 50, 50, 90, 50, 130, 50, 75]
    XCTAssertEqual(idx.count, expected.count)
    var running = 0.0
    for i in 0...expected.count {
      XCTAssertEqual(Double(idx.prefixSum(i)), running, accuracy: 0.001, "prefixSum(\(i))")
      if i < expected.count {
        XCTAssertEqual(Double(idx.rowExtent(i)), expected[i], accuracy: 0.001, "rowExtent(\(i))")
        running += expected[i]
      }
    }

    // 2. A normal list: the measured heights and the offset move.
    var normal = BakeListMetrics()
    normal.setViewport(size: CGSize(width: 390, height: 200), currentScrollOffset: 0)
    normal.syncConfig(itemCount: 10, itemHeight: 50, horizontal: false, flags: [.dynamicHeight], currentScrollOffset: 0)
    _ = normal.recordMeasuredExtent(row: 2, extent: 120, currentScrollOffset: 0)
    _ = normal.recordMeasuredExtent(row: 5, extent: 90, currentScrollOffset: 0)
    _ = normal.onUserScroll(offset: 250)
    let row4ViewportBefore = normal.rowOrigin(at: 4) - normal.scrollOffset

    let nextNormalOffset = normal.apply(front(3, 2), count: 13, currentScrollOffset: normal.scrollOffset)
    XCTAssertEqual(normal.itemCount, 13)
    XCTAssertEqual(normal.rowExtent(at: 0), 50, accuracy: 0.01)
    XCTAssertEqual(normal.rowExtent(at: 5), 120, accuracy: 0.01, "old row 2 shifted to row 5")
    XCTAssertEqual(normal.rowExtent(at: 8), 90, accuracy: 0.01, "old row 5 shifted to row 8")
    XCTAssertEqual(nextNormalOffset, 400, accuracy: 0.01, "scrollOffset advances by 3 * 50 = 150")
    XCTAssertEqual(normal.rowOrigin(at: 7) - normal.scrollOffset, row4ViewportBefore, accuracy: 0.01, "old row 4 (now 7) stays locked")

    // 3. An inverted list: newer rows come below the screen.
    var inv = BakeListMetrics()
    inv.setViewport(size: CGSize(width: 390, height: 400), currentScrollOffset: 0)
    inv.syncConfig(itemCount: 10, itemHeight: 100, horizontal: false, flags: [.dynamicHeight, .inverted], currentScrollOffset: 0)
    _ = inv.recordMeasuredExtent(row: 2, extent: 150, currentScrollOffset: inv.scrollOffset)
    _ = inv.recordMeasuredExtent(row: 8, extent: 180, currentScrollOffset: inv.scrollOffset)
    _ = inv.onUserScroll(offset: 200)
    let row7ViewportBefore = inv.rowOrigin(at: 7) - inv.scrollOffset

    let nextInvOffset = inv.apply(front(2, 7), count: 12, currentScrollOffset: inv.scrollOffset)
    XCTAssertEqual(inv.itemCount, 12)
    XCTAssertEqual(inv.rowExtent(at: 0), 100, accuracy: 0.01)
    XCTAssertEqual(inv.rowExtent(at: 4), 150, accuracy: 0.01, "old row 2 shifted to row 4")
    XCTAssertEqual(inv.rowExtent(at: 10), 180, accuracy: 0.01, "old row 8 shifted to row 10")
    XCTAssertEqual(nextInvOffset, 200, accuracy: 0.01, "inverted unpinned scrollOffset stays unchanged")
    XCTAssertEqual(inv.rowOrigin(at: 9) - inv.scrollOffset, row7ViewportBefore, accuracy: 0.01, "old row 7 (now 9) stays locked")

    // 4. A stickyToBottom list at its end stays there.
    var sticky = BakeListMetrics()
    sticky.setViewport(size: CGSize(width: 390, height: 300), currentScrollOffset: 0)
    sticky.syncConfig(itemCount: 10, itemHeight: 60, horizontal: false, flags: [.dynamicHeight, .stickyToBottom], currentScrollOffset: 0)
    XCTAssertTrue(sticky.isPinnedToBottom)
    let stickyAfter = sticky.apply(front(2, 9), count: 12, currentScrollOffset: sticky.scrollOffset)
    XCTAssertEqual(stickyAfter, sticky.maxScroll, accuracy: 0.01)
    XCTAssertEqual(stickyAfter, 420, accuracy: 0.01)
  }
}

#if canImport(UIKit)
/// UIKit + `bake-core` integration tests for `BakeCollectionList` (run on iOS Simulator).
final class BakeListUIKitTests: XCTestCase {
  @MainActor
  private func findDescendants(in root: UIView, matching predicate: (UIView) -> Bool) -> [UIView] {
    var out: [UIView] = []
    func walk(_ v: UIView) {
      if predicate(v) { out.append(v) }
      for s in v.subviews { walk(s) }
    }
    walk(root)
    return out
  }

  @MainActor
  private func makeHostedRoot(js: String, width: CGFloat = 390, height: CGFloat = 600) throws -> (UIWindow, BakeNativeRootView) {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("bn-list-uikit-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    try "body { margin: 0 }".write(to: tmp.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: tmp.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: height))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    root.loadBundle(at: tmp, initialSize: window.bounds.size, deferHermes: false)
    try? FileManager.default.removeItem(at: tmp)
    return (window, root)
  }

  func testFlagConstantsMatchBakeCoreHeader() {
    XCTAssertEqual(BakeListFlags.dynamicHeight.rawValue, BAKE_LIST_FLAG_DYNAMIC_HEIGHT)
    XCTAssertEqual(BakeListFlags.stickyToBottom.rawValue, BAKE_LIST_FLAG_STICKY_BOTTOM)
    XCTAssertEqual(BakeListFlags.alignToEnd.rawValue, BAKE_LIST_FLAG_ALIGN_END)
    XCTAssertEqual(BakeListFlags.inverted.rawValue, BAKE_LIST_FLAG_INVERTED)
  }

  @MainActor
  func testDynamicHeightSlotLayoutCoreRectsLayoutDumpAndA11y() throws {
    // 6 dynamic-height items with distinct heights [50, 120, 80, 160, 70, 90] in a 300pt list, poolSize = 8.
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "dyn-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 300, 0);
      __bn.style(list, 110, 6, 0);
      __bn.style(list, 111, 60, 0);
      __bn.style(list, 113, 1, 0); // BAKE_LIST_FLAG_DYNAMIC_HEIGHT
      __bn.handlers(list, 2); // BAKE_HANDLER_SCROLL

      var rowHeights = [50, 120, 80, 160, 70, 90];
      var slots = [];
      var labels = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 60, 0);
        var label = __bn.create(1);
        __bn.text(label, "Slot " + i);
        __bn.insert(slot, label, null);
        __bn.insert(list, slot, null);
        slots.push(slot);
        labels.push(label);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          var h = rowHeights[rowPos] || 60;
          __bn.style(slots[slotIdx], 4, h, 0);
          __bn.text(labels[slotIdx], "Msg " + rowPos);
          __bn.attr(slots[slotIdx], "data-testid", "msg-" + rowPos);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    defer {
      root.destroy()
      window.isHidden = true
    }

    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    list.layoutIfNeeded()

    // Visible rows at y = 0 in 300pt viewport: row 0 [0,50), row 1 [50,170), row 2 [170,250), row 3 [250,410).
    let expectedY: [Int: CGFloat] = [0: 0, 1: 50, 2: 170, 3: 250]
    let expectedH: [Int: CGFloat] = [0: 50, 1: 120, 2: 80, 3: 160]
    for row in 0...3 {
      let slot = try XCTUnwrap(root.transitionSource(id: "msg-\(row)"), "expected bound slot for row \(row)")
      let rect = try XCTUnwrap(root.coreRectForTesting(slot), "expected core rect for row \(row)")
      XCTAssertEqual(rect.minY, expectedY[row]!, accuracy: 1.0, "row \(row) dynamic y")
      XCTAssertEqual(rect.height, expectedH[row]!, accuracy: 1.0, "row \(row) dynamic height")
    }

    // Verify e2eLayoutDump has exact dynamic y coordinates and excludes unbound extra pool slots.
    let dump = try XCTUnwrap(root.e2eLayoutDump())
    let nodes = try XCTUnwrap(dump["nodes"] as? [[String: Any]])
    let msg1Node = nodes.first { ($0["text"] as? String) == "Msg 1" }
    let msg2Node = nodes.first { ($0["text"] as? String) == "Msg 2" }
    XCTAssertNotNil(msg1Node, "expected Msg 1 in layoutDump")
    XCTAssertNotNil(msg2Node, "expected Msg 2 in layoutDump")
    if let r1 = msg1Node?["rect"] as? [NSNumber], r1.count >= 4 {
      XCTAssertEqual(r1[1].doubleValue, 50.0, accuracy: 1.5, "Msg 1 top in layoutDump")
    }
    if let r2 = msg2Node?["rect"] as? [NSNumber], r2.count >= 4 {
      XCTAssertEqual(r2[1].doubleValue, 170.0, accuracy: 1.5, "Msg 2 top in layoutDump")
    }
    // Unbound slots (still having initial "Slot N" text) must NOT appear in layoutDump or a11y JSON.
    let leakedSlots = nodes.filter { ($0["text"] as? String)?.hasPrefix("Slot ") == true }
    XCTAssertTrue(leakedSlots.isEmpty, "unbound slots must be excluded from layoutDump, found \(leakedSlots)")

    let a11yJson = try XCTUnwrap(root.e2eA11yJSON())
    XCTAssertTrue(a11yJson.contains("Msg 0"))
    XCTAssertTrue(a11yJson.contains("Msg 1"))
    XCTAssertFalse(a11yJson.contains("Slot 6"), "unbound pool slot must be excluded from a11y tree")
    XCTAssertFalse(a11yJson.contains("Slot 7"), "unbound pool slot must be excluded from a11y tree")
  }

  @MainActor
  func testDidEndDisplayingReuseSameRowAndShrinkToZeroUnbindsInCore() throws {
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "recycle-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, 20, 0);
      __bn.style(list, 111, 50, 0);
      __bn.handlers(list, 2);

      var slots = [];
      var labels = [];
      for (var i = 0; i < 6; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 50, 0);
        var label = __bn.create(1);
        __bn.text(label, "Init " + i);
        __bn.insert(slot, label, null);
        __bn.insert(list, slot, null);
        slots.push(slot);
        labels.push(label);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bindLog = [];
      globalThis.__unbindLog = [];
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key !== listKey) return;
        if (type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          globalThis.__bindLog.push(slotIdx + ":" + rowPos);
          __bn.text(labels[slotIdx], "Row " + rowPos);
          __bn.commit();
        } else if (type === "unbind") {
          globalThis.__unbindLog.push(payload);
        }
      };
      globalThis.__shrinkToZero = function() {
        __bn.style(list, 110, 0, 0);
        __bn.commit();
      };
      __bn.commit();
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    defer {
      root.destroy()
      window.isHidden = true
    }

    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    list.layoutIfNeeded()
    XCTAssertEqual(list.visibleCells.count, 4)

    var bindEvents: [(Int, Int)] = []
    var unbindEvents: [Int] = []
    let originalOnSlotLayout = list.coreReports.onSlotLayout
    var unboundReports = 0
    list.coreReports.onSlotLayout = { slot, row, origin in
      if row < 0 { unboundReports += 1 }
      originalOnSlotLayout?(slot, row, origin)
    }
    list.setBindHandlers(
      onBind: { s, r in bindEvents.append((s, r)) },
      onUnbind: { s in unbindEvents.append(s) }
    )

    // Scroll far down (y = 500 -> rows 10..13), causing rows 0..3 to end displaying.
    list.setContentOffset(CGPoint(x: 0, y: 500), animated: false)
    list.layoutIfNeeded()
    XCTAssertFalse(unbindEvents.isEmpty, "scrolling offscreen must fire onUnbind")
    XCTAssertGreaterThan(unboundReports, 0, "didEndDisplaying must report row -1 to bake-core")

    // Scroll all the way back to top (y = 0 -> rows 0..3): reused cells must cleanly re-bind rows 0..3.
    bindEvents.removeAll()
    list.setContentOffset(.zero, animated: false)
    list.layoutIfNeeded()
    let reboundRows = Set(bindEvents.map { $0.1 })
    XCTAssertTrue(reboundRows.isSuperset(of: [0, 1, 2, 3]), "reused cells must re-bind rows 0..3, got \(reboundRows)")

    // Shrink itemCount to 0 -> clears visible cells and marks all slots unbound in bake-core.
    list.setListConfig(itemCount: 0, itemHeight: 50, horizontal: false, flags: [])
    list.layoutIfNeeded()
    XCTAssertEqual(list.visibleCells.count, 0, "itemCount == 0 must clear all visible cells")

    let a11yAfterClear = try XCTUnwrap(root.e2eA11yJSON())
    XCTAssertFalse(a11yAfterClear.contains("Row 0"), "unbound slots after itemCount->0 must not appear in a11y")
    XCTAssertFalse(a11yAfterClear.contains("Init 0"), "unbound slots after itemCount->0 must not appear in a11y")
  }

  @MainActor
  func testReusedSlotWithInlinePaintShowsTheRunsOfItsNewRow() throws {
    let js = """
      __bn.stylesheet(".row { display: block; font-size: 16px; line-height: 26px; width: 300px } .pill { background-color: #ff0000 }");
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, 40, 0);
      __bn.style(list, 111, 50, 0);
      __bn.handlers(list, 2);
      var leads = [];
      var pills = [];
      for (var i = 0; i < 6; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 50, 0);
        var row = __bn.create(1);
        __bn.className(row, "row");
        var lead = __bn.create(1);
        __bn.attr(lead, "data-bake-text", "1");
        __bn.text(lead, "Slot ");
        var pill = __bn.create(1);
        __bn.className(pill, "pill");
        __bn.text(pill, "x" + i);
        __bn.insert(row, lead, null);
        __bn.insert(row, pill, null);
        __bn.insert(slot, row, null);
        __bn.insert(list, slot, null);
        leads.push(lead);
        pills.push(pill);
      }
      __bn.insert(root, list, null);
      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key !== listKey || type !== "bind") return;
        var slotIdx = Math.floor(payload / 16777216);
        var rowPos = payload - slotIdx * 16777216;
        __bn.text(leads[slotIdx], "Row ");
        __bn.text(pills[slotIdx], "n" + rowPos);
        __bn.commit();
      };
      __bn.commit();
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    defer {
      root.destroy()
      window.isHidden = true
    }
    let list = try XCTUnwrap(
      findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList
    )
    var seen = Set<ObjectIdentifier>()
    let steps: [(CGFloat, ClosedRange<Int>)] = [(0, 0...3), (500, 10...13), (1000, 20...23), (0, 0...3)]
    for (offset, rows) in steps {
      list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
      list.layoutIfNeeded()
      let labels = list.visibleCells.flatMap { findDescendants(in: $0, matching: { $0 is BakeText }) }
        .compactMap { $0 as? BakeText }
      if !seen.isEmpty {
        XCTAssertFalse(seen.isDisjoint(with: labels.map { ObjectIdentifier($0) }), "a label must be reused")
      }
      seen.formUnion(labels.map { ObjectIdentifier($0) })
      var shown: [[String]] = []
      for label in labels {
        let inline = try XCTUnwrap(label.inlinePaint, "offset \(offset)")
        XCTAssertEqual(inline.boxes.map(\.bgArgb), [0xffff_0000])
        XCTAssertEqual(inline.fragments.count, 2)
        label.ensureInlineTextCache()
        XCTAssertEqual(inline.preparedFragments.count, 2)
        shown.append(inline.runs.map(\.text))
      }
      for row in rows {
        XCTAssertTrue(shown.contains(["Row ", "n\(row)"]), "offset \(offset): row \(row) in \(shown)")
      }
    }
    XCTAssertLessThanOrEqual(seen.count, 6, "the list has six slots")
  }

  @MainActor
  func testStickyToBottomStreamingAppendAndUnpinInUIKit() throws {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 390, height: 300)
    for _ in 0..<10 {
      list.registerSlot(UIView(), at: -1)
    }

    var scrollEvents: [BakeListScrollEvent] = []
    var bindCount = 0
    list.setBindHandlers(
      onBind: { _, _ in bindCount += 1 },
      onUnbind: nil,
      onScroll: { ev in scrollEvents.append(ev) }
    )

    let flags: BakeListFlags = [.dynamicHeight, .stickyToBottom, .alignToEnd]
    list.setListConfig(itemCount: 10, itemHeight: 60, horizontal: false, flags: flags)
    list.layoutIfNeeded()

    // Starts pinned to bottom (total = 600, viewport = 300 -> maxScroll = 300).
    XCTAssertTrue(list.metrics.isPinnedToBottom)
    XCTAssertEqual(list.contentOffset.y, 300, accuracy: 0.5)

    // Streaming append: 10 -> 11 items should use incremental insertItems without re-binding existing visible cells.
    let bindsBeforeAppend = bindCount
    list.setListConfig(itemCount: 11, itemHeight: 60, horizontal: false, flags: flags)
    list.layoutIfNeeded()
    XCTAssertTrue(list.metrics.isPinnedToBottom)
    XCTAssertEqual(list.contentOffset.y, 360, accuracy: 0.5)
    XCTAssertLessThanOrEqual(bindCount - bindsBeforeAppend, 2, "incremental append must not rebind all visible cells")

    // User scrolls up (> 24pt from bottom) -> disengages sticky pinning.
    list.setContentOffset(CGPoint(x: 0, y: 120), animated: false)
    list.layoutIfNeeded()
    XCTAssertFalse(list.metrics.isPinnedToBottom)
    XCTAssertEqual(scrollEvents.last?.isAtEnd, false)
    XCTAssertEqual(scrollEvents.last?.y ?? -1, 120, accuracy: 0.5)
    XCTAssertEqual(scrollEvents.last?.contentHeight ?? -1, 660, accuracy: 0.5)
    XCTAssertEqual(scrollEvents.last?.viewportHeight ?? -1, 300, accuracy: 0.5)

    // Appending while unpinned keeps scroll offset at 120.
    list.setListConfig(itemCount: 12, itemHeight: 60, horizontal: false, flags: flags)
    list.layoutIfNeeded()
    XCTAssertFalse(list.metrics.isPinnedToBottom)
    XCTAssertEqual(list.contentOffset.y, 120, accuracy: 0.5)

    // Programmatic scrollTo bottom re-engages sticky pinning.
    let clamped = list.scrollToProgrammatic(CGPoint(x: 0, y: 9999), animated: false)
    XCTAssertEqual(clamped.y, 420, accuracy: 0.5)
    XCTAssertTrue(list.metrics.isPinnedToBottom)
    XCTAssertEqual(scrollEvents.last?.isAtEnd, true)
  }

  @MainActor
  func testRegisterAndUnregisterSlotMiddleStability() {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 390, height: 200)
    let s0 = UIView()
    let s1 = UIView()
    let s2 = UIView()
    let s3 = UIView()
    let sMid = UIView()

    list.registerSlot(s0, at: 0)
    list.registerSlot(s1, at: 1)
    list.registerSlot(s2, at: 2)
    list.registerSlot(s3, at: 3)
    list.setListConfig(itemCount: 20, itemHeight: 50, horizontal: false, flags: [])
    list.layoutIfNeeded()
    XCTAssertEqual(list.registeredSlotCount, 4)

    // Insert in the middle and remove earlier/bound slots without index corruption.
    var boundSlotIndices: [Int] = []
    var unboundSlotIndices: [Int] = []
    list.setBindHandlers(
      onBind: { idx, _ in boundSlotIndices.append(idx) },
      onUnbind: { idx in unboundSlotIndices.append(idx) }
    )
    list.registerSlot(sMid, at: 1)
    XCTAssertEqual(list.registeredSlotCount, 5)
    list.unregisterSlot(s1)
    list.unregisterSlot(s0)
    XCTAssertEqual(list.registeredSlotCount, 3)

    list.setContentOffset(CGPoint(x: 0, y: 250), animated: false)
    list.layoutIfNeeded()
    for idx in boundSlotIndices {
      XCTAssertGreaterThanOrEqual(idx, 0)
      XCTAssertLessThan(idx, list.registeredSlotCount, "bound slotIndex must remain in bounds after middle insert/remove")
    }
    XCTAssertFalse(unboundSlotIndices.isEmpty)
  }

  @MainActor
  func testScrollToProgrammaticScrollContainerForTestAndJsScrollEvent() throws {
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "scroll-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, 30, 0);
      __bn.style(list, 111, 50, 0);
      __bn.handlers(list, 2); // BAKE_HANDLER_SCROLL without LIST_BIND_ONLY

      for (var i = 0; i < 6; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 50, 0);
        var label = __bn.create(1);
        __bn.text(label, "Item " + i);
        __bn.insert(slot, label, null);
        __bn.insert(list, slot, null);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "scroll") {
          var ev = typeof extra === "string" ? JSON.parse(extra) : extra;
          console.log("LIST_SCROLL y=" + ev.y + " ch=" + ev.contentHeight + " vh=" + ev.viewportHeight + " end=" + ev.isAtEnd);
        }
      };
      __bn.commit();
      __bn.scrollTo(list, 0, 250, 0);
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    defer {
      root.destroy()
      window.isHidden = true
    }

    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    // Verify cb.set_scroll_to did NOT overwrite contentSize from subviews and scrolled to 250.
    XCTAssertEqual(list.collectionViewLayout.collectionViewContentSize.height, 1500, accuracy: 0.5)
    XCTAssertEqual(list.contentOffset.y, 250, accuracy: 0.5)

    // Verify scrollContainerForTest lays out cells and syncs coreRectForTesting synchronously.
    let applied = root.scrollContainerForTest(testId: "scroll-list", x: 0, y: 400)
    XCTAssertEqual(applied?.y ?? -1, 400, accuracy: 0.5)
    XCTAssertEqual(list.contentOffset.y, 400, accuracy: 0.5)
    XCTAssertTrue(logs.contains(where: { $0.contains("LIST_SCROLL y=400 ch=1500 vh=200 end=false") }), "logs=\(logs)")

    // Every visible cell's coreRectForTesting reflects y = row * 50 - 400.
    XCTAssertFalse(list.visibleCells.isEmpty)
    for cell in list.visibleCells {
      guard let slot = cell.contentView.subviews.first, let rect = root.coreRectForTesting(slot) else { continue }
      let row = Int((cell.frame.minY / 50).rounded())
      XCTAssertEqual(rect.minY, CGFloat(row) * 50 - 400, accuracy: 0.5, "row \(row)")
    }
  }

  @MainActor
  func testInvertedTimelineInBakeNativeRootViewPlacesRowZeroAtBottom() throws {
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "inv-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 300, 0);
      __bn.style(list, 110, 10, 0);
      __bn.style(list, 111, 80, 0);
      __bn.style(list, 113, 9, 0); // BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_INVERTED
      __bn.handlers(list, 2);

      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 80, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.attr(slots[slotIdx], "data-testid", "inv-row-" + rowPos);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    defer {
      root.destroy()
      window.isHidden = true
    }

    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    list.layoutIfNeeded()

    // 10 items * 80pt = 800pt content in 300pt viewport -> starts at maxScroll = 500pt.
    // Row 0 sits at content y = 720 -> viewport y = 720 - 500 = 220 (flush at bottom of 300pt viewport).
    XCTAssertEqual(list.contentOffset.y, 500, accuracy: 0.5)
    let row0 = try XCTUnwrap(root.transitionSource(id: "inv-row-0"))
    let rect0 = try XCTUnwrap(root.coreRectForTesting(row0))
    XCTAssertEqual(rect0.minY, 220, accuracy: 1.0, "inverted row 0 must sit flush at viewport bottom")
    XCTAssertEqual(rect0.maxY, 300, accuracy: 1.0)
  }

  @MainActor
  func testDynamicHeightLiveGrowthAnchorsScrollInUIKit() {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 390, height: 200)
    var slotViews: [UIView] = []
    for _ in 0..<8 {
      let v = UIView()
      slotViews.append(v)
      list.registerSlot(v, at: -1)
    }
    list.setListConfig(itemCount: 20, itemHeight: 50, horizontal: false, flags: [.dynamicHeight])
    list.layoutIfNeeded()

    // Scroll to y = 250 (viewing rows 5..8, row 5 at y = 250).
    list.setContentOffset(CGPoint(x: 0, y: 250), animated: false)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 250, accuracy: 0.5)

    // Scroll slightly so row 4 (top = 200 < 225) is partially visible above viewport top.
    list.setContentOffset(CGPoint(x: 0, y: 225), animated: false)
    list.layoutIfNeeded()

    // Find the slot view currently displaying row 4 (frame.minY == 200) and grow it from 50 -> 130 (+80).
    let cell4 = list.visibleCells.first { abs($0.frame.minY - 200) < 1.0 }
    XCTAssertNotNil(cell4, "expected visible cell for row 4 at y = 200")
    if let slot4 = cell4?.contentView.subviews.first {
      slot4.bakeLayoutFrame = CGRect(x: 0, y: 0, width: 390, height: 130)
      list.onSlotMeasuredExtent(slot4, size: CGSize(width: 390, height: 130))
      list.layoutIfNeeded()
      // Scroll offset must advance by +80 (225 -> 305) so row 5 stays locked at viewport y = 25.
      XCTAssertEqual(list.contentOffset.y, 305, accuracy: 0.5)
      XCTAssertEqual(list.metrics.rowOrigin(at: 5) - list.contentOffset.y, 25, accuracy: 0.5)
    }
  }

  @MainActor
  func testNoReentrantCallbacksDuringBakeDocCommitAndFlushPostCommit() throws {
    let host = BakeUIKitHost()
    let rootView = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 400))
    host.rootView = rootView

    var inCommit = false
    var dispatchCallsDuringCommit = 0
    var slotLayoutCallsDuringCommit = 0
    var contentSizeCallsDuringCommit = 0
    var scrollOffsetCallsDuringCommit = 0

    host.onDispatchEvent = { _, _, _, _ in
      if inCommit { dispatchCallsDuringCommit += 1 }
    }

    var cb = host.nativeHost.makeVTable()
    let rootPtr = Unmanaged.passUnretained(rootView).toOpaque()
    guard let doc = bake_native_doc_new(&cb, rootPtr) else {
      return XCTFail("expected native document")
    }
    host.docPtr = BakeDocument(doc, host: host, content: rootView)
    defer { host.docPtr = nil }

    guard let rootNode = bake_native_doc_root(doc),
          let listNode = bake_native_node_create(doc, 4) // Tag::List
    else {
      return XCTFail("expected list node")
    }
    bake_native_node_set_style(listNode, 3, 390, UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_style(listNode, 4, 250, UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_style(listNode, 110, 10, UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_style(listNode, 111, 50, UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_style(listNode, 113, Double(BAKE_LIST_FLAG_DYNAMIC_HEIGHT), UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_handlers(listNode, BAKE_HANDLER_SCROLL)

    var slotNodes: [OpaquePointer] = []
    for _ in 0..<8 {
      let slot = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
      bake_native_node_set_style(slot, 3, 390, UInt8(BAKE_UNIT_POINT))
      bake_native_node_set_style(slot, 4, 50, UInt8(BAKE_UNIT_POINT))
      bake_native_node_insert(listNode, slot, nil)
      slotNodes.append(slot)
    }
    bake_native_node_insert(rootNode, listNode, nil)

    var stats = bake_commit_stats()
    inCommit = true
    stats = bake_native_doc_commit(doc, 390, 400)
    inCommit = false
    XCTAssertEqual(dispatchCallsDuringCommit, 0, "no JS dispatch allowed during initial bake_native_doc_commit")

    guard let list = findDescendants(in: rootView, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    let origSlotLayout = list.coreReports.onSlotLayout
    list.coreReports.onSlotLayout = { v, row, origin in
      if inCommit { slotLayoutCallsDuringCommit += 1 }
      origSlotLayout?(v, row, origin)
    }
    let origContentSize = list.coreReports.onContentSize
    list.coreReports.onContentSize = { size in
      if inCommit { contentSizeCallsDuringCommit += 1 }
      origContentSize?(size)
    }
    let origScrollOffset = list.onScrollOffset
    list.onScrollOffset = { v, pt in
      if inCommit { scrollOffsetCallsDuringCommit += 1 }
      origScrollOffset?(v, pt)
    }

    XCTAssertTrue(host.flushPendingListUpdates())
    list.layoutIfNeeded()
    XCTAssertEqual(list.metrics.itemCount, 10)
    XCTAssertFalse(list.visibleCells.isEmpty)

    // Mutate BOTH itemCount (10 -> 15) and a bound slot's height (50 -> 140) in a single commit.
    bake_native_node_set_style(listNode, 110, 15, UInt8(BAKE_UNIT_POINT))
    bake_native_node_set_style(slotNodes[0], 4, 140, UInt8(BAKE_UNIT_POINT))

    inCommit = true
    bake_native_doc_commit_current(doc, &stats)
    inCommit = false

    XCTAssertEqual(dispatchCallsDuringCommit, 0, "no JS dispatch allowed during cb.set_list_config / cb.set_frame")
    XCTAssertEqual(slotLayoutCallsDuringCommit, 0, "no bake_native_doc_set_list_slot_layout allowed during bake_native_doc_commit")
    XCTAssertEqual(contentSizeCallsDuringCommit, 0, "no bake_native_doc_set_list_content_size allowed during bake_native_doc_commit")
    XCTAssertEqual(scrollOffsetCallsDuringCommit, 0, "no bake_native_doc_set_scroll_offset allowed during bake_native_doc_commit")

    // Flushing post-commit applies both the measured height and new item count cleanly.
    XCTAssertTrue(host.flushPendingListUpdates())
    list.layoutIfNeeded()
    XCTAssertEqual(list.metrics.itemCount, 15)
    XCTAssertEqual(list.metrics.totalExtent, 15 * 50 + 90, accuracy: 1.0)
  }

  @MainActor
  func testScrollToIndexCommandInBakeNativeRootViewDynamicAndInverted() throws {
    // 1. Dynamic-height chronological list with distinct heights [50, 120, 80, 160, 70, 90, 110, 130].
    let jsNormal = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "scroll-idx-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 300, 0);
      __bn.style(list, 110, 8, 0);
      __bn.style(list, 111, 60, 0);
      __bn.style(list, 113, 1, 0); // BAKE_LIST_FLAG_DYNAMIC_HEIGHT
      __bn.handlers(list, 2);

      var rowHeights = [50, 120, 80, 160, 70, 90, 110, 130];
      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 60, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.style(slots[slotIdx], 4, rowHeights[rowPos] || 60, 0);
          __bn.commit();
        }
      };
      globalThis.__bnHostEvent = function(name, payload) {
        if (name === "scrollToIdx") {
          __bn.attr(list, "data-bake-scroll-index", payload);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (win1, root1) = try makeHostedRoot(js: jsNormal, width: 390, height: 600)
    defer {
      root1.destroy()
      _ = win1
    }
    guard let list1 = findDescendants(in: root1, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    list1.layoutIfNeeded()
    // Rows 0..3 are now measured: [50, 120, 80, 160]. Scroll to index 3 -> exact Fenwick offset = 50 + 120 + 80 = 250.
    root1.sendEvent("scrollToIdx", payload: "1:3:0")
    list1.layoutIfNeeded()
    XCTAssertEqual(list1.contentOffset.y, 250, accuracy: 1.0)

    // 2. Inverted dynamic-height list: 10 rows (default 80), row 0 = 120, row 1 = 100 -> scrollToIndex(5).
    let jsInv = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "inv-scroll-idx");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 300, 0);
      __bn.style(list, 110, 10, 0);
      __bn.style(list, 111, 80, 0);
      __bn.style(list, 113, 9, 0); // DYNAMIC_HEIGHT | INVERTED
      __bn.handlers(list, 2);

      var rowHeights = [120, 100, 80, 80, 80, 80, 80, 80, 80, 80];
      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 80, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.style(slots[slotIdx], 4, rowHeights[rowPos] || 80, 0);
          __bn.commit();
        }
      };
      globalThis.__bnHostEvent = function(name, payload) {
        if (name === "scrollToIdx") {
          __bn.attr(list, "data-bake-scroll-index", payload);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (win2, root2) = try makeHostedRoot(js: jsInv, width: 390, height: 600)
    defer {
      root2.destroy()
      _ = win2
    }
    guard let list2 = findDescendants(in: root2, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected inverted BakeCollectionList")
    }
    list2.layoutIfNeeded()
    let expectedOffset = list2.metrics.scrollOffsetForIndex(5)
    root2.sendEvent("scrollToIdx", payload: "1:5:0")
    list2.layoutIfNeeded()
    XCTAssertEqual(list2.contentOffset.y, expectedOffset, accuracy: 1.0)
    XCTAssertEqual(
      (list2.metrics.rowOrigin(at: 5) + list2.metrics.rowExtent(at: 5)) - list2.contentOffset.y,
      300,
      accuracy: 1.0,
      "inverted scrollToIndex must align row bottom with viewport bottom"
    )
  }

  @MainActor
  func testRowsCommandInBakeNativeRootViewMovesHeightsAndKeepsThePlace() throws {
    // A normal list, scrolled down: 3 rows at the front.
    let jsNormal = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "rows-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, 10, 0);
      __bn.style(list, 111, 50, 0);
      __bn.style(list, 113, 1, 0); // DYNAMIC_HEIGHT
      __bn.handlers(list, 2);

      var rowHeights = [50, 120, 80, 50, 50, 50, 50, 50, 50, 50];
      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 50, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.style(slots[slotIdx], 4, rowHeights[rowPos] || 50, 0);
          __bn.commit();
        }
      };
      globalThis.__bnHostEvent = function(name, payload) {
        if (name === "addThree") {
          rowHeights = [50, 50, 50].concat(rowHeights);
          __bn.attr(list, "data-bake-list-rows", "1:0:0:3");
          __bn.style(list, 110, rowHeights.length, 0);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (win1, root1) = try makeHostedRoot(js: jsNormal, width: 390, height: 600)
    defer {
      root1.destroy()
      _ = win1
    }
    guard let list1 = findDescendants(in: root1, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }
    list1.layoutIfNeeded()
    XCTAssertEqual(list1.metrics.rowExtent(at: 1), 120, accuracy: 0.5)
    XCTAssertEqual(list1.metrics.rowExtent(at: 2), 80, accuracy: 0.5)

    // Scroll to y = 200 so row 3 is anchored inside viewport.
    list1.setContentOffset(CGPoint(x: 0, y: 200), animated: false)
    list1.layoutIfNeeded()
    let row3Before = list1.metrics.rowOrigin(at: 3) - list1.contentOffset.y

    root1.sendEvent("addThree")
    list1.layoutIfNeeded()

    XCTAssertEqual(list1.metrics.itemCount, 13)
    XCTAssertEqual(list1.metrics.rowExtent(at: 4), 120, accuracy: 0.5, "old row 1 height shifted to row 4")
    XCTAssertEqual(list1.metrics.rowExtent(at: 5), 80, accuracy: 0.5, "old row 2 height shifted to row 5")
    XCTAssertEqual(list1.contentOffset.y, 350, accuracy: 1.0, "scrollOffset shifted by 3 * 50")
    XCTAssertEqual(list1.metrics.rowOrigin(at: 6) - list1.contentOffset.y, row3Before, accuracy: 1.0)

    // An inverted list, scrolled up: 2 rows at the front, which is below the screen.
    let jsInv = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "inv-rows-list");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 300, 0);
      __bn.style(list, 110, 10, 0);
      __bn.style(list, 111, 80, 0);
      __bn.style(list, 113, 9, 0); // DYNAMIC_HEIGHT | INVERTED
      __bn.handlers(list, 2);

      var rowHeights = [140, 110, 80, 80, 80, 80, 80, 80, 80, 80];
      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 80, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.style(slots[slotIdx], 4, rowHeights[rowPos] || 80, 0);
          __bn.commit();
        }
      };
      globalThis.__bnHostEvent = function(name, payload) {
        if (name === "addTwo") {
          rowHeights = [80, 80].concat(rowHeights);
          __bn.attr(list, "data-bake-list-rows", "1:0:0:2");
          __bn.style(list, 110, rowHeights.length, 0);
          __bn.commit();
        }
      };
      __bn.commit();
    """
    let (win2, root2) = try makeHostedRoot(js: jsInv, width: 390, height: 600)
    defer {
      root2.destroy()
      _ = win2
    }
    guard let list2 = findDescendants(in: root2, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected inverted BakeCollectionList")
    }
    list2.layoutIfNeeded()
    XCTAssertEqual(list2.metrics.rowExtent(at: 0), 140, accuracy: 0.5)
    XCTAssertEqual(list2.metrics.rowExtent(at: 1), 110, accuracy: 0.5)

    // Scroll up to view older rows (y = 160).
    list2.setContentOffset(CGPoint(x: 0, y: 160), animated: false)
    list2.layoutIfNeeded()
    let row7Before = list2.metrics.rowOrigin(at: 7) - list2.contentOffset.y

    root2.sendEvent("addTwo")
    list2.layoutIfNeeded()

    XCTAssertEqual(list2.metrics.itemCount, 12)
    XCTAssertEqual(list2.metrics.rowExtent(at: 2), 140, accuracy: 0.5, "old row 0 shifted to row 2")
    XCTAssertEqual(list2.metrics.rowExtent(at: 3), 110, accuracy: 0.5, "old row 1 shifted to row 3")
    XCTAssertEqual(list2.contentOffset.y, 160, accuracy: 1.0, "inverted unpinned scrollOffset must remain unchanged")
    XCTAssertEqual(list2.metrics.rowOrigin(at: 9) - list2.contentOffset.y, row7Before, accuracy: 1.0)
  }

  @MainActor
  func testInvertedCountGrowthDoesNotCauseSpuriousUnbindRebindChurn() {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 390, height: 400)
    for _ in 0..<8 {
      list.registerSlot(UIView(), at: -1)
    }

    var bindEvents: [(Int, Int)] = []
    var unbindEvents: [Int] = []
    list.setBindHandlers(
      onBind: { s, r in bindEvents.append((s, r)) },
      onUnbind: { s in unbindEvents.append(s) }
    )

    let flags: BakeListFlags = [.dynamicHeight, .inverted]
    list.setListConfig(itemCount: 10, itemHeight: 100, horizontal: false, flags: flags)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 600, accuracy: 0.5)

    // Scroll up to read older messages (y = 200 -> rows 4..7 visible).
    list.setContentOffset(CGPoint(x: 0, y: 200), animated: false)
    list.layoutIfNeeded()
    let row7Before = list.metrics.rowOrigin(at: 7) - list.contentOffset.y

    bindEvents.removeAll()
    unbindEvents.removeAll()

    // Grow inverted list from 10 -> 15 (5 older messages added at top of content).
    list.setListConfig(itemCount: 15, itemHeight: 100, horizontal: false, flags: flags)
    list.layoutIfNeeded()

    XCTAssertEqual(list.contentOffset.y, 700, accuracy: 0.5, "inverted anchor must advance by +500")
    XCTAssertEqual(list.metrics.rowOrigin(at: 7) - list.contentOffset.y, row7Before, accuracy: 0.5)
    XCTAssertTrue(unbindEvents.isEmpty, "inverted count growth must not unbind previously visible rows, got \(unbindEvents)")
    XCTAssertTrue(bindEvents.isEmpty, "inverted count growth must not rebind previously visible rows, got \(bindEvents)")
  }

  @MainActor
  func testScrollContainerForTestSettlesDynamicSlotMeasurementsAndCoreRects() throws {
    // Dynamic-height list where JS sets slot heights on `bind` WITHOUT calling `__bn.commit()` inside bind:
    // `scrollContainerForTest` must commit AND settle pending dynamic slot measurements cleanly.
    let js = """
      var root = __bn.root();
      var list = __bn.create(4);
      __bn.attr(list, "data-testid", "dyn-scroll-test");
      __bn.style(list, 3, 390, 0);
      __bn.style(list, 4, 200, 0);
      __bn.style(list, 110, 12, 0);
      __bn.style(list, 111, 50, 0);
      __bn.style(list, 113, 1, 0); // DYNAMIC_HEIGHT
      __bn.handlers(list, 2);

      var rowHeights = [50, 50, 50, 50, 50, 110, 130, 90, 50, 50, 50, 50];
      var slots = [];
      for (var i = 0; i < 8; i++) {
        var slot = __bn.create(0);
        __bn.style(slot, 3, 390, 0);
        __bn.style(slot, 4, 50, 0);
        __bn.insert(list, slot, null);
        slots.push(slot);
      }
      __bn.insert(root, list, null);

      var listKey = __bn.key(list);
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (key === listKey && type === "bind") {
          var slotIdx = Math.floor(payload / 16777216);
          var rowPos = payload - slotIdx * 16777216;
          __bn.style(slots[slotIdx], 4, rowHeights[rowPos] || 50, 0);
          __bn.attr(slots[slotIdx], "data-testid", "dyn-row-" + rowPos);
        }
      };
      __bn.commit();
    """
    let (window, root) = try makeHostedRoot(js: js, width: 390, height: 600)
    defer {
      root.destroy()
      window.isHidden = true
    }
    guard let list = findDescendants(in: root, matching: { $0 is BakeCollectionList }).first as? BakeCollectionList else {
      return XCTFail("expected BakeCollectionList")
    }

    let applied = root.scrollContainerForTest(testId: "dyn-scroll-test", x: 0, y: 250)
    XCTAssertEqual(applied?.y ?? -1, 250, accuracy: 0.5)
    // Rows 5 (110pt) and 6 (130pt) became visible at y = 250 and must be measured and synced to bake-core.
    XCTAssertEqual(list.metrics.rowExtent(at: 5), 110, accuracy: 1.0)
    XCTAssertEqual(list.metrics.rowExtent(at: 6), 130, accuracy: 1.0)
    let slot5 = try XCTUnwrap(root.transitionSource(id: "dyn-row-5"))
    let slot6 = try XCTUnwrap(root.transitionSource(id: "dyn-row-6"))
    let rect5 = try XCTUnwrap(root.coreRectForTesting(slot5))
    let rect6 = try XCTUnwrap(root.coreRectForTesting(slot6))
    XCTAssertEqual(rect5.minY, 0, accuracy: 1.0)
    XCTAssertEqual(rect5.height, 110, accuracy: 1.0)
    XCTAssertEqual(rect6.minY, 110, accuracy: 1.0)
    XCTAssertEqual(rect6.height, 130, accuracy: 1.0)
  }
}
#endif
