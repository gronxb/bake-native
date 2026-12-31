import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import CBakeNativeRust
import UIKit
#endif

final class BakeListVisibleItemsTests: XCTestCase {
  func testOptInDoesNotChangeTheColumnCount() {
    XCTAssertEqual(BakeListFlags.visibleItemsChange.rawValue, 1 << 11)
    for columns in 1...64 {
      let flags = BakeListFlags.masonryFlags(columns: columns).union(.visibleItemsChange)
      XCTAssertEqual(flags.numColumns, columns)
    }
  }

  func testFirstViewportAndChangesWithoutScrolling() {
    var metrics = BakeListMetrics()
    var reports = BakeListReports()
    XCTAssertNil(reports.changedVisibleItems(in: metrics, at: 0))
    metrics.setViewport(size: CGSize(width: 300, height: 120), currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [])
    XCTAssertNil(reports.changedVisibleItems(in: metrics, at: 0))

    metrics.syncConfig(itemCount: 8, itemHeight: 60, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [0, 1])
    _ = metrics.recordMeasuredExtent(row: 1, extent: 0, currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [0, 2])
    _ = metrics.recordMeasuredExtent(row: 0, extent: 123, currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [0])
    XCTAssertNil(reports.changedVisibleItems(in: metrics, at: 2))
    metrics.setViewport(size: CGSize(width: 300, height: 124), currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [0, 2])
    metrics.syncConfig(itemCount: 0, itemHeight: 60, horizontal: false, flags: .dynamicHeight, currentScrollOffset: 0)
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [])
    reports.forgetVisibleItems()
    XCTAssertEqual(reports.changedVisibleItems(in: metrics, at: 0), [])
  }

  func testHorizontalAndInvertedEdgesAreExclusiveInDataOrder() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 100, height: 40), currentScrollOffset: 0)
    metrics.syncConfig(itemCount: 5, itemHeight: 50, horizontal: true, flags: [], currentScrollOffset: 0)
    XCTAssertEqual(metrics.visibleItems(at: 50), [1, 2])
    XCTAssertEqual(metrics.visibleItems(at: 51), [1, 2, 3])
    metrics.syncConfig(itemCount: 5, itemHeight: 50, horizontal: true, flags: .inverted, currentScrollOffset: 0)
    XCTAssertEqual(metrics.visibleItems(at: 50), [2, 3])
    XCTAssertEqual(metrics.visibleItems(at: 51), [1, 2, 3])
  }

  func testMasonryUsesTheExactBandAcrossUnequalColumns() {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 300, height: 50), currentScrollOffset: 0)
    metrics.syncConfig(
      itemCount: 8, itemHeight: 100, horizontal: false, flags: .masonryFlags(columns: 2),
      currentScrollOffset: 0, rowGap: 12
    )
    _ = metrics.recordMeasuredExtent(row: 0, extent: 200, currentScrollOffset: 0)
    XCTAssertEqual(metrics.visibleItems(at: 100), [0, 2])
    XCTAssertEqual(metrics.visibleItems(at: 200), [2, 3, 4])
  }

  #if canImport(UIKit)
  @MainActor
  func testDeliveryAfterLayoutAndSubscriptionCancellation() async {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 300, height: 120)
    for _ in 0..<12 { list.registerSlot(UIView(), at: -1) }
    var events: [[Int]] = []
    let host = BakeUIKitHost()
    let node = OpaquePointer(Unmanaged.passUnretained(list).toOpaque())
    let mask = UInt32(BAKE_HANDLER_SCROLL) | UInt32(BAKE_HANDLER_LIST_BIND_ONLY)
    host.setHandlers(view: list, node: node, mask: mask)
    host.onDispatchEvent = { target, type, _, extra in
      XCTAssertEqual(target, node)
      if type == "bind" { return }
      XCTAssertEqual(type, "visibleitemschange")
      guard let body = extra as? [String: [Int]], let indices = body["indices"] else {
        return XCTFail("Expected the visible row indices")
      }
      events.append(indices)
    }
    defer { host.onDispatchEvent = nil }
    func configure(_ flags: BakeListFlags) {
      list.setListConfig(itemCount: 20, itemHeight: 60, flags: flags)
      list.layoutIfNeeded()
    }
    func drain() async {
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        DispatchQueue.main.async { continuation.resume() }
      }
    }

    configure([])
    await drain()
    XCTAssertTrue(events.isEmpty)
    configure(.visibleItemsChange)
    XCTAssertTrue(events.isEmpty)
    await drain()
    XCTAssertEqual(events, [[0, 1]])
    list.setContentOffset(CGPoint(x: 0, y: 60), animated: false)
    list.layoutIfNeeded()
    list.setNeedsLayout()
    list.layoutIfNeeded()
    await drain()
    XCTAssertEqual(events, [[0, 1], [1, 2]])
    list.setContentOffset(CGPoint(x: 0, y: 120), animated: false)
    list.layoutIfNeeded()
    configure([])
    await drain()
    XCTAssertEqual(events, [[0, 1], [1, 2]])
    configure(.visibleItemsChange)
    await drain()
    XCTAssertEqual(events, [[0, 1], [1, 2], [2, 3]])
  }
  #endif
}
