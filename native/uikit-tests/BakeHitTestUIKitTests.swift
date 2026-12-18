#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class BakeHitTestUIKitTests: XCTestCase {
  private func makeVisual(zIndex: Int32 = 0, passesPointerThrough: Bool = false) -> bake_applied_visual {
    var vis = bake_applied_visual()
    vis.opacity = 1
    vis.z_index = zIndex
    vis.border_curve = passesPointerThrough ? 0x08 : 0
    return vis
  }

  private func makeRangeControl(frame: CGRect, zIndex: Int32 = -1) -> BakeControlContainer {
    let slider = BakeControlContainer(frame: frame)
    slider.applyFrame(frame)
    slider.applyControl(kind: 3, value: "20", checked: false, disabled: false, numericValue: 20)
    slider.applyVisual(makeVisual(zIndex: zIndex))
    return slider
  }

  func testFrontSiblingBlocksDomLaterNegativeZSliderInsideBakeView() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 200, height: 48), zIndex: -1)

    container.addSubview(frontCard)
    container.addSubview(slider)

    let hit = container.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertTrue(hit === frontCard, "front BakeView must block DOM-later z-index: -1 slider")
  }

  func testFrontSiblingBlocksDomLaterNegativeZSliderInsideBakeScrollView() {
    let scroll = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 200, height: 48), zIndex: -1)

    scroll.addSubview(frontCard)
    scroll.addSubview(slider)

    let hit = scroll.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertTrue(hit === frontCard, "BakeScrollView must respect zPosition and hit frontCard over z-index: -1 slider")
  }

  func testStackingContextParentAllowsHittingUncoveredVisibleNegativeZSliderChild() {
    // Per CSS 2.2 Appendix E, a stacking context paints its z-index: -1 child in front of its
    // own background, so with no covering sibling the visible slider receives hits.
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 200, height: 48), zIndex: -1)

    parent.addSubview(slider)

    let hit = parent.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertNotNil(hit)
    XCTAssertTrue(
      hit === slider || hit?.isDescendant(of: slider) == true,
      "stacking-context parent with no covering front sibling must allow hitting its visible z-index: -1 slider"
    )
  }

  func testPointerEventsNoneFrontOverlayAllowsNegativeZSliderHitInsideOpaqueParent() {
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    let overlay = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    overlay.applyVisual(makeVisual(zIndex: 0, passesPointerThrough: true))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 200, height: 48), zIndex: -1)

    parent.addSubview(overlay)
    parent.addSubview(slider)

    let hit = parent.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertNotNil(hit)
    XCTAssertTrue(
      hit === slider || hit?.isDescendant(of: slider) == true,
      "pointer-events: none front overlay must pass hit through to z-index: -1 slider"
    )
  }

  func testPageContentViewRootContainerHitsUncoveredNegativeZSliderAndBlocksBehindFrontSibling() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 240))
    defer { root.destroy() }

    guard let contentView = root.pageContentViewForTesting as? BakeView else {
      XCTFail("pageContentView must be a BakeView")
      return
    }
    XCTAssertTrue(contentView.isRootContainer, "pageContentView must be marked isRootContainer")
    contentView.frame = CGRect(x: 0, y: 0, width: 320, height: 240)

    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 200, height: 48), zIndex: -1)
    contentView.addSubview(slider)

    // Uncovered negative-z child on root canvas is reachable.
    let uncoveredHit = contentView.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertNotNil(uncoveredHit)
    XCTAssertTrue(uncoveredHit === slider || uncoveredHit?.isDescendant(of: slider) == true)

    // Adding a front sibling (e.g. a non-stacking wrapper whose negative-z child lifted to root)
    // blocks the negative-z slider behind it.
    let frontWrapper = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 48))
    contentView.insertSubview(frontWrapper, at: 0) // earlier in DOM, but higher zPosition (0 > -1)
    let coveredHit = contentView.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertTrue(coveredHit === frontWrapper, "front z=0 sibling in pageContentView must block z=-1 slider")
  }

  func testNegativeZSliderMovesBeforeFrontCoverCardInSubviewsWhileDecorationsStayAtBack() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let deco = BakePaddingBoxBackground(frame: container.bounds)
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    frontCard.applyVisual(makeVisual(zIndex: 2))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -1)

    container.insertSubview(deco, at: 0)
    container.addSubview(frontCard)
    container.addSubview(slider)

    XCTAssertEqual(container.subviews.count, 3)
    XCTAssertTrue(container.subviews[0] === deco, "decoration must remain at the very back")
    XCTAssertTrue(container.subviews[1] === slider, "negative-z slider must precede front cover card in subviews")
    XCTAssertTrue(container.subviews[2] === frontCard, "front cover card must stay last (unobstructed) in subviews")
    XCTAssertNil(container.accessibilityElements, "accessibilityElements must remain nil on normal/decorated views")
  }

  func testApplyingNegativeZAfterAddSubviewSyncsSubviewOrder() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let deco = BakeBorderRing(frame: container.bounds)
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: 0)

    container.insertSubview(deco, at: 0)
    container.addSubview(frontCard)
    container.addSubview(slider)
    XCTAssertTrue(container.subviews[1] === frontCard)
    XCTAssertTrue(container.subviews[2] === slider)

    // Applying z-index: -1 after attachment reorders subviews back-to-front.
    slider.applyVisual(makeVisual(zIndex: -1))
    XCTAssertTrue(container.subviews[0] === deco)
    XCTAssertTrue(container.subviews[1] === slider)
    XCTAssertTrue(container.subviews[2] === frontCard)
    XCTAssertNil(container.accessibilityElements)
  }

  func testNonNegativeSiblingsAndDecoratedViewsStayUntouchedAndAccessibilityElementsRemainsNil() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let deco = BakePaddingBoxBackground(frame: container.bounds)
    let stickyHeader = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 24))
    stickyHeader.applyVisual(makeVisual(zIndex: 10))
    let body = BakeView(frame: CGRect(x: 0, y: 24, width: 280, height: 24))
    body.applyVisual(makeVisual(zIndex: 0))

    container.insertSubview(deco, at: 0)
    container.addSubview(stickyHeader)
    container.addSubview(body)
    bakeSyncNegativeZSubviewOrder(in: container)

    XCTAssertEqual(container.subviews.count, 3)
    XCTAssertTrue(container.subviews[0] === deco)
    XCTAssertTrue(container.subviews[1] === stickyHeader, "non-negative siblings must stay in DOM order")
    XCTAssertTrue(container.subviews[2] === body)
    XCTAssertNil(container.accessibilityElements, "decorated container must not override accessibilityElements")
  }

  func testPlainSubviewCountStaysAccurateAcrossNegativeZReorderAndRemoval() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    frontCard.applyVisual(makeVisual(zIndex: 2))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -1)

    container.addSubview(frontCard)
    XCTAssertEqual(container.plainSubviewCount, 1)

    // Reordering `slider` below `frontCard` via `insertSubview(_:belowSubview:)` must not
    // double-increment `plainSubviewCount` on UIKit's re-entrant `didAddSubview(_:)`.
    container.addSubview(slider)
    XCTAssertEqual(container.subviews.count, 2)
    XCTAssertEqual(container.plainSubviewCount, 2)
    XCTAssertTrue(container.subviews[0] === slider)
    XCTAssertTrue(container.subviews[1] === frontCard)

    // Re-applying a lower negative z-index triggers another reorder without drifting the count.
    slider.applyVisual(makeVisual(zIndex: -5))
    XCTAssertEqual(container.plainSubviewCount, 2)

    slider.removeFromSuperview()
    XCTAssertEqual(container.subviews.count, 1)
    XCTAssertEqual(container.plainSubviewCount, 1)

    frontCard.removeFromSuperview()
    XCTAssertEqual(container.subviews.count, 0)
    XCTAssertEqual(container.plainSubviewCount, 0)
  }

  func testClearingNegativeZPositionResetsHasNegativeZFlag() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let slider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -1)

    container.addSubview(frontCard)
    container.addSubview(slider)
    XCTAssertTrue(container.bakeHasNegativeZContentSubview)

    bakeApplyZPosition(0, to: slider)
    XCTAssertFalse(container.bakeHasNegativeZContentSubview)
  }

  func testRemovingNegativeZSubviewResetsHasNegativeZFlag() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let frontCard = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let sliderA = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -1)
    let sliderB = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -2)

    container.addSubview(frontCard)
    container.addSubview(sliderA)
    container.addSubview(sliderB)
    XCTAssertTrue(container.bakeHasNegativeZContentSubview)

    // Removing one of two negative-z subviews keeps the flag true until the last is removed.
    sliderA.removeFromSuperview()
    XCTAssertTrue(container.bakeHasNegativeZContentSubview)

    sliderB.removeFromSuperview()
    XCTAssertFalse(container.bakeHasNegativeZContentSubview)

    // Same flag cleanup on BakeScrollView.
    let scroll = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let scrollFront = BakeView(frame: CGRect(x: 0, y: 0, width: 280, height: 48))
    let scrollSlider = makeRangeControl(frame: CGRect(x: 0, y: 0, width: 280, height: 48), zIndex: -1)
    scroll.addSubview(scrollFront)
    scroll.addSubview(scrollSlider)
    XCTAssertTrue(scroll.bakeHasNegativeZContentSubview)

    scrollSlider.removeFromSuperview()
    XCTAssertFalse(scroll.bakeHasNegativeZContentSubview)
  }
}
#endif
