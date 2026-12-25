import CoreGraphics
import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit
#endif

/// The rows of a `<List>` lie inside its padding, and the padding scrolls with them. The numbers are Chromium's
/// for a 300 x 200 scroller with a padding of 20 / 32 / 40 / 16 (top, right, bottom, left) and rows of 50.
final class BakeListPaddingTests: XCTestCase {
  private static let insets = BakeListInsets(top: 20, right: 32, bottom: 40, left: 16)

  private func metrics(_ count: Int, horizontal: Bool = false, flags: BakeListFlags = []) -> BakeListMetrics {
    var metrics = BakeListMetrics()
    metrics.setViewport(size: CGSize(width: 300, height: 200), currentScrollOffset: 0)
    _ = metrics.setInsets(Self.insets, currentScrollOffset: 0)
    metrics.syncConfig(itemCount: count, itemHeight: 50, horizontal: horizontal, flags: flags, currentScrollOffset: 0)
    return metrics
  }

  func testRowsStartInsideThePadding() {
    let list = metrics(20)
    XCTAssertEqual(list.rowFrame(at: 0), CGRect(x: 16, y: 20, width: 252, height: 50))
    XCTAssertEqual(list.rowContentOriginPoint(at: 1), CGPoint(x: 16, y: 70))
    XCTAssertEqual(list.contentSize, CGSize(width: 300, height: 1060))
    XCTAssertEqual(list.maxScroll, 860)
    XCTAssertEqual(list.rowOrigin(at: 19) - list.maxScroll, 110)
  }

  func testAHorizontalListHasThePaddingAtItsStartAndEnd() {
    let list = metrics(20, horizontal: true)
    XCTAssertEqual(list.rowFrame(at: 0), CGRect(x: 16, y: 20, width: 50, height: 140))
    XCTAssertEqual(list.contentSize, CGSize(width: 1048, height: 200))
    XCTAssertEqual(list.rowOrigin(at: 19) - list.maxScroll, 218)
  }

  /// As `scrollIntoView({ block: 'start' })`.
  func testScrollToIndexCountsThePadding() {
    let list = metrics(20)
    for (index, offset) in [(0, 20), (5, 270), (10, 520), (16, 820), (17, 860), (19, 860)] {
      XCTAssertEqual(list.scrollOffsetForIndex(index), CGFloat(offset), "row \(index)")
    }
  }

  func testAShortListAtTheEndStaysAboveThePadding() {
    XCTAssertEqual(metrics(2, flags: .alignToEnd).rowOrigin(at: 1), 110)
    XCTAssertEqual(metrics(2, flags: .inverted).rowOrigin(at: 0), 110)
    XCTAssertEqual(metrics(2, flags: .inverted).contentExtent, 200)
  }

  func testAChangeKeepsTheOffsetWithinTheEnd() {
    var list = metrics(20)
    let taller = BakeListInsets(top: 30, right: 32, bottom: 40, left: 16)
    XCTAssertEqual(list.setInsets(taller, currentScrollOffset: 270), 270)
    XCTAssertEqual(list.rowOrigin(at: 5) - 270, 10)
    XCTAssertEqual(list.setInsets(.zero, currentScrollOffset: 860), 800)
    var pinned = metrics(20, flags: .stickyToBottom)
    XCTAssertEqual(pinned.scrollOffset, 860)
    let lower = BakeListInsets(top: 20, right: 32, bottom: 60, left: 16)
    XCTAssertEqual(pinned.setInsets(lower, currentScrollOffset: 860), 880)
  }

  func testTheVisibleRowsAreThoseInTheRect() {
    for flags in [[], .alignToEnd, .inverted] as [BakeListFlags] {
      for count in [1, 2, 3, 20] {
        let list = metrics(count, flags: flags)
        for y in stride(from: CGFloat(0), through: list.maxScroll, by: 7) {
          let rect = CGRect(x: 0, y: y, width: 300, height: 200)
          let expected = (0..<count).filter { list.rowFrame(at: $0).intersects(rect) }
          XCTAssertEqual(Array(list.visibleRowRange(in: rect)), expected, "\(flags) \(count) rows at \(y)")
        }
      }
    }
  }

#if canImport(UIKit)
  @MainActor
  func testAChangeOfThePaddingMovesTheCellsAndBindsNone() throws {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
    for _ in 0..<10 { list.registerSlot(UIView(), at: -1) }
    var bound: [Int] = []
    list.setBindHandlers(onBind: { _, row in bound.append(row) }, onUnbind: nil)
    list.setContentInsets(Self.insets)
    list.setListConfig(itemCount: 20, itemHeight: 50)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentSize, CGSize(width: 300, height: 1060))
    XCTAssertEqual(try XCTUnwrap(list.cellForItem(at: [0, 0])).frame, CGRect(x: 16, y: 20, width: 252, height: 50))

    _ = list.scrollToIndex(5, animated: false)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 270)
    let cell = try XCTUnwrap(list.cellForItem(at: [0, 6]))
    bound = []
    list.setContentInsets(BakeListInsets(top: 30, right: 32, bottom: 40, left: 16))
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 270)
    XCTAssertTrue(list.cellForItem(at: [0, 6]) === cell)
    XCTAssertEqual(cell.frame.minY, 330)
    XCTAssertEqual(bound, [4], "only the row that comes in at the top is bound")

    _ = list.scrollToProgrammatic(CGPoint(x: 0, y: 5000), animated: false)
    list.layoutIfNeeded()
    list.setContentInsets(.zero)
    list.layoutIfNeeded()
    XCTAssertEqual(list.contentOffset.y, 800)
  }
#endif
}
