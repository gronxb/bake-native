@testable import BakeNativeKit
import XCTest

/// `h`: the host's first page, `r`: the root's screen, `a` and `b`: pages of ours, `x`: a new page of the host, `m`: a
/// page that is in no list. `before`: what lay under the page when it opened.
final class PageExitTests: XCTestCase {
  private func exit(
    _ page: Character, _ pages: String, front: Character?, before: String = "hr", root: Character? = "r", moving: Bool = false
  ) -> BakePageExit {
    BakePageExit.of(
      page, in: Array(pages), front: front, frontIsOurs: front == "a" || front == "b", before: Array(before), root: root,
      rootWasUnder: before.contains("r"), isMovingFromParent: moving
    )
  }

  func testAPageUnderAnotherOrUnderAModalIsCovered() {
    XCTAssertEqual(exit("a", "hrab", front: "b"), .covered)
    XCTAssertEqual(exit("a", "hrax", front: "x"), .covered, "a page of the host over it")
    XCTAssertEqual(exit("a", "hra", front: nil), .covered)
    XCTAssertEqual(exit("a", "hra", front: "m"), .covered)
    XCTAssertEqual(exit("a", "ab", front: "b", before: ""), .covered, "a stack of ours, where the root is in no list")
    XCTAssertEqual(exit("a", "ab", front: "b"), .covered, "the root is gone, but a page of ours covers this one")
  }

  /// UIKit's list while the page slides out under a new list: the page is still there, under the one that comes.
  func testANewListOfTheHostIsNoPush() {
    XCTAssertEqual(exit("a", "ah", front: "h"), .toHost(rootStays: false), "the host's first page")
    XCTAssertEqual(exit("a", "har", front: "r"), .toHost(rootStays: true), "the root's screen")
    XCTAssertEqual(exit("a", "ax", front: "x"), .toHost(rootStays: false), "a new first page")
    XCTAssertEqual(exit("a", "ax", front: "x", root: nil), .toHost(rootStays: false), "the root is freed")
    XCTAssertEqual(exit("b", "hrba", front: "a", before: "hra"), .toOurs, "a page of ours that was under this one")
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
    XCTAssertEqual(exit("a", "hrx", front: "x"), .toHost(rootStays: true), "the page is not in the list any more")
    XCTAssertEqual(exit("a", "h", front: nil), .toHost(rootStays: false), "no page is named")
    XCTAssertEqual(exit("a", "hr", front: nil), .toHost(rootStays: true), "no page is named")
  }
}
