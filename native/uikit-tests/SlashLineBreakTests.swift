#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// Chromium breaks no line after a slash that a letter follows. Core Text does.
@MainActor
final class SlashLineBreakTests: XCTestCase {
  private func width(_ text: String) -> CGFloat {
    (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 16)]).width
  }

  /// The label of `text` in a box `width` wide, in a root away from the window's corner.
  private func withText(_ text: String, width: CGFloat, css: String, check: (BakeText) throws -> Void) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 300, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_text(node, text, text.utf8.count)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let sheet = """
      body { margin: 0 }
      bake-text { width: \(width)px; color: black; font-size: 16px; line-height: 20px; \(css) }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 300, 200)
    try check(try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText))
  }

  /// What the label shows before its "…", whoever cut the text. Nil when it is not cut.
  private func shownBeforeEllipsis(_ label: BakeText) -> String? {
    guard let pieces = label.inlinePaint?.fragments, !pieces.isEmpty else { return label.clampedPrefix }
    guard pieces.contains(where: \.isEllipsis) else { return nil }
    let end = pieces.filter { !$0.isEllipsis }.map(\.utf16End).max() ?? 0
    return (label.rawText as NSString).substring(to: end)
  }

  func testAWordWithASlashIsCutAtACharacter() throws {
    let box = width("github.com/sponsors/gro…") + 3
    try withText("github.com/sponsors/gronxb", width: box, css: "-webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis;") { label in
      let shown = try XCTUnwrap(shownBeforeEllipsis(label))
      XCTAssertTrue(shown.hasPrefix("github.com/sponsors/g"), "the line ends in \"\(shown)…\"; \(state(label))")
    }
  }

  /// Who cut the line: pieces come from the core, a prefix from the label itself.
  private func state(_ label: BakeText) -> String {
    var parts: [String] = []
    for piece in label.inlinePaint?.fragments ?? [] {
      let kind: String = piece.isEllipsis ? "ellipsis" : "text"
      parts.append("\(kind) line \(piece.line) utf16 \(piece.utf16Start)-\(piece.utf16End) x \(piece.rect.minX) w \(piece.rect.width)")
    }
    let pieces: String = label.inlinePaint == nil ? "no inline paint" : "pieces [" + parts.joined(separator: "; ") + "]"
    let prefix: String = label.clampedPrefix ?? "none"
    return "\(pieces), label prefix \(prefix), raw \(label.rawText), bounds \(label.bounds.size)"
  }

  /// PROBE, not for the pull request: prints the numbers of each variant and asserts nothing.
  func testProbePrintsWhoCutsTheLine() throws {
    let text = "github.com/sponsors/gronxb"
    let box: CGFloat = width("github.com/sponsors/gro…") + 3
    let attributes: [NSAttributedString.Key: Any] = [.font: bakeFont(size: 16, weight: 400)]
    for part in [text, "github.com/sponsors/gro", "github.com/sponsors/", "…"] {
      let line = CTLineCreateWithAttributedString(NSAttributedString(string: part, attributes: attributes))
      let measured: Double = BakeTextMeasure.advance(line)
      print("SLASH width of \(part): UIFont \(width(part)), CoreText \(measured)")
    }
    let glyph: CGFloat = BakeTextLayoutLogic.cmapEllipsisGlyph(for: bakeFont(size: 16, weight: 400) as CTFont)?.advance ?? -1
    print("SLASH box \(box), ellipsis glyph \(glyph)")
    let clamp = "-webkit-line-clamp: 1; overflow: hidden;"
    let dots = clamp + " text-overflow: ellipsis;"
    let variants: [(String, String, CGFloat)] = [
      ("clamp and dots", dots, box),
      ("the same, absolute", dots + " position: absolute; left: 0; top: 0;", box),
      ("clamp alone", clamp, box),
      ("no clamp", "", box),
      ("clamp and dots, 60px", dots, 60),
    ]
    for (name, css, wide) in variants {
      try withText(text, width: wide, css: css) { label in print("SLASH \(name): \(state(label))") }
    }
  }
}
#endif
