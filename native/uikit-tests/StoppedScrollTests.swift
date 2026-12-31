#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A touch that stops a coasting scroll only stops it. A test cannot fling, so it says which scroll
/// view coasts; the real fling is in the E2E suite.
@MainActor
final class StoppedScrollTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    let kind: UITouch.TouchType
    var point: CGPoint
    let time: TimeInterval
    init(_ hit: UIView, _ point: CGPoint, _ kind: UITouch.TouchType = .direct, time: TimeInterval = 0) {
      self.hit = hit
      self.point = point
      self.kind = kind
      self.time = time
    }
    override var timestamp: TimeInterval { time }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { kind }
    override func location(in view: UIView?) -> CGPoint { point }
  }

  private final class Event: UIEvent {
    let mask: UIEvent.ButtonMask
    let time: TimeInterval
    init(mask: UIEvent.ButtonMask = [], time: TimeInterval = 0) {
      self.mask = mask
      self.time = time
    }
    override var timestamp: TimeInterval { time }
    override var type: UIEvent.EventType { .touches }
    override var buttonMask: UIEvent.ButtonMask { mask }
  }

  /// UIKit puts a recognizer it does not drive back to `.possible`, so a test reads what was set.
  private final class RecordingTap: BakeNativeTapGesture {
    var states: [UIGestureRecognizer.State] = []
    override var state: UIGestureRecognizer.State {
      get { super.state }
      set {
        states.append(newValue)
        super.state = newValue
      }
    }
  }

  private var coasting: [UIScrollView] = []

  override func setUp() async throws {
    BakeCoasting.isCoasting = { [weak self] scroller in self?.coasting.contains { $0 === scroller } ?? false }
  }

  override func tearDown() async throws {
    BakeCoasting.isCoasting = { $0.isDecelerating }
    coasting = []
  }

  private let at = CGPoint(x: 20, y: 20)

  private func scrollerWithContent() -> (BakeScrollView, UIView) {
    let scroller = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let content = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 1000))
    scroller.addSubview(content)
    return (scroller, content)
  }

  func testACoastingScrollerTakesTheTouchAndAnswersTheSameEachTime() {
    let (scroller, content) = scrollerWithContent()
    let finger = Event()
    XCTAssertTrue(scroller.hitTest(at, with: finger) === content)
    coasting = [scroller]
    for _ in 0 ..< 3 { XCTAssertTrue(scroller.hitTest(at, with: finger) === scroller) }
    XCTAssertEqual(coasting.count, 1, "a lookup does not stop the scroll")
    // Outside its box it takes nothing.
    XCTAssertNil(scroller.hitTest(CGPoint(x: 20, y: 400), with: finger))
    // The scroll ended by itself, at the end of the content or on a page.
    coasting = []
    XCTAssertTrue(scroller.hitTest(at, with: Event(time: 1)) === content)
  }

  func testAMouseAndALookupWithoutAnEventReachTheContent() {
    let (scroller, content) = scrollerWithContent()
    coasting = [scroller]
    XCTAssertTrue(scroller.hitTest(at, with: Event(mask: .primary)) === content)
    XCTAssertTrue(scroller.hitTest(at, with: nil) === content)
  }

  func testOnlyScrollersAroundTheTouchedViewCount() {
    let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 400))
    let (behind, _) = scrollerWithContent()
    let (sheet, sheetContent) = scrollerWithContent()
    page.addSubview(behind)
    page.addSubview(sheet)
    coasting = [behind]
    XCTAssertTrue(page.hitTest(at, with: Event()) === sheetContent)
    XCTAssertFalse(BakeCoasting.stops(at: sheetContent))
  }

  func testASheetsOwnScrollViewTakesTheTouch() {
    let sheet = BakeSheetScrollView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let content = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 1000))
    sheet.addSubview(content)
    XCTAssertTrue(sheet.hitTest(at, with: Event()) === content)
    coasting = [sheet]
    XCTAssertTrue(sheet.hitTest(at, with: Event()) === sheet)
  }

  func testAHostScrollerAroundAnOffsetRootKeepsTheTouchFromTheRoot() {
    let host = UIScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    host.contentSize = CGSize(width: 300, height: 2000)
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 60, width: 200, height: 300))
    defer { root.destroy() }
    host.addSubview(root)
    let child = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    root.pageContentView.addSubview(child)
    root.pageContentView.frame = root.bounds
    root.pageScrollView.frame = root.bounds
    XCTAssertTrue(BakeCoasting.hostCanScroll(around: child))
    let normal = root.hitTest(at, with: Event())
    XCTAssertFalse(normal === root)
    coasting = [host]
    XCTAssertTrue(root.hitTest(at, with: Event()) === root)
    host.contentSize = CGSize(width: 300, height: 100)
    XCTAssertFalse(BakeCoasting.hostCanScroll(around: child))
  }

  func testAnInnerScrollStopsWithTheOuterOne() async {
    let (outer, content) = scrollerWithContent()
    let (inner, innerContent) = scrollerWithContent()
    content.addSubview(inner)
    coasting = [outer, inner]
    inner.contentSize = CGSize(width: 200, height: 1000)
    inner.setContentOffset(CGPoint(x: 0, y: 50), animated: true)
    var events: [String] = []
    inner.dragOptions = BakeScrollSnap(reportsDrag: true)
    inner.onDragEvent = { name, _ in events.append(name) }
    inner.scrollViewWillBeginDragging(inner)
    inner.scrollViewDidEndDragging(inner, willDecelerate: true)
    BakeCoasting.stopInner(from: innerContent, upTo: outer)
    XCTAssertEqual(inner.layer.animationKeys() ?? [], [])
    await drainMainQueue()
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag", "momentumscrollend"])
    inner.scrollViewDidEndDecelerating(inner)
    XCTAssertEqual(events.count, 3)
  }

  func testAPressOnAroundOrUnderTheScrollerDoesNotLand() {
    let (scroller, content) = scrollerWithContent()
    let card = UIView(frame: scroller.frame)
    card.addSubview(scroller)
    var presses = 0
    let tap = RecordingTap { _ in presses += 1 }
    card.addGestureRecognizer(tap)
    var changes: [String] = []
    let observer = BakeActivePressGesture { change, _ in
      switch change {
      case .down(_, let stopped): changes.append(stopped ? "stop" : "down")
      case .lift: changes.append("lift")
      case .cancel: changes.append("cancel")
      }
    }
    card.addGestureRecognizer(observer)
    var pointer: [String] = []
    content.bakeSetPointerHandler(rootView: nil) { type, _ in pointer.append(type) }

    coasting = [scroller]
    let touch = Touch(scroller, at)
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: touch))
    // UIKit has stopped the scroll by the time the recognizers see the touch.
    coasting = []
    tap.touchesBegan([touch], with: Event())
    observer.touchesBegan([touch], with: Event())
    XCTAssertEqual(tap.states, [.failed])
    // A held finger moves a little: the pointer handler under it hears it, as in a browser.
    touch.point.y += 30
    observer.touchesMoved([touch], with: Event())
    tap.touchesEnded([touch], with: Event())
    observer.touchesEnded([touch], with: Event())
    XCTAssertEqual(presses, 0)
    XCTAssertFalse(tap.states.contains(.ended))
    XCTAssertEqual(changes, ["stop", "cancel"], "it moved past a tap")
    XCTAssertEqual(pointer, ["pointerdown", "pointermove", "pointerup"])

    // The next touch presses again.
    observer.reset()
    let next = Touch(content, at)
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: next))
    XCTAssertEqual(changes.last, "down")
    tap.reset()
    tap.states = []
    tap.touchesBegan([next], with: Event())
    tap.touchesEnded([next], with: Event())
    XCTAssertEqual(tap.states, [.ended])
  }

  // MARK: - UIKit ends the scroll between the lookup and the touch, as in the bounce at an edge

  /// What the observer of `container` says about each touch.
  private final class Heard { var changes: [String] = [] }

  private func observe(_ container: UIView) -> (BakeActivePressGesture, Heard) {
    let heard = Heard()
    let observer = BakeActivePressGesture { change, _ in
      switch change {
      case .down(_, let stopped): heard.changes.append(stopped ? "stop" : "down")
      case .lift: heard.changes.append("lift")
      case .cancel: heard.changes.append("cancel")
      }
    }
    container.addGestureRecognizer(observer)
    return (observer, heard)
  }

  /// UIKit's order: it looks the view up, more than once, then asks the recognizers about the touch.
  /// `moving` coasts at the first lookup only.
  private func land(_ time: TimeInterval, in top: UIView, at point: CGPoint, moving: [UIScrollView] = []) throws -> Touch {
    coasting = moving
    let event = Event(time: time)
    let hit = try XCTUnwrap(top.hitTest(point, with: event))
    coasting = []
    XCTAssertTrue(top.hitTest(point, with: event) === hit, "one event finds one view")
    let touch = Touch(hit, point, time: time)
    if let observer = BakeActivePressGesture.nearest(to: hit) {
      _ = observer.gestureRecognizer(observer, shouldReceive: touch)
    }
    return touch
  }

  private func lift(_ touch: Touch) {
    guard let observer = BakeActivePressGesture.nearest(to: touch.view) else { return }
    observer.touchesEnded([touch], with: Event(time: touch.time))
    observer.reset()
  }

  func testAScrollThatUIKitEndsBeforeTheTouchStillCountsAsStopped() throws {
    let (scroller, content) = scrollerWithContent()
    let (_, heard) = observe(scroller)
    let stopping = try land(1, in: scroller, at: at, moving: [scroller])
    XCTAssertTrue(stopping.view === scroller)
    XCTAssertEqual(heard.changes, ["stop"])
    XCTAssertTrue(BakeActivePressGesture.stoppedScroll(stopping))
    lift(stopping)
    heard.changes = []
    // The run-back is over: the list rests at its edge.
    let next = try land(2, in: scroller, at: at)
    XCTAssertTrue(next.view === content)
    XCTAssertFalse(BakeActivePressGesture.stoppedScroll(next))
    lift(next)
    XCTAssertEqual(heard.changes, ["down", "lift"])
  }

  func testTheInnerScrollStopsWhenUIKitEndedTheOuterOneFirst() throws {
    let (outer, content) = scrollerWithContent()
    let (inner, _) = scrollerWithContent()
    content.addSubview(inner)
    inner.contentSize = CGSize(width: 200, height: 1000)
    inner.setContentOffset(CGPoint(x: 0, y: 50), animated: true)
    let (_, heard) = observe(outer)
    _ = try land(1, in: outer, at: at, moving: [outer, inner])
    XCTAssertEqual(heard.changes, ["stop"])
    XCTAssertEqual(inner.layer.animationKeys() ?? [], [])
  }

  /// `count` roots of 200 by 100 below each other, offset in a scroll view of the app.
  private func hosted(_ count: Int) -> (UIScrollView, [BakeNativeRootView]) {
    let host = UIScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    host.contentSize = CGSize(width: 300, height: 2000)
    let roots = (0 ..< count).map { index in
      let root = BakeNativeRootView(frame: CGRect(x: 30, y: 60 + 120 * index, width: 200, height: 100))
      host.addSubview(root)
      let child = BakeView(frame: root.bounds)
      root.pageContentView.addSubview(child)
      root.pageContentView.frame = root.bounds
      root.pageScrollView.frame = root.bounds
      return root
    }
    return (host, roots)
  }

  func testAHostScrollThatUIKitEndsFirstMarksTheTouchForTheWholeRoot() throws {
    let (host, roots) = hosted(1)
    defer { roots.forEach { $0.destroy() } }
    let inRoot = CGPoint(x: 50, y: 80)
    let stopping = try land(1, in: host, at: inRoot, moving: [host])
    XCTAssertTrue(stopping.view === roots[0])
    // `pressoutside` and the keyboard ask this.
    XCTAssertTrue(BakeActivePressGesture.stoppedScroll(stopping))
    lift(stopping)
    let next = try land(2, in: host, at: inRoot)
    XCTAssertFalse(next.view === roots[0])
    XCTAssertFalse(BakeActivePressGesture.stoppedScroll(next))
    lift(next)
  }

  func testTwoRootsInOneHostScrollView() throws {
    let (host, roots) = hosted(2)
    defer { roots.forEach { $0.destroy() } }
    let first = try land(1, in: host, at: CGPoint(x: 50, y: 80), moving: [host])
    XCTAssertTrue(BakeActivePressGesture.stoppedScroll(first))
    // A second finger on the other root, while the first holds the list still.
    let second = try land(2, in: host, at: CGPoint(x: 50, y: 200))
    XCTAssertTrue(second.view?.isDescendant(of: roots[1]) == true)
    XCTAssertFalse(BakeActivePressGesture.stoppedScroll(second))
    XCTAssertTrue(BakeActivePressGesture.stoppedScroll(first))
    lift(second)
    lift(first)
  }

  func testASecondFingerDoesNotTurnTheStoppingTouchIntoAPress() throws {
    let (scroller, _) = scrollerWithContent()
    let (_, heard) = observe(scroller)
    let first = try land(1, in: scroller, at: at, moving: [scroller])
    let second = try land(2, in: scroller, at: CGPoint(x: 60, y: 60))
    XCTAssertTrue(BakeActivePressGesture.stoppedScroll(first))
    XCTAssertFalse(BakeActivePressGesture.stoppedScroll(second))
    lift(first)
    XCTAssertEqual(heard.changes.first, "stop")
    XCTAssertFalse(heard.changes.contains("down"))
  }

  func testALookupWhoseTouchNeverCameDoesNotEatTheNextTap() throws {
    let (scroller, content) = scrollerWithContent()
    let (_, heard) = observe(scroller)
    coasting = [scroller]
    XCTAssertTrue(scroller.hitTest(at, with: Event(time: 1)) === scroller)
    coasting = []
    let tap = try land(2, in: scroller, at: at)
    XCTAssertTrue(tap.view === content)
    lift(tap)
    XCTAssertEqual(heard.changes, ["down", "lift"])
  }

  func testATakenTouchCountsOnlyUnderTheScrollerThatTookIt() {
    let page = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 400))
    let (taker, _) = scrollerWithContent()
    let (other, otherContent) = scrollerWithContent()
    page.addSubview(taker)
    page.addSubview(other)
    let (observer, heard) = observe(page)
    coasting = [taker]
    XCTAssertTrue(taker.hitTest(at, with: Event(time: 1)) === taker)
    coasting = []
    // Two fingers of one event have one time.
    _ = observer.gestureRecognizer(observer, shouldReceive: Touch(otherContent, at, time: 1))
    XCTAssertEqual(heard.changes, ["down"])
  }

  func testATrackpadPressIsNotAStoppedScroll() {
    let (scroller, content) = scrollerWithContent()
    var stopped: Bool?
    let observer = BakeActivePressGesture { change, _ in
      if case .down(_, let stops) = change { stopped = stops }
    }
    scroller.addGestureRecognizer(observer)
    coasting = [scroller]
    XCTAssertTrue(observer.gestureRecognizer(observer, shouldReceive: Touch(content, at, .indirectPointer)))
    XCTAssertEqual(stopped, false)
  }

  func testAccessibilityActivationPressesWhileTheListCoasts() {
    let (scroller, content) = scrollerWithContent()
    let button = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    content.addSubview(button)
    var presses = 0
    button.setPressHandler { presses += 1 }
    coasting = [scroller]
    XCTAssertTrue(button.accessibilityActivate())
    XCTAssertEqual(presses, 1)
  }

  // MARK: - The root's touch stream, on a real document

  private struct Fixture {
    let root: BakeNativeRootView
    let node: OpaquePointer
    @MainActor var stream: BakeTouchStream { root.touchStream }
  }

  /// A listening box of 100 by 40 on a page of `height` in a window of 400.
  private func fixture(height: Double, events: @escaping (String) -> Void) throws -> Fixture {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let doc = try XCTUnwrap(root.core)
    let page = try XCTUnwrap(bake_native_doc_root(doc))
    let make: (String) throws -> OpaquePointer = { css in
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_set_attr(node, "style", 5, css, css.utf8.count)
      bake_native_node_insert(page, node, nil)
      return node
    }
    let box = try make("width:100px;height:40px;flex-shrink:0")
    _ = try make("width:100px;height:\(height)px;flex-shrink:0")
    bake_native_node_set_handlers(box, UInt32(BAKE_HANDLER_PRESS_STATE))
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    root.host.onDispatchEvent = { node, type, held, _ in events(node == box ? "\(type) \(Int(held))" : "\(type) elsewhere") }
    return Fixture(root: root, node: box)
  }

  func testAQuickTapInAPageThatScrollsShowsAtLiftAndEndsAfterTheMinimum() throws {
    var seen: [String] = []
    let f = try fixture(height: 2000) { seen.append($0) }
    defer { f.root.destroy() }
    var now: UInt64 = 1000
    f.stream.clock = { now }
    f.stream.down(at: at, surface: .page, facts: [], place: nil)
    XCTAssertEqual(seen, [])
    XCTAssertTrue(f.stream.waits)
    now = 1040
    f.stream.lift(at: at)
    XCTAssertEqual(seen, ["pressin 40"])
    now = 1190
    f.stream.wakeUp()
    XCTAssertEqual(seen, ["pressin 40", "pressout 190"])
    XCTAssertFalse(f.stream.waits)
  }

  func testAPageThatFitsDoesNotWaitUnlessAHostScrollViewAroundItCanScroll() throws {
    var seen: [String] = []
    let f = try fixture(height: 10) { seen.append($0) }
    defer { f.root.destroy() }
    f.stream.clock = { 5 }
    f.stream.down(at: at, surface: .page, facts: [], place: nil)
    XCTAssertEqual(seen, ["pressin 0"])
    f.stream.cancel()
    XCTAssertEqual(seen, ["pressin 0", "pressout 0"])
    f.stream.down(at: at, surface: .page, facts: [.hostScrolls], place: nil)
    XCTAssertEqual(seen.count, 2)
    XCTAssertTrue(f.stream.waits)
    f.stream.cancel()
    XCTAssertFalse(f.stream.waits)
    f.stream.down(at: at, surface: .page, facts: [.stoppedScroll], place: nil)
    f.stream.lift(at: at)
    XCTAssertEqual(seen.count, 2, "a touch that stopped a scroll shows nothing")
    XCTAssertFalse(f.stream.waits)
  }

  func testTheWakeUpRunsWhileTheRunLoopTracksATouch() throws {
    // In an app UIKit makes tracking a common mode. This process has no UIApplication, so without
    // this no timer in the common modes runs while tracking, not even a plain one.
    CFRunLoopAddCommonMode(CFRunLoopGetMain(), CFRunLoopMode(RunLoop.Mode.tracking.rawValue as CFString))
    var seen: [String] = []
    let f = try fixture(height: 2000) { seen.append($0) }
    defer { f.root.destroy() }
    f.stream.down(at: at, surface: .page, facts: [], place: nil)
    let limit = Date(timeIntervalSinceNow: 2)
    while seen.isEmpty, Date() < limit { RunLoop.main.run(mode: .tracking, before: limit) }
    XCTAssertEqual(seen.count, 1)
    XCTAssertTrue(try XCTUnwrap(seen.first).hasPrefix("pressin "))
  }

  func testNoWakeUpAndNoEventAfterTheRootCloses() throws {
    var seen: [String] = []
    let f = try fixture(height: 2000) { seen.append($0) }
    f.stream.down(at: at, surface: .page, facts: [], place: nil)
    XCTAssertTrue(f.stream.waits)
    f.root.destroy()
    XCTAssertFalse(f.stream.waits)
    f.stream.wakeUp()
    XCTAssertEqual(seen, [])
  }
}
#endif
