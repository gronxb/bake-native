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

  private final class WindowPointTouch: UITouch {
    let hit: UIView
    let windowPoint: CGPoint
    let ts: TimeInterval
    init(_ hit: UIView, windowPoint: CGPoint, ts: TimeInterval = 1.0) {
      self.hit = hit
      self.windowPoint = windowPoint
      self.ts = ts
    }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override var timestamp: TimeInterval { ts }
    override func location(in view: UIView?) -> CGPoint {
      guard let target = view, let win = hit.window else { return windowPoint }
      return target.convert(windowPoint, from: win)
    }
  }

  private final class SimpleEvent: UIEvent {
    let ts: TimeInterval
    init(_ ts: TimeInterval) { self.ts = ts }
    override var timestamp: TimeInterval { ts }
    override func coalescedTouches(for touch: UITouch) -> [UITouch]? { [touch] }
  }

  func testPointerRecognizerReportsWindowCoordinatesOnOffsetRootAndModal() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    // Offset smaller-than-window root below an opaque header (window origin (24, 186)),
    // with scrolled pageScrollView (4, 12).
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 186, width: 320, height: 260))
    window.addSubview(root)
    root.pageScrollView.contentSize = CGSize(width: 600, height: 1000)
    root.pageScrollView.contentOffset = CGPoint(x: 4, y: 12)
    let pageTarget = UIView(frame: CGRect(x: 16, y: 20, width: 120, height: 44))
    root.addSubview(pageTarget)

    // Fixed element hoisted outside pageScrollView (attached directly to root / overlay container).
    let fixedTarget = UIView(frame: CGRect(x: 16, y: 20, width: 120, height: 44))
    fixedTarget.bakeIsFixedPosition = true
    root.addSubview(fixedTarget)

    // Hoisted modal cover sitting directly in UIWindow at the exact same window rect (40, 206).
    let modalHost = UIView(frame: window.bounds)
    window.addSubview(modalHost)
    let modalTarget = UIView(frame: CGRect(x: 40, y: 206, width: 120, height: 44))
    modalHost.addSubview(modalTarget)

    var pagePayloads: [[String: Any]] = []
    var fixedPayloads: [[String: Any]] = []
    var modalPayloads: [[String: Any]] = []
    let pageRec = BakePointerRecognizer(rootView: root) { _, p in pagePayloads.append(p) }
    let fixedRec = BakePointerRecognizer(rootView: root) { _, p in fixedPayloads.append(p) }
    let modalRec = BakePointerRecognizer(rootView: root) { _, p in modalPayloads.append(p) }
    pageTarget.addGestureRecognizer(pageRec)
    fixedTarget.addGestureRecognizer(fixedRec)
    modalTarget.addGestureRecognizer(modalRec)

    let ptInWindow = CGPoint(x: 55, y: 224)
    pageRec.touchesBegan([WindowPointTouch(pageTarget, windowPoint: ptInWindow)], with: SimpleEvent(1.0))
    fixedRec.touchesBegan([WindowPointTouch(fixedTarget, windowPoint: ptInWindow)], with: SimpleEvent(1.0))
    modalRec.touchesBegan([WindowPointTouch(modalTarget, windowPoint: ptInWindow)], with: SimpleEvent(1.0))

    let pageDown = try XCTUnwrap(pagePayloads.first)
    let fixedDown = try XCTUnwrap(fixedPayloads.first)
    let modalDown = try XCTUnwrap(modalPayloads.first)
    for down in [pageDown, fixedDown, modalDown] {
      XCTAssertEqual(try XCTUnwrap(down["clientX"] as? Double), 55.0, accuracy: 0.001)
      XCTAssertEqual(try XCTUnwrap(down["clientY"] as? Double), 224.0, accuracy: 0.001)
      // CSSOM View: pageX/Y adds viewport scroll (4, 12) for page, fixed, and modal alike.
      XCTAssertEqual(try XCTUnwrap(down["pageX"] as? Double), 59.0, accuracy: 0.001)
      XCTAssertEqual(try XCTUnwrap(down["pageY"] as? Double), 236.0, accuracy: 0.001)
    }
    // Drag subtraction against target's window rect (40, 206) equals local offset (15, 18).
    let pageRectInWin = pageTarget.convert(pageTarget.bounds, to: window)
    XCTAssertEqual((pageDown["clientX"] as! Double) - Double(pageRectInWin.minX), 15.0, accuracy: 0.001)
    XCTAssertEqual((pageDown["clientY"] as! Double) - Double(pageRectInWin.minY), 18.0, accuracy: 0.001)
  }
}
#endif
