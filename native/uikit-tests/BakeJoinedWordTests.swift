@testable import BakeNativeKit
import XCTest

/// Which letters a piece of a joined word is, and where they go. The forms of the letters: `JoinedWordCutTests`.
final class BakeJoinedWordTests: XCTestCase {
  private static let word = "\u{645}\u{62D}\u{645}\u{62F}"
  private let runs = ["a", "abc 12 \u{645}", "", "\u{62D}\u{645}", "\u{62F} c"]

  private func part(_ index: Int, _ start: Int, _ end: Int, _ before: Int, _ after: Int) -> BakeJoinedWord? {
    BakeJoinedWord.of(run: index, from: start, to: end, before: before, after: after) { $0 < runs.count ? runs[$0] : nil }
  }

  func testAPieceHasExactlyTheUnitsAroundItThatTheCoreNames() {
    XCTAssertEqual(part(1, 7, 8, 0, 3), BakeJoinedWord(text: Self.word, part: 0..<1))
    XCTAssertEqual(part(3, 0, 2, 1, 1), BakeJoinedWord(text: Self.word, part: 1..<3))
    XCTAssertEqual(part(3, 1, 2, 2, 1), BakeJoinedWord(text: Self.word, part: 2..<3), "its part on the second line")
    XCTAssertEqual(part(4, 0, 1, 3, 0), BakeJoinedWord(text: Self.word, part: 3..<4))
  }

  func testAPieceThatNothingShapesHasNoWord() {
    XCTAssertNil(part(0, 0, 1, 0, 0))
    XCTAssertNil(part(1, 0, 7, 0, 0))
  }

  func testAPieceCanEndInTheNextRunAndNotBehindTheLast() {
    XCTAssertEqual(part(1, 7, 9, 0, 1), BakeJoinedWord(text: "\u{645}\u{62D}\u{645}", part: 0..<2))
    XCTAssertEqual(part(1, 7, 9, 0, 0), BakeJoinedWord(text: "\u{645}\u{62D}", part: 0..<2), "a ligature over the edge")
    XCTAssertNil(part(4, 0, 4, 0, 0))
    XCTAssertNil(part(0, 0, 1, 1, 0))
    XCTAssertNil(part(3, 3, 4, 0, 1), "a place from an older text")
    XCTAssertNil(part(3, 1, 1, 1, 1))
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
