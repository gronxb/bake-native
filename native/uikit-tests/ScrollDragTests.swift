import XCTest
@testable import BakeNativeKit

final class ScrollDragTests: XCTestCase {
  func testShortDragAndProjectedFlingSnapToAReachablePage() {
    let pages = BakeScrollSnap(paging: true)
    func target(_ proposed: CGFloat) -> CGFloat {
      pages.target(proposed, viewport: 300, content: 980, start: 10, end: 10)
    }
    XCTAssertEqual(target(-60), -10)
    XCTAssertEqual(target(80), -10)
    XCTAssertEqual(target(469), 590)
    XCTAssertEqual(target(644), 690)
    XCTAssertEqual(target(1200), 690)
    XCTAssertEqual(pages.target(90, viewport: 300, content: 20, start: 0, end: 0), 0)
  }

  func testIntervalOverridesPagingAndAbsentPropsLeaveUIKitInControl() {
    let snap = BakeScrollSnap(interval: 72.5, paging: true)
    XCTAssertEqual(snap.target(147, viewport: 300, content: 900, start: 0, end: 0), 145)
    XCTAssertEqual(BakeScrollSnap().target(147, viewport: 300, content: 900, start: 0, end: 0), 147)
  }

  func testChangingTheIntervalWhileDraggingUsesTheNewGridAtLift() {
    var drag = BakeScrollDrag()
    var options = BakeScrollSnap(interval: 240, paging: true, horizontal: true, reportsDrag: true)
    XCTAssertEqual(drag.begin(options), "scrollbegindrag")
    options.interval = 200
    drag.updateGrid(options)
    XCTAssertEqual(drag.lift(), "scrollenddrag")
    XCTAssertEqual(drag.snap.target(155, viewport: 300, content: 1050, start: 0, end: 0), 200)
    XCTAssertNil(drag.lift())
    XCTAssertEqual(drag.settle(), "momentumscrollend")
    XCTAssertNil(drag.settle())
  }

  func testApplicationScrollSupersedesReleaseAndLeavesTheNextDragIntact() {
    var drag = BakeScrollDrag()
    let reporting = BakeScrollSnap(interval: 80, reportsDrag: true)
    XCTAssertEqual(drag.begin(reporting), "scrollbegindrag")
    XCTAssertEqual(drag.lift(), "scrollenddrag")
    drag.cancelPendingRest()
    XCTAssertEqual(drag.snap.target(119, viewport: 200, content: 600, start: 0, end: 0), 119)
    XCTAssertNil(drag.settle())
    XCTAssertNil(drag.settle())
    XCTAssertEqual(drag.begin(reporting), "scrollbegindrag")
    XCTAssertEqual(drag.lift(), "scrollenddrag")
    XCTAssertEqual(drag.settle(), "momentumscrollend")
  }

  func testASecondDragCancelsTheFirstRestAndSettlesOnlyOnce() {
    var drag = BakeScrollDrag()
    let reporting = BakeScrollSnap(reportsDrag: true)
    XCTAssertNil(drag.settle())
    XCTAssertEqual(drag.begin(reporting), "scrollbegindrag")
    XCTAssertEqual(drag.lift(), "scrollenddrag")
    XCTAssertEqual(drag.begin(reporting), "scrollbegindrag")
    XCTAssertNil(drag.settle())
    XCTAssertEqual(drag.lift(), "scrollenddrag")
    XCTAssertNil(drag.lift())
    XCTAssertEqual(drag.settle(), "momentumscrollend")
    XCTAssertNil(drag.settle())
    XCTAssertNil(drag.begin(BakeScrollSnap(paging: true)))
    XCTAssertTrue(drag.snap.paging)
    XCTAssertNil(drag.lift())
    XCTAssertNil(drag.settle())
    XCTAssertFalse(drag.snap.paging)
  }
}

#if canImport(UIKit)
import UIKit

@MainActor
final class ScrollDragDelegateTests: XCTestCase {
  func testIntervalChangeUpdatesBothProjectedAndNonDeceleratingOffsets() {
    let view = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
    view.contentSize = CGSize(width: 1050, height: 200)
    view.dragOptions = BakeScrollSnap(interval: 240, paging: true, horizontal: true, reportsDrag: true)
    var events: [String] = []
    var offsets: [CGFloat] = []
    view.onDragEvent = { name, point in
      events.append(name)
      offsets.append(point.x)
    }
    view.scrollViewWillBeginDragging(view)
    view.contentOffset = CGPoint(x: 155, y: 0)
    view.dragOptions.interval = 200
    var target = view.contentOffset
    view.scrollViewWillEndDragging(view, withVelocity: .zero, targetContentOffset: &target)
    XCTAssertEqual(target.x, 200)
    view.scrollViewDidEndDragging(view, willDecelerate: false)
    view.scrollViewDidEndDecelerating(view)
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag", "momentumscrollend"])
    XCTAssertEqual(offsets, [0, 155, 200])
  }

