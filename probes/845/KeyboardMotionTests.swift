#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// The heights the page follows while the keyboard moves. The layer's own clock stands still here and
/// the test sets it, so a sample does not depend on the speed of the machine.
@MainActor
final class KeyboardMotionTests: XCTestCase {
  private struct Move { let name: String, from: CGFloat, to: CGFloat, rate: Int }

  private let duration = 0.383
  private let zero = 100.0
  private let curve = UIView.AnimationOptions(rawValue: 7 << 16)
  private let moves = [60, 120].flatMap { rate in
    [Move(name: "show at \(rate) Hz", from: 0, to: 308, rate: rate), Move(name: "hide at \(rate) Hz", from: 308, to: 0, rate: rate)]
  }

  private func withMotion<T>(_ body: (UIView) throws -> T) rethrows -> T {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let motion = UIView()
    window.addSubview(motion)
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    motion.layer.speed = 0
    motion.layer.timeOffset = zero
    CATransaction.flush()
    return try body(motion)
  }

  private func height(_ motion: UIView, at time: Double) throws -> CGFloat {
    motion.layer.timeOffset = zero + time
    CATransaction.flush()
    return try XCTUnwrap(motion.layer.presentation()).position.y
  }

  private func start(_ motion: UIView, from: CGFloat, to: CGFloat, rate: Int) {
    BakeNativeRootView.startKeyboardMotion(motion, from: from, to: to, duration: duration, curve: curve, framesPerSecond: rate)
    CATransaction.flush()
    XCTAssertNotNil(motion.layer.animation(forKey: "position"), "the motion is animated")
  }

  /// UIKit's own keyboard curve, without the head start.
  private func keyboard(from: CGFloat, to: CGFloat, at times: [Double]) throws -> [CGFloat] {
    try withMotion { motion in
      motion.center.y = from
      UIView.animate(withDuration: duration, delay: 0, options: curve) { motion.center.y = to }
      CATransaction.flush()
      return try times.map { try height(motion, at: $0) }
    }
  }

  /// A main thread that is late reads the layer after the time its tick is for: in the last frame, or past the end.
  func testTheLastFrameAndTheTimeAfterTheEndAreAtTheTarget() throws {
    for move in moves {
      let frame = 1.0 / Double(move.rate)
      try withMotion { motion in
        start(motion, from: move.from, to: move.to, rate: move.rate)
        for part in [0.02, 0.25, 0.5, 0.75, 0.98, 1.5, 4] {
          let height = try height(motion, at: duration - frame + part * frame)
          XCTAssertEqual(height, move.to, accuracy: 0.5, "\(move.name), \(part) of the last frame")
        }
      }
    }
  }

  /// Every earlier sample is the height the keyboard has one refresh later.
  func testTheHeightIsOneRefreshAheadOfTheKeyboard() throws {
    for move in moves {
      let frame = 1.0 / Double(move.rate)
      let times = Array(stride(from: 0, to: duration - 1.5 * frame, by: frame))
      let expected = try keyboard(from: move.from, to: move.to, at: times.map { $0 + frame })
      let heights = try withMotion { motion in
        start(motion, from: move.from, to: move.to, rate: move.rate)
        return try times.map { try height(motion, at: $0) }
      }
      print("\(move.name):", heights.map { String(format: "%.1f", $0) }.joined(separator: " "))
      for index in times.indices {
        XCTAssertEqual(heights[index], expected[index], accuracy: 0.5, "\(move.name) at \(times[index]) s")
      }
    }
  }

  /// A keyboard that turns back halfway goes on from the height on the screen, against its first direction.
  func testAnInterruptedMoveGoesOnFromTheHeightOnTheScreen() throws {
    for move in moves {
      let frame = 1.0 / Double(move.rate)
      try withMotion { motion in
        start(motion, from: move.from, to: move.to, rate: move.rate)
        let turn = 0.08
        let shown = try height(motion, at: turn)
        XCTAssertGreaterThan(abs(shown - move.from), 20, "\(move.name) is under way")
        XCTAssertGreaterThan(abs(shown - move.to), 20, "\(move.name) is under way")
        start(motion, from: shown, to: move.from, rate: move.rate)
        let expected = try keyboard(from: shown, to: move.from, at: [frame, 4 * frame])
        XCTAssertEqual(try height(motion, at: turn), expected[0], accuracy: 0.5, "\(move.name) turns back")
        XCTAssertEqual(try height(motion, at: turn + 3 * frame), expected[1], accuracy: 0.5, "\(move.name) turns back")
        XCTAssertEqual(try height(motion, at: turn + duration - frame / 2), move.from, accuracy: 0.5, "\(move.name) is back")
      }
    }
  }
}
#endif
