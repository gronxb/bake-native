#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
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
    try withText("github.com/sponsors/gronxb", width: box, css: "-webkit-line-clamp: 1; overflow: hidden;") { label in
      let shown = try XCTUnwrap(shownBeforeEllipsis(label))
      XCTAssertTrue(shown.hasPrefix("github.com/sponsors/g"), "the line ends in \"\(shown)…\"")
    }
  }

  /// The word goes to the second line whole, so the cut line ends before it.
  func testAWordWithASlashDoesNotStartOnTheCutLine() throws {
    let box = width("See github.com/sponsors/")
    try withText("See github.com/sponsors/a", width: box, css: "-webkit-line-clamp: 1; overflow: hidden;") { label in
      let shown = try XCTUnwrap(shownBeforeEllipsis(label))
      XCTAssertEqual(shown.trimmingCharacters(in: .whitespaces), "See")
    }
  }
}
#endif
