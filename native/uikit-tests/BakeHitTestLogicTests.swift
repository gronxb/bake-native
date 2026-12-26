@testable import BakeNativeKit
import XCTest

final class BakeHitTestLogicTests: XCTestCase {
  func testFrontmostHitStopsTraversalBeforeCoveredSiblings() {
    var visited: [String] = []
    let hit = BakeHitTestLogic.hitTest(container: "page", inside: true, clips: false, passesPointerThrough: false,
                                      subviews: ["slider", "card", "badge"]) { child in
      visited.append(child)
      return child == "badge" ? nil : "button"
    }
    XCTAssertEqual(visited, ["badge", "card"])
    XCTAssertEqual(hit, "button")
  }

  func testUncoveredBackgroundReceivesHitAfterChildrenMiss() {
    XCTAssertEqual(BakeHitTestLogic.hitTest(container: "page", inside: true, clips: false, passesPointerThrough: false,
                                            subviews: ["slider"]) { _ in nil }, "page")
  }

  func testPassThroughOnlySuppressesTheContainer() {
    for target in ["button", nil] {
      XCTAssertEqual(BakeHitTestLogic.hitTest(container: "overlay", inside: true, clips: true, passesPointerThrough: true,
                                              subviews: ["panel"]) { _ in target }, target)
    }
  }

  func testOverflowVisibleAllowsChildButNeverContainerOutsideBounds() {
    for target in ["popover", nil] {
      XCTAssertEqual(BakeHitTestLogic.hitTest(container: "anchor", inside: false, clips: false, passesPointerThrough: false,
                                              subviews: ["menu"]) { _ in target }, target)
    }
  }

  func testTheBorderOfAClippingContainerIsItsOwn() {
    for clips in [true, false] {
      let hit = BakeHitTestLogic.hitTest(container: "box", inside: true, clips: clips, showsChildren: false,
                                         passesPointerThrough: false, subviews: ["child"]) { $0 }
      XCTAssertEqual(hit, clips ? "box" : "child")
    }
  }

  func testClippedScrollViewportRejectsOverflowBeforeTestingChildren() {
    let hit = BakeHitTestLogic.hitTest(container: "scroll", inside: false, clips: true, passesPointerThrough: false,
                                      subviews: ["row"]) { child in
      XCTFail("Clipped child was tested")
      return child
    }
    XCTAssertNil(hit)
  }
}
