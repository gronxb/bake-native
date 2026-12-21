#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class CoalescedPointerTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    var ms: Double
    init(_ hit: UIView, _ ms: Double) {
      self.hit = hit
      self.ms = ms
    }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override var timestamp: TimeInterval { ms / 1000 }
    override func location(in view: UIView?) -> CGPoint {
      CGPoint(x: max(0, ms - 250) * 0.7894, y: 400 - ms)
    }
  }

  private final class Event: UIEvent {
    let main: Touch
    let samples: [UITouch]?
    init(_ main: Touch, _ samples: [UITouch]? = nil) {
      self.main = main
      self.samples = samples
    }
    override var timestamp: TimeInterval { main.timestamp }
    override func coalescedTouches(for touch: UITouch) -> [UITouch]? {
      XCTAssertTrue(touch === main)
      return samples
    }
  }

  func testStalledFlickDeliversOneMoveWithEverySample() throws {
    let view = UIView()
    let touch = Touch(view, 0)
    var events: [(String, [String: Any])] = []
    let pointer = BakePointerRecognizer { events.append(($0, $1)) }
    view.addGestureRecognizer(pointer)
    pointer.touchesBegan([touch], with: Event(touch))
    touch.ms = 350
    let samples = stride(from: 150, through: 350, by: 8).map { Touch(view, Double($0)) }
    pointer.touchesMoved([touch], with: Event(touch, samples))
    pointer.touchesEnded([touch], with: Event(touch, [Touch(view, 350)]))
    XCTAssertEqual(events.map(\.0), ["pointerdown", "pointermove", "pointerup"])
    let id = try XCTUnwrap(events.first?.1["pointerId"] as? Int)
    XCTAssertTrue(events.allSatisfy { $0.1["pointerId"] as? Int == id })
    let move = try XCTUnwrap(events.first { $0.0 == "pointermove" }?.1)
    let bytes = move["coalesced"] as? Data ?? Data()
    var points = bytes.withUnsafeBytes { Array($0.bindMemory(to: Double.self)) }
    for key in ["clientX", "clientY", "timeStamp"] {
      points.append(try XCTUnwrap(move[key] as? Double))
    }
    XCTAssertEqual(points.count / 3, samples.count)
    XCTAssertEqual(points, samples.flatMap { sample -> [Double] in
      let p = sample.location(in: view)
      return [p.x, p.y, sample.timestamp * 1000]
    })
    let first = try XCTUnwrap(stride(from: 0, to: points.count, by: 3).first { points[$0 + 2] >= 250 })
    let dt = 350 - points[first + 2]
    let velocity = dt > 0 ? (78.94 - points[first]) / dt : 0
    XCTAssertEqual(velocity, 0.7894, accuracy: 0.0001, velocity > 0.6 ? "Keep" : "Back")
  }

  func testSingleMovesAndPendingMovesBeforeUp() {
    let view = UIView()
    let touch = Touch(view, 0)
    var types: [String] = []
    var times: [Double] = []
    let pointer = BakePointerRecognizer { type, payload in
      types.append(type)
      times.append(payload["timeStamp"] as! Double)
      XCTAssertNil(payload["coalesced"])
    }
    view.addGestureRecognizer(pointer)
    pointer.touchesBegan([touch], with: Event(touch))
    touch.ms = 10
    pointer.touchesMoved([touch], with: Event(touch))
    touch.ms = 20
    pointer.touchesMoved([touch], with: Event(touch, []))
    touch.ms = 30
    pointer.touchesMoved([touch], with: Event(touch, [Touch(view, 30)]))
    touch.ms = 50
    pointer.touchesEnded([touch], with: Event(touch, [Touch(view, 40), Touch(view, 50)]))
    XCTAssertEqual(types, ["pointerdown", "pointermove", "pointermove", "pointermove", "pointermove", "pointerup"])
    XCTAssertEqual(times, [0, 10, 20, 30, 40, 50])
  }
}
#endif
