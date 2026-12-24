#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A touch that lands while the look of the tap before it still shows: 0 to 150 ms after its lift.
@MainActor
final class SecondTouchTests: XCTestCase {
  private final class Touch: UITouch {
    var hit: UIView
    var point: CGPoint
    var time: TimeInterval
    init(_ hit: UIView, _ point: CGPoint, _ time: TimeInterval) {
      self.hit = hit
      self.point = point
      self.time = time
    }
    override var timestamp: TimeInterval { time }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override func location(in view: UIView?) -> CGPoint { point }
  }

  private final class Event: UIEvent {
    let time: TimeInterval
    init(_ time: TimeInterval) { self.time = time }
    override var timestamp: TimeInterval { time }
    override var type: UIEvent.EventType { .touches }
  }

  /// UIKit puts a recognizer it does not drive back to `.possible`, so a test reads what was set.
  private final class RecordingTap: BakeNativeTapGesture {
    var clicks = 0
    override var state: UIGestureRecognizer.State {
      get { super.state }
      set {
        if newValue == .ended { clicks += 1 }
        super.state = newValue
      }
    }
  }

  /// One box: its view, its place on the page, and what it heard.
  @MainActor private final class Box {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    let tap = RecordingTap { _ in }
    let at: CGPoint
    var pointer: [String] = []
    init(_ at: CGPoint, in page: UIView) {
      self.at = at
      page.addSubview(view)
      view.addGestureRecognizer(tap)
      view.bakeSetPointerHandler(rootView: nil) { [weak self] type, _ in self?.pointer.append(type) }
    }
    var recognizers: [UIGestureRecognizer] {
      (view.gestureRecognizers ?? []).filter { $0 is BakePointerRecognizer || $0 === tap }
    }
  }

  private var now: UInt64 = 0
  private var seen: [String] = []

