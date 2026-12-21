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

  func testPaintOrderWinsOverLayerDepthForEveryContainer() {
    let frame = CGRect(x: 0, y: 0, width: 200, height: 48)
    let root = BakeNativeRootView(frame: frame)
    defer { root.destroy() }
    let containers: [UIView] = [
      root, BakePassThroughContainerView(frame: frame), BakeOverlayContainerView(frame: frame),
      BakeView(frame: frame), BakeScrollView(frame: frame), UIView(frame: frame)
    ]
    for container in containers {
      let back = BakeView(frame: frame)
      let front = BakeView(frame: frame)
      container.addSubview(back)
      container.addSubview(front)
      // A layer-only update must neither move the view nor change the hit target.
      front.applyVisual(makeVisual(zIndex: -1))
      XCTAssertTrue(container.subviews.last === front)
      XCTAssertTrue(container.hitTest(CGPoint(x: 100, y: 24), with: nil) === front, "\(type(of: container))")
      front.isHidden = true
      XCTAssertTrue(container.hitTest(CGPoint(x: 100, y: 24), with: nil) === back)
    }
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

    parent.addSubview(slider)
    parent.addSubview(overlay)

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

    let contentView = root.pageContentView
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
    root.host.insertChild(parent: contentView, child: frontWrapper, index: 1)
    let coveredHit = contentView.hitTest(CGPoint(x: 140, y: 24), with: nil)
    XCTAssertTrue(coveredHit === frontWrapper, "front z=0 sibling in pageContentView must block z=-1 slider")
  }

  func testCoreInsertIndicesExcludeDecorationsInPlainAndBoxContainers() {
    let host = BakeUIKitHost()
    let frame = CGRect(x: 0, y: 0, width: 280, height: 48)
    for parent in [UIView(frame: frame), BakeView(frame: frame)] {
      let decoration = BakePaddingBoxBackground(frame: frame)
      parent.addSubview(decoration)
      let front = BakeView(frame: frame)
      let slider = makeRangeControl(frame: frame)
      host.insertChild(parent: parent, child: front, index: 0)
      host.insertChild(parent: parent, child: slider, index: 0)
      XCTAssertEqual(parent.subviews, [decoration, slider, front])
      XCTAssertTrue(parent.hitTest(CGPoint(x: 140, y: 24), with: nil) === front)
      XCTAssertNil(parent.accessibilityElements)
    }
  }
}
#endif
