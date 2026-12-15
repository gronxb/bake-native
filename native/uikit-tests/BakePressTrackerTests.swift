import CoreGraphics
import XCTest

@testable import BakeNativeKit

/// A press lands on lift at any duration, as the web's `click` does; only moving past the tap
/// allowance or a second finger turns it into something else.
final class BakePressTrackerTests: XCTestCase {
  func testALiftWhereTheFingerWentDownIsAPress() {
    var press = BakePressTracker()
    press.began(at: CGPoint(x: 20, y: 20), fingers: 1)
    XCTAssertTrue(press.ended(at: CGPoint(x: 20, y: 20)))
  }

  func testSmallMovementStillPresses() {
    var press = BakePressTracker()
    press.began(at: CGPoint(x: 20, y: 20), fingers: 1)
    XCTAssertTrue(press.moved(to: CGPoint(x: 26, y: 28)))
    XCTAssertTrue(press.ended(at: CGPoint(x: 27, y: 27)))
  }

  func testMovingPastTheAllowanceIsNotAPressEvenWhenTheFingerComesBack() {
    var press = BakePressTracker()
    press.began(at: CGPoint(x: 20, y: 20), fingers: 1)
    XCTAssertFalse(press.moved(to: CGPoint(x: 20, y: 40)))
    XCTAssertFalse(press.ended(at: CGPoint(x: 20, y: 20)))
  }

  func testASecondFingerIsNotAPress() {
    var press = BakePressTracker()
    press.began(at: CGPoint(x: 20, y: 20), fingers: 1)
    press.began(at: CGPoint(x: 60, y: 20), fingers: 2)
    XCTAssertFalse(press.ended(at: CGPoint(x: 20, y: 20)))
  }

  func testLiftWithoutADownIsNotAPress() {
    var press = BakePressTracker()
    XCTAssertFalse(press.ended(at: CGPoint(x: 20, y: 20)))
  }
}
