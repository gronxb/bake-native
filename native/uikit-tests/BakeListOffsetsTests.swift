import CoreGraphics
import XCTest
@testable import BakeNativeKit

final class BakeListOffsetsTests: XCTestCase {
  private let offsets = BakeListOffsets(start: CGPoint(x: 3, y: 20), end: CGPoint(x: 5, y: 40))

  func testAnOffsetCountsFromTheStartOfTheContent() {
    XCTAssertEqual(offsets.fromStart(CGPoint(x: -3, y: -20)), .zero)
    XCTAssertEqual(offsets.fromStart(CGPoint(x: 7, y: 80)), CGPoint(x: 10, y: 100))
    XCTAssertEqual(offsets.contentOffset(for: CGPoint(x: 10, y: 100)), CGPoint(x: 7, y: 80))
  }

  func testAPullOverTheStartCountsAsTheStart() {
    XCTAssertEqual(offsets.fromStart(CGPoint(x: -30, y: -90)), .zero)
  }

  func testATargetEndsWhereTheContentWithItsInsetsEnds() {
    let content = CGSize(width: 300, height: 1000)
    let viewport = CGSize(width: 200, height: 400)
    let clamped = { (x: CGFloat, y: CGFloat) in
      self.offsets.clamped(CGPoint(x: x, y: y), content: content, viewport: viewport)
    }
    XCTAssertEqual(clamped(50, 500), CGPoint(x: 50, y: 500))
    XCTAssertEqual(clamped(-1, -1), .zero)
    XCTAssertEqual(clamped(5000, 5000), CGPoint(x: 108, y: 660))
  }

  func testContentSmallerThanTheListDoesNotScroll() {
    let small = CGSize(width: 100, height: 100)
    let clamped = offsets.clamped(
      CGPoint(x: 50, y: 50), content: small, viewport: CGSize(width: 200, height: 400)
    )
    XCTAssertEqual(clamped, .zero)
  }
}
