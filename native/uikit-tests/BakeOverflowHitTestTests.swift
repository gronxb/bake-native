#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class BakeOverflowHitTestTests: XCTestCase {
  private func makeVisual(overflowClip: UInt8 = 0, borderCurve: UInt8 = 0, zIndex: Int32 = 0) -> bake_applied_visual {
    var v = bake_applied_visual()
    v.opacity = 1
    v.overflow_clip = overflowClip
    v.border_curve = borderCurve
    v.z_index = zIndex
    return v
  }

  func testOverflowingChildHitsBeforeSiblingBehindAndHonorsClipAndPointerEvents() {
    let root = BakeView(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
    let siblingBehind = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    let parentBox = BakeView(frame: CGRect(x: 0, y: 100, width: 100, height: 40))
    let overflowingChild = BakeView(frame: CGRect(x: 0, y: -80, width: 120, height: 50))

    parentBox.applyVisual(makeVisual(overflowClip: 0))
    parentBox.addSubview(overflowingChild)
    root.addSubview(siblingBehind)
    root.addSubview(parentBox)

    XCTAssertTrue(
      root.hitTest(CGPoint(x: 50, y: 45), with: nil) === overflowingChild,
      "overflow: visible child must win over earlier sibling behind"
    )
    XCTAssertTrue(
      root.hitTest(CGPoint(x: 160, y: 45), with: nil) === siblingBehind,
      "point outside overflowing child must still reach sibling behind"
    )

    // pointer-events: none on parent still lets pointer-events: auto overflowing child receive hit
    parentBox.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0x08))
    XCTAssertTrue(root.hitTest(CGPoint(x: 50, y: 45), with: nil) === overflowingChild)

    // pointer-events: none on overflowing child passes through to sibling behind
    overflowingChild.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0x08))
    XCTAssertTrue(root.hitTest(CGPoint(x: 50, y: 45), with: nil) === siblingBehind)
    overflowingChild.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0))
    parentBox.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0))

    // overflow: hidden clips hit-testing so sibling behind wins
    parentBox.applyVisual(makeVisual(overflowClip: 1))
    XCTAssertTrue(root.hitTest(CGPoint(x: 50, y: 45), with: nil) === siblingBehind)
  }

  /// The child fills the place of the touch, and its box has no height or no width there.
  func testAnEmptyClippedBoxGivesNoTouchToItsChild() {
    func clipped() -> BakeView {
      let view = BakeView(frame: .zero)
      view.applyVisual(makeVisual(overflowClip: 1))
      return view
    }
    let boxes: [(String, UIView, CGSize)] = [
      ("no height", clipped(), CGSize(width: 100, height: 0)),
      ("no width", clipped(), CGSize(width: 0, height: 100)),
      ("a ScrollView without a height", BakeScrollView(frame: .zero), CGSize(width: 100, height: 0)),
    ]
    for (name, box, size) in boxes {
      let root = BakeView(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
      let behind = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
      box.frame = CGRect(origin: .zero, size: size)
      box.addSubview(BakeView(frame: CGRect(x: 0, y: 0, width: 120, height: 60)))
      root.addSubview(behind)
      root.addSubview(box)
      XCTAssertTrue(root.hitTest(CGPoint(x: 50, y: 30), with: nil) === behind, name)
    }
  }

  func testTranslatedAndNestedOverflowingChildInsideScrollViewHonorsZOrder() {
    let scroll = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
    let grandParent = BakeView(frame: CGRect(x: 0, y: 120, width: 100, height: 40))
    let parentBox = BakeView(frame: CGRect(x: 0, y: 0, width: 80, height: 40))
    let overflowingChild = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    let laterSibling = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))

    grandParent.applyVisual(makeVisual(overflowClip: 0, zIndex: 10))
    parentBox.applyVisual(makeVisual(overflowClip: 0))
    overflowingChild.applyDirectTransform(
      bake_transform2d(a: 1, b: 0, c: 0, d: 1, tx: 0, ty: -90),
      ox: 50,
      oy: 50
    )

    parentBox.addSubview(overflowingChild)
    grandParent.addSubview(parentBox)
    // Core paints the raised ancestor after the later normal-flow sibling.
    scroll.addSubview(laterSibling)
    scroll.addSubview(grandParent)

    XCTAssertTrue(
      scroll.hitTest(CGPoint(x: 50, y: 50), with: nil) === overflowingChild,
      "higher-z nested overflowing child inside BakeScrollView must win over lower-z later sibling"
    )
    XCTAssertNil(
      scroll.hitTest(CGPoint(x: 50, y: 350), with: nil),
      "BakeScrollView must clip hits outside its viewport"
    )
  }

  func testBakeTextHonorsPointerEventsNonePassThrough() {
    let root = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    let siblingBehind = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
    label.setPressHandler {}

    root.addSubview(siblingBehind)
    root.addSubview(label)

    // Clickable BakeText normally takes the hit
    XCTAssertTrue(root.hitTest(CGPoint(x: 40, y: 20), with: nil) === label)

    // With pointer-events: none (border_curve bit 0x08), BakeText passes hits through to siblingBehind
    label.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0x08))
    XCTAssertTrue(
      root.hitTest(CGPoint(x: 40, y: 20), with: nil) === siblingBehind,
      "BakeText with pointer-events: none must pass hit-tests through"
    )

    // Clearing pointer-events: none restores BakeText hit-testing
    label.applyVisual(makeVisual(overflowClip: 0, borderCurve: 0))
    XCTAssertTrue(root.hitTest(CGPoint(x: 40, y: 20), with: nil) === label)
  }
}
#endif
