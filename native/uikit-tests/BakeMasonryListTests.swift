import XCTest
@testable import BakeNativeKit

final class BakeMasonryListTests: XCTestCase {
  func testFullWidthRowsUseTheViewportOnceAndSetTheNextScrollGoal() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 408, height: 80), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 5, itemHeight: 150, horizontal: false, flags: .masonryFlags(columns: 2),
      currentScrollOffset: 0, columnGap: 8, rowGap: 8
    )
    metrics.setFullWidthRows([0, 3, 4], currentScrollOffset: 0)
    for (row, height) in [90, 100, 150, 70, 100].enumerated() {
      metrics.recordMeasuredExtent(row: row, extent: CGFloat(height), currentScrollOffset: 0)
    }
    XCTAssertEqual((0..<5).map { metrics.rowOrigin(at: $0) }, [0, 98, 98, 256, 334])
    XCTAssertEqual(metrics.rowFrame(at: 3), CGRect(x: 0, y: 256, width: 408, height: 70))
    XCTAssertEqual(metrics.rowFrame(at: 4), CGRect(x: 0, y: 334, width: 408, height: 100))
    XCTAssertEqual(metrics.masonryLayout?.items(in: 256, maxY: 326), [3])
    XCTAssertEqual(metrics.scrollOffsetForIndex(4), 334)
    let adjusted = metrics.recordMeasuredExtent(row: 3, extent: 120, currentScrollOffset: 334)
    XCTAssertEqual(adjusted.nextScrollOffset, 384)
    XCTAssertEqual(metrics.scrollOffsetForIndex(4), 384)
  }

  func testReusedCardAndSectionNeedMeasurementsAtTheirNewWidths() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 408, height: 80), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 4, itemHeight: 100, horizontal: false, flags: .masonryFlags(columns: 2),
      currentScrollOffset: 0, columnGap: 8
    )
    metrics.recordMeasuredExtent(row: 0, extent: 175, currentScrollOffset: 0)
    metrics.setFullWidthRows([0], currentScrollOffset: 0)
    XCTAssertFalse(metrics.isMeasured(0))
    XCTAssertFalse(metrics.acceptsSlotWidth(200, at: 0))
    XCTAssertTrue(metrics.acceptsSlotWidth(408, at: 0))
    metrics.recordMeasuredExtent(row: 0, extent: 85, currentScrollOffset: 0)
    XCTAssertEqual(metrics.rowFrame(at: 1).minY, 85)
    metrics.apply(.init(edits: [0, 0, 1], oldRow: -2, newRow: -2), count: 5, currentScrollOffset: 0)
    metrics.setFullWidthRows([1], currentScrollOffset: 0)
    XCTAssertEqual(metrics.rowFrame(at: 1), CGRect(x: 0, y: 100, width: 408, height: 85))
    metrics.setFullWidthRows([], currentScrollOffset: 0)
    XCTAssertFalse(metrics.isMeasured(1))
    XCTAssertFalse(metrics.acceptsSlotWidth(408, at: 1))
    XCTAssertTrue(metrics.acceptsSlotWidth(200, at: 1))
    XCTAssertEqual(metrics.rowFrame(at: 1).width, 200)
  }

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
