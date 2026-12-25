@testable import BakeNativeKit
import XCTest

final class BakeBackButtonLogicTests: XCTestCase {
  /// `h` is a page of the host app, `s` one of a `ScreenStack`, `P` one of a `ScreenStack` with `preventDismiss`.
  private func pages(_ text: String) -> [BakeStackPage] {
    text.map { BakeStackPage(isOurs: $0 != "h", preventsDismiss: $0 == "P") }
  }

  func testWhichPagesAskAndWhichGiveNoMenu() {
    // The pages from the bottom to the top, those with an action of ours, those that give the page above no menu.
    let cases: [(String, [Int], [Int])] = [
      ("", [], []),
      ("h", [], []),
      ("hss", [], []),
      ("hP", [1], [0, 1]),
      ("hsP", [2], [1, 2]),
      ("hPs", [1, 2], [0, 1, 2]),
      ("hsPss", [2, 3, 4], [1, 2, 3, 4]),
      ("hPsP", [1, 2, 3], [0, 1, 2, 3]),
      ("P", [0], [0]),
      // A page of the host keeps its own action. The menu of its button comes from the page below, so that one is in.
      ("hPh", [1], [0, 1]),
      ("hPhs", [1, 3], [0, 1, 2, 3]),
      ("hhP", [2], [1, 2]),
    ]
    for (text, asking, menuless) in cases {
      XCTAssertEqual(BakeBackButtonLogic.withOwnAction(pages(text)), asking, "action: \(text)")
      XCTAssertEqual(BakeBackButtonLogic.withoutMenuAbove(pages(text)), menuless, "no menu: \(text)")
    }
  }

  func testThePageTitleIsInTheButtonOnlyWhereUIKitWritesItToo() {
    // The system, the SDK of the app, its `UIDesignRequiresCompatibility`, and whether only the arrow is drawn.
    let cases: [(Int, Int?, Bool, Bool)] = [
      (18, 26, false, false),
      (18, 27, true, false),
      (26, 26, false, true),
      (26, 27, false, true),
      (26, 26, true, false),
      (26, 18, false, false),
      (26, 27, true, true),
      (27, 26, true, false),
      (27, 27, true, true),
      (27, 27, false, true),
      (27, 18, false, false),
      (26, nil, false, true),
      (26, nil, true, false),
      (18, nil, false, false),
    ]
    for (system, sdk, compatibility, arrowOnly) in cases {
      let new = BakeBackButtonLogic.hasNewDesign(system: system, sdk: sdk, compatibility: compatibility)
      let name = "iOS \(system), SDK \(sdk.map(String.init) ?? "missing"), compatibility \(compatibility)"
      func text(_ button: String?, _ page: String?) -> String? {
        BakeBackButtonLogic.text(ofButton: button, ofPage: page, newDesign: new)
      }
      XCTAssertEqual(new, arrowOnly, name)
      XCTAssertEqual(text(nil, "Host"), arrowOnly ? nil : "Host", name)
      XCTAssertEqual(text("Inbox", "Host"), "Inbox", name)
      XCTAssertEqual(text("", "Host"), "", name)
      XCTAssertNil(text(nil, nil), name)
    }
  }

  func testTheMajorVersionOfAnInfoPlist() {
    XCTAssertEqual(["26.4.1", "18", "27.2", "", "x.1"].map(BakeBackButtonLogic.major), [26, 18, 27, nil, nil])
    XCTAssertNil(BakeBackButtonLogic.major(nil))
  }

  /// For every stack of ours over one page of the host: exactly the pages from the protected one on have a button without a menu.
  func testExactlyThePagesFromAProtectedOneOnHaveNoMenu() {
    for count in 1...6 {
      for bits in 0..<(1 << count) {
        let ours = (0..<count).map { BakeStackPage(isOurs: true, preventsDismiss: bits & (1 << $0) != 0) }
        let all = [BakeStackPage(isOurs: false)] + ours
        let menuless = BakeBackButtonLogic.withoutMenuAbove(all)
        for page in 1..<all.count {
          let passes = all[1...page].contains { $0.preventsDismiss }
          XCTAssertEqual(menuless.contains(page - 1), passes, "\(bits) \(page)")
        }
      }
    }
  }
}
