#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Chromium breaks no line after a slash that a letter follows. Core Text does.
@MainActor
final class SlashLineBreakTests: XCTestCase {
  private let text = "github.com/sponsors/gronxb"

  private func width(_ text: String, _ font: UIFont) -> CGFloat {
    (text as NSString).size(withAttributes: [.font: font]).width
  }

  private func times() throws -> UIFont { try XCTUnwrap(UIFont(name: "TimesNewRomanPSMT", size: 16)) }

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
    // As the root does after each commit. Here the label gets its font family.
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    try check(try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText))
  }

  /// What the label shows before its "…", whoever cut the text. Nil when it is not cut.
  private func shownBeforeEllipsis(_ label: BakeText) -> String? {
    guard let pieces = label.inlinePaint?.fragments, !pieces.isEmpty else { return label.clampedPrefix }
    guard pieces.contains(where: \.isEllipsis) else { return nil }
    let end = pieces.filter { !$0.isEllipsis }.map(\.utf16End).max() ?? 0
    return (label.rawText as NSString).substring(to: end)
  }

  private let clamp = "-webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis;"

  private func checkCut(_ font: UIFont, css: String) throws {
    let box = width("github.com/sponsors/gro…", font) + 3
    XCTAssertGreaterThan(width(text, font), box + 1, "the text has to be too wide")
    try withText(text, width: box, css: clamp + css) { label in
      XCTAssertEqual(shownBeforeEllipsis(label), "github.com/sponsors/gro")
    }
  }

  func testAWordWithASlashIsCutAtACharacter() throws {
    try checkCut(UIFont.systemFont(ofSize: 16), css: "font-family: system-ui;")
  }

  /// Without `font-family` the font is Times.
  func testAWordWithASlashIsCutAtACharacterInTimes() throws {
    try checkCut(try times(), css: "")
  }

  /// The word fits in Times, but not in the system font, which the label has until it gets its family.
  func testAWordThatFitsInItsOwnFontIsNotCut() throws {
    let box = width(text, try times()) + 3
    XCTAssertGreaterThan(width(text, UIFont.systemFont(ofSize: 16)), box + 1, "the control needs a wider system font")
    try withText(text, width: box, css: clamp) { label in
      XCTAssertNil(shownBeforeEllipsis(label))
      XCTAssertEqual(label.text ?? label.attributedText?.string, text)
    }
  }
}
#endif
