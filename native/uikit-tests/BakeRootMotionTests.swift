import CoreGraphics
import XCTest
@testable import BakeNativeKit

final class BakeRootMotionTests: XCTestCase {
  private final class Window {}
  private let window = Window()

  private func place(y: CGFloat = 0, height: CGFloat = 300, bar: CGFloat = 62, screenX: CGFloat = 0, screenY: CGFloat = 0, windowBar: CGFloat = 62) -> BakeRootPlace {
    BakeRootPlace(
      window: ObjectIdentifier(window),
      windowInsets: BakeRootInsets(top: windowBar, left: 0, bottom: 34, right: 0),
      screenOrigin: CGPoint(x: screenX, y: screenY),
      screenInsets: BakeRootInsets(top: bar, left: 0, bottom: 34, right: 0),
      origin: CGPoint(x: screenX, y: y),
      size: CGSize(width: 402, height: height)
    )
  }

  /// A root whose page has the insets of `place()`.
  private func motion() -> BakeRootMotion {
    var motion = BakeRootMotion()
    XCTAssertTrue(motion.takes(at: place(), animated: false), "the first place")
    return motion
  }

  func testOnlyAMoveWaits() {
    let other = Window()
    var elsewhere = place(y: 4)
    elsewhere.window = ObjectIdentifier(other)
    for (name, next, waits) in [
      ("moved", place(y: 4), true),
      ("moved together with its screen", place(y: 4, bar: 58, screenY: 4), true),
      ("moved sideways with its screen", place(screenX: 40), true),
      ("a bar of a screen that comes in from the side", place(bar: 116, screenX: 40), false),
      ("a new size", place(y: 4, height: 400), false),
      ("a bar of its screen", place(y: 4, bar: 116), false),
      ("a bar of the window", place(y: 4, windowBar: 20), false),
      ("another window", elsewhere, false),
      ("not moved", place(), false),
    ] {
      var motion = motion()
      XCTAssertEqual(motion.takes(at: next, animated: false), !waits, name)
      XCTAssertEqual(motion.isMoving, waits, name)
    }
    var motion = motion()
    XCTAssertTrue(motion.takes(at: place(y: 4), animated: true), "UIKit gives the insets of the end")
    XCTAssertTrue(motion.takes(at: nil, animated: false), "no window")
    XCTAssertTrue(motion.takes(at: place(y: 8), animated: false), "the first place in a window again")
  }

  func testABarThatChangesEndsTheWait() {
    var motion = motion()
    XCTAssertFalse(motion.takes(at: place(y: 4), animated: false))
    XCTAssertTrue(motion.takes(at: place(y: 8, bar: 116), animated: false))
    XCTAssertFalse(motion.isMoving)
    XCTAssertFalse(motion.takes(at: place(y: 12, bar: 116), animated: false), "it moves on")
  }

  /// Frames at `rate`; the app moves the root on every `every`th one for 30 frames, then stops.
  /// The first frame that is rest, counted from the last move.
  private func restAfterCodeMoves(rate: Double, every: Int, missed: Int? = nil) -> Int? {
    var motion = motion()
    XCTAssertFalse(motion.takes(at: place(y: 1), animated: false))
    var y: CGFloat = 1
    for frame in 0..<90 {
      if frame < 30, frame % every == 0, frame != missed { y += 4 }
      if motion.isAtRest(origin: CGPoint(x: 0, y: y), touched: false, at: 1000 + Double(frame) / rate) {
        return frame - (29 / every) * every
      }
    }
    return nil
  }

  func testRestAfterMovesByCode() {
    XCTAssertEqual(restAfterCodeMoves(rate: 60, every: 1), 3, "50 ms at 60 Hz")
    XCTAssertEqual(restAfterCodeMoves(rate: 120, every: 1), 6, "50 ms at 120 Hz")
    XCTAssertEqual(restAfterCodeMoves(rate: 120, every: 2), 6, "60 moves a second on a screen with 120 Hz")
    XCTAssertEqual(restAfterCodeMoves(rate: 60, every: 1, missed: 10), 3, "one missed frame is not rest")
    XCTAssertEqual(restAfterCodeMoves(rate: 120, every: 2, missed: 10), 6, "one missed move is not rest")
  }

  func testRestAfterAFinger() {
    for rate in [60.0, 120.0] {
      var motion = motion()
      XCTAssertFalse(motion.takes(at: place(y: 1), animated: false))
      var time = 1000.0
      func frame(_ y: CGFloat, touched: Bool) -> Bool {
        time += 1 / rate
        return motion.isAtRest(origin: CGPoint(x: 0, y: y), touched: touched, at: time)
      }
      XCTAssertFalse(frame(4, touched: true))
      for _ in 0..<200 { XCTAssertFalse(frame(8, touched: true), "a finger that holds still") }
      XCTAssertTrue(frame(8, touched: false), "the second frame at this position, and nobody holds it")
    }
  }

  func testAFrameWithoutAMoveIsNoRest() {
    var motion = motion()
    XCTAssertFalse(motion.isAtRest(origin: .zero, touched: false, at: 1))
    XCTAssertFalse(motion.isAtRest(origin: .zero, touched: false, at: 2))
  }
}
