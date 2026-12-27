#if canImport(UIKit) && BAKE_DRAWN_LINES
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// The core says how narrow a text can get, and Core Text breaks its lines. Both have to know the same places: a text in a box
/// of its min-content width has the lines of Chromium 159.0.8154.6 (16px monospace, device scale 1 and 3), and no piece is cut.
/// `MinContentLinesDeviceTest` has the same texts on Android. In a root that is smaller than the window and not at its corner.
@MainActor
final class MinContentLinesTests: XCTestCase {
  private let cases: [(wordBreak: String, text: String, lines: [String])] = [
    ("normal", "-12345", ["-12345"]),
    ("normal", "−5", ["−5"]),
    ("normal", "가。", ["가。"]),
    ("normal", "…가", ["…", "가"]),
    ("normal", "a–b", ["a–", "b"]),
    ("normal", "😀😀", ["😀", "😀"]),
    ("normal", "가-나", ["가-", "나"]),
    ("break-all", "$64,231.50", ["$6", "4,", "23", "1.", "50"]),
    ("break-all", "가-나", ["가-", "나"]),
  ]

  /// The lines that the label draws, found with the function that it draws with.
  private func lines(of label: BakeText) throws -> [String] {
    let text = label.rawText as NSString
    let font = try XCTUnwrap(label.font)
    let built = label.makeCoreTextAttributedString(
      label.rawText, meta: try XCTUnwrap(label.lastMeta), fallbackFont: font, baseAttrs: [.font: font]
    )
    let typesetter = CTTypesetterCreateWithAttributedString(built.attr)
    // The frame ends on whole device pixels. The insets hold what the text's own width has more or less.
    let width = label.bounds.width - label.contentInsets.left - label.contentInsets.right
    var (lines, start): ([String], Int) = ([], 0)
    while start < text.length {
      let count = BakeTextLayoutLogic.lineLength(
        typesetter, of: text, from: start, width: Double(width) + 0.05
      )
      lines.append(text.substring(with: NSRange(location: start, length: count)).replacingOccurrences(of: "\u{200B}", with: ""))
      start += count
    }
    return lines
  }

  func testABoxOfTheMinContentWidthHasTheLinesOfTheCore() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    var wrong: [String] = []
    for (wordBreak, text, want) in cases {
      let css = """
        body { margin: 0 }
        bake-text {
          position: absolute; left: 30px; top: 20px; width: min-content; color: black;
          font-family: Menlo; font-size: 16px; line-height: 20px; word-break: \(wordBreak);
        }
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      bake_native_node_set_text(node, text, text.utf8.count)
      root.commitForTesting(width: 240, height: 200)
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
      _ = UIGraphicsImageRenderer(size: label.bounds.size).image { _ in
        label.draw(label.bounds)
        if let overlay = label.overflowTextView { overlay.draw(overlay.bounds) }
      }
      let found = try lines(of: label)
      let measured = Int((label.bounds.height / 20).rounded())
      print(
        "MIN-CONTENT \(wordBreak) \(text): box \(label.bounds.width), Core Text \(found), drawn "
          + "\(label.drawnLines.map(String.init) ?? "-"), measured \(measured), by the core \(label.inlinePaint != nil)"
      )
      if found != want || measured != want.count || label.drawnLines != want.count || label.inlinePaint != nil {
        wrong.append(
          "\(wordBreak) \(text): \(found) in \(label.bounds.width), not \(want); \(measured) lines measured, "
            + "\(String(describing: label.drawnLines)) drawn, by the core \(label.inlinePaint != nil)"
        )
      }
    }
    XCTAssertEqual(wrong, [])
  }
}
#endif
