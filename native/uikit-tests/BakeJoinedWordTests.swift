@testable import BakeNativeKit
import XCTest

/// Which letters a piece of a joined word is, and where they go. The forms of the letters: `JoinedWordCutTests`.
final class BakeJoinedWordTests: XCTestCase {
  private static let word = "\u{645}\u{62D}\u{645}\u{62F}"
  private let runs = [("a", false), ("\u{645}", false), ("\u{62D}\u{645}", true), ("\u{62F}", true), ("b", false)]

  private func part(_ runs: [(String, Bool)], _ index: Int, _ start: Int, _ end: Int) -> BakeJoinedWord? {
    BakeJoinedWord.of(
      run: index, from: start, to: end, count: runs.count, text: { runs[$0].0 }, joinsPrevious: { runs[$0].1 }
    )
  }

  func testAPieceIsAPartOfTheWholeWord() {
    XCTAssertEqual(part(runs, 1, 0, 1), BakeJoinedWord(text: Self.word, part: 0..<1))
    XCTAssertEqual(part(runs, 2, 0, 2), BakeJoinedWord(text: Self.word, part: 1..<3))
    XCTAssertEqual(part(runs, 2, 1, 2), BakeJoinedWord(text: Self.word, part: 2..<3), "its part on the second line")
    XCTAssertEqual(part(runs, 3, 0, 1), BakeJoinedWord(text: Self.word, part: 3..<4))
  }

  func testARunThatJoinsNothingHasNoWord() {
    XCTAssertNil(part(runs, 0, 0, 1))
    XCTAssertNil(part(runs, 4, 0, 1))
  }

  func testAPieceCanEndInTheNextRunAndNotBehindTheWord() {
    let marked = [("\u{645}", false), ("\u{64F}", true), ("\u{62D}", true)]
    XCTAssertEqual(part(marked, 0, 0, 2), BakeJoinedWord(text: "\u{645}\u{64F}\u{62D}", part: 0..<2))
    XCTAssertNil(part(marked, 0, 0, 4))
    XCTAssertNil(part(marked, 1, 1, 1))
  }

  /// Two glyphs of 10 pt that end 30 pt into the line of the word go into a piece of 20 pt.
  func testTheFirstLetterStartsAtTheEdgeOfThePiece() {
    XCTAssertEqual(BakeJoinedWord.places([10, 20], edge: 30, width: 20, spacing: 0, rtl: true), [0, 10])
    XCTAssertEqual(BakeJoinedWord.places([10, 20], edge: 30, width: 24, spacing: 2, rtl: true), [0, 12])
    XCTAssertEqual(BakeJoinedWord.places([10, 20], edge: 10, width: 24, spacing: 2, rtl: false), [0, 12])
    XCTAssertEqual(
      BakeJoinedWord.places([0], edge: 30, width: 12, spacing: 0, rtl: true), [-18],
      "a ligature is wider than the piece of its first letter and reaches into the next one"
    )
  }
}
