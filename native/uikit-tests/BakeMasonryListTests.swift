import XCTest
@testable import BakeNativeKit

final class BakeMasonryListTests: XCTestCase {
  func testProvisionalSlotHeightDoesNotConfirmTheRow() {
    var layout = BakeMasonryLayout(count: 6, defaultExtent: 100)
    _ = layout.setMeasured(row: 2, extent: 150, scrollY: 0, viewportHeight: 400, edge: 0, mayChange: true)
    XCTAssertEqual(layout.itemExtent(at: 2), 150)
    XCTAssertFalse(layout.isMeasured(2))
    _ = layout.setMeasured(row: 2, extent: 150, scrollY: 0, viewportHeight: 400, edge: 0)
    XCTAssertTrue(layout.isMeasured(2))
  }

  func testShortestColumnPlacementWithGaps() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 408, height: 400), currentScrollOffset: 0)
    let flags = BakeListFlags.masonryFlags(columns: 2, dynamicHeight: true)
    metrics.syncConfig(
      itemCount: 4,
      itemHeight: 100,
      horizontal: false,
      flags: flags,
      currentScrollOffset: 0,
      columnGap: 8,
      rowGap: 12
    )

    _ = metrics.recordMeasuredExtent(row: 0, extent: 200, currentScrollOffset: 0)
    _ = metrics.recordMeasuredExtent(row: 1, extent: 120, currentScrollOffset: 0)

    XCTAssertEqual(metrics.rowFrame(at: 0), CGRect(x: 0, y: 0, width: 200, height: 200))
    XCTAssertEqual(metrics.rowFrame(at: 1), CGRect(x: 208, y: 0, width: 200, height: 120))
    // Card 2 goes into shorter column 1 below card 1 + rowGap (120 + 12 = 132).
    XCTAssertEqual(metrics.rowFrame(at: 2), CGRect(x: 208, y: 132, width: 200, height: 100))

    // Card 2 measures 60pt -> col 1 bottom is 192 < col 0 bottom 200 -> card 3 also goes in col 1.
    _ = metrics.recordMeasuredExtent(row: 2, extent: 60, currentScrollOffset: 0)
    XCTAssertEqual(metrics.rowFrame(at: 3), CGRect(x: 208, y: 204, width: 200, height: 100))
  }

  func testLaterHeightChangeStaysInLockedColumn() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 410, height: 500), currentScrollOffset: 0)
    let flags = BakeListFlags.masonryFlags(columns: 2, dynamicHeight: true)
    metrics.syncConfig(
      itemCount: 4,
      itemHeight: 100,
      horizontal: false,
      flags: flags,
      currentScrollOffset: 0,
      columnGap: 10,
      rowGap: 10
    )

    _ = metrics.recordMeasuredExtent(row: 0, extent: 100, currentScrollOffset: 0)
    _ = metrics.recordMeasuredExtent(row: 1, extent: 140, currentScrollOffset: 0)
    _ = metrics.recordMeasuredExtent(row: 2, extent: 100, currentScrollOffset: 0)
    _ = metrics.recordMeasuredExtent(row: 3, extent: 100, currentScrollOffset: 0)

    XCTAssertEqual(metrics.rowFrame(at: 2).origin, CGPoint(x: 0, y: 110))
    XCTAssertEqual(metrics.rowFrame(at: 3).origin, CGPoint(x: 210, y: 150))

    // Growing card 0 shifts card 2 down inside column 0 without moving it to column 1.
    _ = metrics.recordMeasuredExtent(row: 0, extent: 220, currentScrollOffset: 0)
    XCTAssertEqual(metrics.rowFrame(at: 2).origin, CGPoint(x: 0, y: 230))
    XCTAssertEqual(metrics.rowFrame(at: 3).origin, CGPoint(x: 210, y: 150))
  }

  func testColumnCountChangePreservesScrollAnchor() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 408, height: 400), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 60,
      itemHeight: 150,
      horizontal: false,
      flags: .masonryFlags(columns: 2),
      currentScrollOffset: 0,
      columnGap: 8,
      rowGap: 8
    )

    let scroll2 = metrics.scrollOffsetForIndex(20)
    let scroll3 = metrics.syncConfig(
      itemCount: 60,
      itemHeight: 150,
      horizontal: false,
      flags: .masonryFlags(columns: 3),
      currentScrollOffset: scroll2,
      columnGap: 8,
      rowGap: 8
    )
    XCTAssertEqual(metrics.rowOrigin(at: 20) - scroll3, 0, accuracy: 1.0)
  }
}
