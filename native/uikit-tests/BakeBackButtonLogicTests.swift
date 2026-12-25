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
