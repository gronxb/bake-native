import CoreGraphics
import XCTest
@testable import BakeNativeKit

final class BakeListScrollSpaceTests: XCTestCase {
  private let space = BakeListScrollSpace(before: CGPoint(x: 10, y: 20), after: CGPoint(x: 3, y: 5))

  func testAnOffsetCountsFromTheContentAndUIKitsFromTheInset() {
    XCTAssertEqual(space.offset(of: CGPoint(x: -10, y: -20)), .zero)
    XCTAssertEqual(space.offset(of: CGPoint(x: 90, y: 80)), CGPoint(x: 100, y: 100))
    XCTAssertEqual(space.raw(of: CGPoint(x: 100, y: 100)), CGPoint(x: 90, y: 80))
  }

  func testAListThatBouncesAtItsStartStandsAtZero() {
    XCTAssertEqual(space.offset(of: CGPoint(x: -60, y: -21)), .zero)
  }

  func testATargetStaysInTheContentWithTheInsets() {
    let content = CGSize(width: 100, height: 1000)
    let size = CGSize(width: 100, height: 300)
    XCTAssertEqual(space.clamped(CGPoint(x: 0, y: 5000), content: content, in: size), CGPoint(x: 0, y: 725))
    XCTAssertEqual(space.clamped(CGPoint(x: -4, y: -4), content: content, in: size), .zero)
    XCTAssertEqual(space.clamped(CGPoint(x: 0, y: 400), content: content, in: size), CGPoint(x: 0, y: 400))
  }

  func testAContentThatFitsHasOneOffset() {
    let none = BakeListScrollSpace()
    let target = CGPoint(x: 40, y: 40)
    XCTAssertEqual(none.clamped(target, content: CGSize(width: 50, height: 60), in: CGSize(width: 100, height: 100)), .zero)
  }
}
