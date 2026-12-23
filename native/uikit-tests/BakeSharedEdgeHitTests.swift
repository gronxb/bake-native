#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// #769: two boxes share an edge. The first device pixel after it is drawn by the second box, so a
/// touch there belongs to that box, also when the first one paints last. The core has the same rule.
@MainActor
final class BakeSharedEdgeHitTests: XCTestCase {
  /// The frames and the touch of the failing E2E run, iPhone 16 at scale 3.
  func testTouchOnTheFirstPixelOfTheSecondButtonHitsIt() {
    XCTAssertEqual(ownerOfFirstPixel(parent: 296, width: 288, scale: 3), "second")
  }

  func testEveryPixelColumnAtEveryScale() {
    for scale in [1, 2, 3] {
      var wrong: [Int] = []
      for parent in 0..<(200 * scale)
      where ownerOfFirstPixel(parent: parent, width: 96 * scale, scale: scale) != "second" { wrong.append(parent) }
      XCTAssertEqual(wrong.count, 0, "scale \(scale): \(wrong.count) of \(200 * scale), first \(wrong.prefix(5))")
    }
  }

  func testTheLastPixelOfTheFirstButtonStaysItsOwn() {
    XCTAssertEqual(ownerOfFirstPixel(parent: 296, width: 288, scale: 3, offset: -1), "first")
  }

  /// All lengths in device pixels. Frames are 32-bit as the core sends them; touches are 64-bit.
  private func ownerOfFirstPixel(parent: Int, width: Int, scale: Int, offset: Int = 0) -> String {
    let left = Float(parent) / Float(scale)
    let edge = Float(parent + width) / Float(scale)
    let root = BakeView(frame: CGRect(x: 0, y: 0, width: 800, height: 100))
    let row = BakeView(frame: CGRect(x: CGFloat(left), y: 0, width: 400, height: 40))
    let second = BakeView(frame: CGRect(x: CGFloat(edge - left), y: 0, width: 96, height: 40))
    let first = BakeView(frame: CGRect(x: 0, y: 0, width: CGFloat(edge - left), height: 40))
    root.addSubview(row)
    row.addSubview(second)
    row.addSubview(first)
    let hit = root.hitTest(CGPoint(x: CGFloat(parent + width + offset) / CGFloat(scale), y: 20), with: nil)
    return hit === second ? "second" : hit === first ? "first" : "neither"
  }
}
#endif