  /// Two listening boxes of 100 by 40 on a page that scrolls.
  private func page() throws -> (BakeNativeRootView, [Box]) {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let doc = try XCTUnwrap(root.core)
    let top = try XCTUnwrap(bake_native_doc_root(doc))
    var nodes: [OpaquePointer] = []
    for height in [40, 40, 2000] {
      let css = "width:100px;height:\(height)px;flex-shrink:0"
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_set_attr(node, "style", 5, css, css.utf8.count)
      bake_native_node_insert(top, node, nil)
      if height == 40 { bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS_STATE)) }
      nodes.append(node)
    }
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    root.host.onDispatchEvent = { [weak self] node, type, _, _ in
      self?.seen.append("\(type) \(nodes.firstIndex(of: node) ?? -1)")
    }
    root.touchStream.clock = { [weak self] in self?.now ?? 0 }
    let boxes = [20, 60].map { Box(CGPoint(x: 20, y: $0), in: root.pageContentView) }
    return (root, boxes)
  }

  /// UIKit's order: it asks the observer, then every recognizer sees the touch, then all are reset.
  private func send(_ touch: Touch, to box: Box, in root: BakeNativeRootView, at ms: UInt64, drag: Bool) throws {
    now = ms
    touch.hit = box.view
    touch.point = box.at
    touch.time = Double(ms) / 1000
    let observer = try XCTUnwrap(BakeActivePressGesture.nearest(to: box.view))
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: touch))
    let all = box.recognizers + [observer]
    XCTAssertEqual(all.count, 3)
    for recognizer in all { recognizer.touchesBegan([touch], with: Event(touch.time)) }
    if drag {
      for _ in 0 ..< 3 {
        touch.point.y += 20
        for recognizer in all { recognizer.touchesMoved([touch], with: Event(touch.time)) }
      }
    }
    now += 40
    for recognizer in all { recognizer.touchesEnded([touch], with: Event(touch.time + 0.04)) }
    for recognizer in all { recognizer.reset() }
  }

  private func check(gap: UInt64, from: Int, to: Int, drag: Bool, sameObject: Bool) throws {
    let what = "\(gap) ms, box \(from) to \(to), \(drag ? "drag" : "tap"), \(sameObject ? "one UITouch" : "two")"
    seen = []
    let (root, boxes) = try page()
    defer { root.destroy() }
    let first = Touch(boxes[from].view, boxes[from].at, 0)
    try send(first, to: boxes[from], in: root, at: 1000, drag: false)
    XCTAssertEqual(boxes[from].pointer, ["pointerdown", "pointerup"], what)
    XCTAssertEqual(boxes[from].tap.clicks, 1, what)
    boxes[from].pointer = []
    boxes[from].tap.clicks = 0
    now = 1040 + gap
    if gap >= 150 { root.touchStream.wakeUp() }
    // UIKit may use the object of an ended touch again.
    let second = sameObject ? first : Touch(boxes[to].view, boxes[to].at, 0)
    try send(second, to: boxes[to], in: root, at: 1040 + gap, drag: drag)
    now += 200
    root.touchStream.wakeUp()
    let moves = drag ? 3 : 0
    XCTAssertEqual(
      boxes[to].pointer, ["pointerdown"] + Array(repeating: "pointermove", count: moves) + ["pointerup"], what)
    XCTAssertEqual(boxes[to].tap.clicks, drag ? 0 : 1, what)
    // A drag in a page that scrolls ends before its look shows.
    let press = ["pressin \(from)", "pressout \(from)"] + (drag ? [] : ["pressin \(to)", "pressout \(to)"])
    XCTAssertEqual(seen, press, what)
    XCTAssertFalse(root.touchStream.waits, what)
  }

  func testATouchDuringTheLookOfTheTapBeforeSendsAllOfItsEvents() throws {
    for gap: UInt64 in [0, 1, 75, 149, 150] {
      for to in [0, 1] {
        for drag in [false, true] {
          for sameObject in [false, true] {
            try check(gap: gap, from: 0, to: to, drag: drag, sameObject: sameObject)
          }
        }
      }
    }
  }

  func testTenQuickTapsOnOneBoxAreTenPresses() throws {
    for gap: UInt64 in [0, 1, 75, 149, 150] {
      seen = []
      let (root, boxes) = try page()
      defer { root.destroy() }
      var start: UInt64 = 1000
      for _ in 0 ..< 10 {
        now = start
        if gap >= 150 { root.touchStream.wakeUp() }
        try send(Touch(boxes[0].view, boxes[0].at, 0), to: boxes[0], in: root, at: start, drag: false)
        start += 40 + gap
      }
      now += 200
      root.touchStream.wakeUp()
      XCTAssertEqual(boxes[0].tap.clicks, 10, "\(gap) ms")
      XCTAssertEqual(boxes[0].pointer.count, 20, "\(gap) ms")
      XCTAssertEqual(seen, Array(repeating: ["pressin 0", "pressout 0"], count: 10).flatMap { $0 }, "\(gap) ms")
    }
  }

  func testTwoFingersDuringTheLookBothReachTheirBoxes() throws {
    let (root, boxes) = try page()
    defer { root.destroy() }
    try send(Touch(boxes[0].view, boxes[0].at, 0), to: boxes[0], in: root, at: 1000, drag: false)
    for box in boxes {
      box.pointer = []
      box.tap.clicks = 0
    }
    now = 1100
    let observer = try XCTUnwrap(BakeActivePressGesture.nearest(to: boxes[0].view))
    let fingers = boxes.map { Touch($0.view, $0.at, 1.1) }
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: fingers[1]))
    XCTAssertFalse(observer.gestureRecognizer(observer, shouldReceive: fingers[0]), "it follows one finger")
    for (box, finger) in zip(boxes, fingers) {
      for recognizer in box.recognizers { recognizer.touchesBegan([finger], with: Event(1.1)) }
    }
    now = 1140
    for (box, finger) in zip(boxes, fingers) {
      for recognizer in box.recognizers { recognizer.touchesEnded([finger], with: Event(1.14)) }
    }
    observer.touchesEnded([fingers[1]], with: Event(1.14))
    now = 1400
    root.touchStream.wakeUp()
    for box in boxes {
      XCTAssertEqual(box.pointer, ["pointerdown", "pointerup"])
      XCTAssertEqual(box.tap.clicks, 1)
    }
    XCTAssertEqual(seen, ["pressin 0", "pressout 0", "pressin 1", "pressout 1"])
  }

  func testAScreenClosedByTheClickHearsNothingMoreAndIsReleased() throws {
    weak var closed: BakeNativeRootView?
    try autoreleasepool {
      let (root, boxes) = try page()
      closed = root
      try send(Touch(boxes[0].view, boxes[0].at, 0), to: boxes[0], in: root, at: 1000, drag: false)
      XCTAssertTrue(root.touchStream.waits)
      root.destroy()
      XCTAssertFalse(root.touchStream.waits)
      now = 1300
      root.touchStream.wakeUp()
    }
    XCTAssertEqual(seen, ["pressin 0"])
    XCTAssertNil(closed, "the wake-up keeps no closed screen alive")
  }
}
#endif
