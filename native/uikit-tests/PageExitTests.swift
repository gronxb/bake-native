@testable import BakeNativeKit
import XCTest

/// `h`: the host's first page, `r`: the root's screen, `a` and `b`: pages of ours, `m`: a page that is in no list.
final class PageExitTests: XCTestCase {
  private func exit(_ page: Character, _ pages: String, front: Character?, moving: Bool = false) -> BakePageExit {
    BakePageExit.of(
      page, in: Array(pages), front: front, frontIsOurs: front == "a" || front == "b", root: "r", isMovingFromParent: moving
    )
  }

  func testAPageUnderAnotherOrUnderAModalIsCovered() {
    XCTAssertEqual(exit("a", "hrab", front: "b"), .covered)
    XCTAssertEqual(exit("a", "hrax", front: "x"), .covered, "a page of the host over it")
    XCTAssertEqual(exit("a", "hra", front: nil), .covered)
    XCTAssertEqual(exit("a", "hra", front: "m"), .covered)
  }

  func testAPageOfOursInFrontSetsTheBar() {
    XCTAssertEqual(exit("b", "hra", front: "a", moving: true), .toOurs)
    XCTAssertEqual(exit("b", "hrab", front: "a"), .toOurs)
  }

  /// The same answer from the new list and from the old one, and whatever UIKit says about the parent.
  func testTheRootsScreenStaysOnlyWhenItIsInFrontOrUnderIt() {
    for moving in [true, false] {
      for pages in ["hr", "hra"] { XCTAssertEqual(exit("a", pages, front: "r", moving: moving), .toHost(rootStays: true), pages) }
      for pages in ["h", "hra"] { XCTAssertEqual(exit("a", pages, front: "h", moving: moving), .toHost(rootStays: false), pages) }
    }
    XCTAssertEqual(exit("a", "hrx", front: "x", moving: true), .toHost(rootStays: true), "the root is under the host's page")
    XCTAssertEqual(exit("a", "h", front: nil), .toHost(rootStays: false), "no page is named")
    XCTAssertEqual(exit("a", "hr", front: nil), .toHost(rootStays: true), "no page is named")
  }
}
