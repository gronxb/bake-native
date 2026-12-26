#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A drag that starts at the edge belongs to the way back, whatever scrolls sideways under it. The rest of the page is the
/// scroller's. The pages have an animation of ours; UIKit has its own swipe for the others.
/// The root is smaller than the window and offset in it, inside a card of the host's screen.
@MainActor
final class EdgeSwipeTests: XCTestCase {
  private final class Touch: UITouch {
    let hit: UIView
    let x: CGFloat
    init(_ hit: UIView, x: CGFloat) {
      self.hit = hit
      self.x = x
    }
    override var view: UIView? { hit }
    override var type: UITouch.TouchType { .direct }
    override func location(in view: UIView?) -> CGPoint { CGPoint(x: x, y: 300) }
    override func previousLocation(in view: UIView?) -> CGPoint { CGPoint(x: x, y: 300) }
  }

  @MainActor private final class Stage {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 180, width: 300, height: 400))
    let nav: UINavigationController

    init() {
      let owner = UIViewController()
      nav = UINavigationController(rootViewController: owner)
      owner.view.addSubview(root)
      window.rootViewController = nav
      window.isHidden = false
      window.layoutIfNeeded()
      root.installScreenStack(in: owner)
      let js = """
        globalThis.__bakeHostEvent = (name, payload) => {
          if (name !== "push") return;
          __bn.invokeModule("BakeNativeScreen", "push", [payload, "iosFromRight", {}]);
          const page = __bn.create(0);
          __bn.attr(page, "id", payload);
          __bn.style(page, 3, 300, 0);
          __bn.style(page, 4, 400, 0);
          __bn.insert(__bn.root(), page, null);
          __bn.commit();
        };
      """
      root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    }

    func push() throws -> UIView {
      root.sendEvent("push", payload: "note")
      let end = Date().addingTimeInterval(5)
      repeat { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
      while Date() < end && (nav.viewControllers.count != 2 || nav.transitionCoordinator != nil)
      let page = try XCTUnwrap(nav.topViewController as? BakePageController, "SETUP: no page")
      XCTAssertNotNil(page.animator, "SETUP: the page has UIKit's animation")
      return page.view
    }

    /// Whether our recognizer goes on with a touch at `x` of the controller, on `view`.
    func takes(_ x: CGFloat, on view: UIView) throws -> Bool {
      let swipe = try XCTUnwrap(nav.view.gestureRecognizers?.lazy.compactMap { $0 as? BakeScreenInteractivePop }.first)
      defer { swipe.reset() }
      return swipe.wouldTake(Touch(view, x: x))
    }

    func close() {
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  private func scroller(in page: UIView, offset: CGFloat) -> UIScrollView {
    let scroller = UIScrollView(frame: CGRect(x: 0, y: 200, width: 300, height: 200))
    scroller.contentSize = CGSize(width: 1200, height: 200)
    scroller.contentOffset.x = offset
    page.addSubview(scroller)
    return scroller
  }

  func testTheEdgeGoesBackOverASidewaysScroller() throws {
    let stage = Stage()
    defer { stage.close() }
    let page = try stage.push()
    XCTAssertTrue(try stage.takes(3, on: page), "SETUP: a plain page does not go back")
    for offset in [0, 200] as [CGFloat] {
      let scroller = scroller(in: page, offset: offset)
      XCTAssertTrue(try stage.takes(3, on: scroller), "scrolled by \(offset)")
      XCTAssertFalse(try stage.takes(120, on: scroller), "outside the zone, scrolled by \(offset)")
      scroller.removeFromSuperview()
    }
  }

  /// One view wider than the screen makes the whole page a sideways scroller.
  func testTheEdgeGoesBackOnAPageWithAWideView() throws {
    let stage = Stage()
    defer { stage.close() }
    let page = try stage.push()
    let whole = scroller(in: page, offset: 0)
    whole.frame = page.bounds
    let wide = UIView(frame: CGRect(x: 0, y: 0, width: 1200, height: 50))
    whole.addSubview(wide)
    XCTAssertTrue(try stage.takes(3, on: wide))
    XCTAssertFalse(try stage.takes(120, on: wide), "outside the zone")
  }

  func testTheFirstPageHasNoWayBack() throws {
    let stage = Stage()
    defer { stage.close() }
    let page = try stage.push()
    XCTAssertTrue(try stage.takes(3, on: page), "SETUP: the page does not go back")
    _ = stage.nav.popViewController(animated: false)
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    XCTAssertFalse(try stage.takes(3, on: stage.root))
  }

  func testTheZoneIsAtTheEdgeWhereTheTextStarts() {
    for x in [0, 3, BakeEdgeSwipe.width] {
      XCTAssertTrue(BakeEdgeSwipe.startsInZone(x, of: 300, isRightToLeft: false), "\(x)")
      XCTAssertTrue(BakeEdgeSwipe.startsInZone(300 - x, of: 300, isRightToLeft: true), "\(x) from the right")
      XCTAssertFalse(BakeEdgeSwipe.startsInZone(300 - x, of: 300, isRightToLeft: false), "\(x) from the right")
      XCTAssertFalse(BakeEdgeSwipe.startsInZone(x, of: 300, isRightToLeft: true), "\(x)")
    }
    XCTAssertFalse(BakeEdgeSwipe.startsInZone(BakeEdgeSwipe.width + 1, of: 300, isRightToLeft: false))
  }

  /// A drag up or down in the zone scrolls the page.
  func testOnlyADragAwayFromTheEdgeGoesBack() {
    for rtl in [false, true] {
      let away: CGFloat = rtl ? -1 : 1
      XCTAssertTrue(BakeEdgeSwipe.goesBack(CGPoint(x: 100 * away, y: 20), isRightToLeft: rtl), "rtl \(rtl)")
      XCTAssertFalse(BakeEdgeSwipe.goesBack(CGPoint(x: -100 * away, y: 20), isRightToLeft: rtl), "to the edge, rtl \(rtl)")
      XCTAssertFalse(BakeEdgeSwipe.goesBack(CGPoint(x: 20 * away, y: 100), isRightToLeft: rtl), "down, rtl \(rtl)")
      XCTAssertFalse(BakeEdgeSwipe.goesBack(.zero, isRightToLeft: rtl), "rtl \(rtl)")
    }
  }
}
#endif
