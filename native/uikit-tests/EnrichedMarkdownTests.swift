#if canImport(UIKit)
import EnrichedMarkdownModule
import UIKit
import XCTest

/// The registry module `enriched-markdown`: the size that its view reports to the layout.
@MainActor
final class EnrichedMarkdownTests: XCTestCase {
  /// The height that the view reports for a box 354 points wide. `margins`: the `marginBottom` of a block, by its key.
  private func height(_ markdown: String, _ margins: [String: Double] = [:]) throws -> CGFloat {
    var style: [String: [String: Any]] = ["paragraph": ["fontSize": 14, "lineHeight": 21]]
    for (block, margin) in margins { style[block, default: [:]]["marginBottom"] = margin }
    let view = EnrichedMarkdownView(frame: CGRect(x: 0, y: 0, width: 354, height: 1))
    var reported: CGFloat?
    view.onIntrinsicSize = { _, height in reported = height }
    let json = try JSONSerialization.data(withJSONObject: ["markdown": markdown, "markdownStyle": style])
    view.applyCustomPayload(String(decoding: json, as: UTF8.self))
    return try XCTUnwrap(reported)
  }

  /// As the <article> of the web view, whose height has the margin of its last block in it.
  func testTheSpaceBelowTheLastParagraphIsPartOfTheHeight() throws {
    XCTAssertEqual(try height("One line", ["paragraph": 0]), 21)
    XCTAssertEqual(try height("One line", ["paragraph": 8]), 29)
    XCTAssertEqual(try height("One line"), 29, "8 is the default")
  }

  func testEveryParagraphHasTheSpaceBelowItOnce() throws {
    XCTAssertEqual(try height("One\n\nTwo\n\nThree", ["paragraph": 0]), 63)
    XCTAssertEqual(try height("One\n\nTwo\n\nThree", ["paragraph": 10]), 93)
  }

  /// The defaults of markdown.web.tsx, and a `marginBottom` of the block's own.
  func testEachKindOfLastBlockHasTheSpaceOfTheWebBelowIt() throws {
    let blocks: [(markdown: String, key: String, space: CGFloat)] = [
      ("## Title", "h2", 6),
      ("```\ncode\n```", "codeBlock", 10),
      ("> Quote", "blockquote", 10),
      ("| A | B |\n| --- | --- |\n| 1 | 2 |", "table", 10),
      ("---", "thematicBreak", 12),
    ]
    for (markdown, key, space) in blocks {
      let page = "Before\n\n" + markdown
      let without = try height(page, [key: 0])
      XCTAssertEqual(try height(page), without + space, key)
      XCTAssertEqual(try height(page, [key: 20]), without + 20, key)
      XCTAssertEqual(try height(page + "\n\nAfter", [key: 20]), try height(page + "\n\nAfter"), "\(key) is not last")
    }
  }

  /// Two lines of 21 with 4 between them. The margin of a list collapses with the 4 of its last item.
  func testTheSpaceBelowAListIsAtLeastTheOneOfItsLastItem() throws {
    for list in ["- One\n- Two", "1. One\n2. Two"] {
      XCTAssertEqual(try height(list), 46 + 8, list)
      XCTAssertEqual(try height(list, ["list": 20]), 46 + 20, list)
      XCTAssertEqual(try height(list, ["list": 0]), 46 + 4, list)
      XCTAssertEqual(try height(list, ["paragraph": 40]), 46 + 8, list)
    }
  }

  func testAnEmptyTextHasNoSpaceBelowIt() throws {
    XCTAssertEqual(try height("", ["paragraph": 40]), try height("", ["paragraph": 0]))
  }
}
#endif