  func testProjectionUsesTheSelectedAxisAndInterruptedDecayCannotReportRest() {
    let view = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
    view.contentSize = CGSize(width: 1000, height: 600)
    var events: [String] = []
    var positions: [CGPoint] = []
    view.dragOptions = BakeScrollSnap(paging: true, horizontal: true, reportsDrag: true)
    view.onDragEvent = { name, point in
      events.append(name)
      positions.append(point)
    }
    view.scrollViewWillBeginDragging(view)
    var projected = CGPoint(x: 470, y: 21)
    view.scrollViewWillEndDragging(view, withVelocity: CGPoint(x: 1, y: 0), targetContentOffset: &projected)
    XCTAssertEqual(projected, CGPoint(x: 600, y: 21))
    view.scrollViewDidEndDragging(view, willDecelerate: true)
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag"])

    view.dragOptions = BakeScrollSnap(interval: 80, reportsDrag: true)
    view.scrollViewWillBeginDragging(view)
    view.scrollViewDidEndDecelerating(view)
    XCTAssertEqual(events.last, "scrollbegindrag")
    view.contentOffset = CGPoint(x: 25, y: 119)
    view.scrollViewDidEndDragging(view, willDecelerate: false)
    view.scrollViewDidEndDecelerating(view)
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag", "scrollbegindrag", "scrollenddrag", "momentumscrollend"])
    XCTAssertEqual(positions.suffix(2), [CGPoint(x: 25, y: 119), CGPoint(x: 25, y: 80)])
  }

  func testApplicationScrollDuringCoastCannotFinishTheGesture() {
    for animated in [false, true] {
      let view = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
      view.contentSize = CGSize(width: 300, height: 600)
      var events: [String] = []
      var settled = false
      view.setScrollSettleHandler { settled = true }
      view.dragOptions = BakeScrollSnap(reportsDrag: true)
      view.onDragEvent = { name, _ in events.append(name) }
      view.scrollViewWillBeginDragging(view)
      view.scrollViewDidEndDragging(view, willDecelerate: true)
      view.setContentOffset(CGPoint(x: 0, y: 119), animated: animated)
      if animated { view.scrollViewDidEndScrollingAnimation(view) }
      view.scrollViewDidEndDecelerating(view)
      XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag"])
      XCTAssertTrue(settled)
    }
  }

  func testScrollFromLiftCallbackOverridesSnapBeforeDecelerationStarts() {
    let view = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
    view.contentSize = CGSize(width: 300, height: 600)
    var events: [String] = []
    view.dragOptions = BakeScrollSnap(interval: 80, reportsDrag: true)
    view.onDragEvent = { [weak view] name, _ in
      events.append(name)
      if name == "scrollenddrag" { view?.setContentOffset(CGPoint(x: 0, y: 119), animated: false) }
    }
    view.scrollViewWillBeginDragging(view)
    view.scrollViewDidEndDragging(view, willDecelerate: false)
    XCTAssertEqual(view.contentOffset.y, 119)
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag"])
  }

  func testCoastFinishesOnceAndRebindingDropsThePendingRest() {
    let view = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 200))
    var events: [String] = []
    view.dragOptions = BakeScrollSnap(reportsDrag: true)
    view.onDragEvent = { name, _ in events.append(name) }
    view.scrollViewWillBeginDragging(view)
    view.scrollViewDidEndDragging(view, willDecelerate: true)
    view.scrollViewDidEndDecelerating(view)
    view.scrollViewDidEndDecelerating(view)
    XCTAssertEqual(events, ["scrollbegindrag", "scrollenddrag", "momentumscrollend"])
    view.scrollViewWillBeginDragging(view)
    view.scrollViewDidEndDragging(view, willDecelerate: true)
    view.resetScrollDrag()
    view.onDragEvent = { _, _ in XCTFail("A reused view must not finish a previous node's drag") }
    view.scrollViewDidEndDecelerating(view)
  }
}
#endif
