#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Prints the time of the first commit of 100 Arabic paragraphs with a colored part. It checks no time and is not for
/// landing. The part is a word of its own, or its edges are inside a word and the core measures the texts as one.
@MainActor
final class JoinedWordTimeTests: XCTestCase {
  private static let letters = Array("بتثجحخسشصض").map(String.init)

  /// Four letters, another word for each number below 10,000.
  private func word(_ n: Int) -> String {
    [1000, 100, 10, 1].map { Self.letters[n / $0 % 10] }.joined()
  }

  /// Milliseconds. `first`: the number of the first word, so that no text is known from a round before.
  private func commit(inside: Bool, first: Int) throws -> Double {
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 200, width: 300, height: 400))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    bake_native_doc_set_environment(doc, 0, 3, 0, "en", 2)
    let css = ".p { width: 150px; font-size: 16px; line-height: 24px } .b { color: #cc0000 }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")
    let space = inside ? "" : " "
    for i in 0..<100 {
      let n = first + i * 5
      let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
      bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
      let parts = ["\(word(n)) \(word(n + 1))\(space)", word(n + 2), "\(space)\(word(n + 3)) \(word(n + 4))"]
      for (at, text) in parts.enumerated() {
        let part = try XCTUnwrap(bake_native_node_create(doc, 1))
        let name = at == 1 ? "b" : ""
        bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
        bake_native_node_set_text(part, text, text.utf8.count)
        bake_native_node_insert(paragraph, part, nil)
      }
    }
    let start = CACurrentMediaTime()
    _ = bake_native_doc_commit(doc, 300, 400)
    return (CACurrentMediaTime() - start) * 1000
  }

  func testTheTimeOfOneHundredParagraphs() throws {
    var times: [Bool: [Double]] = [false: [], true: []]
    // The order changes in each round. The first two rounds warm up.
    for round in 0..<18 {
      for (at, inside) in (round % 2 == 0 ? [false, true] : [true, false]).enumerated() {
        let time = try commit(inside: inside, first: (round * 2 + at) % 19 * 500)
        if round > 1 { times[inside]?.append(time) }
      }
    }
    for inside in [false, true] {
      let sorted = try XCTUnwrap(times[inside]).sorted()
      print("TIME | inside a word: \(inside) | median \(sorted[8]) ms | \(sorted[0]) to \(sorted[15]) ms, 100 paragraphs")
    }
  }
}
#endif
