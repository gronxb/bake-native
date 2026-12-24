#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// Text in a box that is narrower than its words (#532). The core places the lines, and what sticks out of
/// the box is drawn, unless the box clips it.
@MainActor
final class NarrowTextTests: XCTestCase {
  /// The label of "Mina Kim" in a box `width` wide, in a root away from the window's corner.
  private func withText(width: Int, css: String = "", check: (BakeText) throws -> Void) throws {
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
    bake_native_node_set_text(node, "Mina Kim", 8)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let sheet = """
      body { margin: 0 }
      bake-text {
        position: absolute; left: 100px; top: 20px; width: \(width)px; color: black;
        font-size: 16px; line-height: 20px; \(css)
      }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 240, 200)
    try check(try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText))
  }

  func testAWordThatDoesNotFitIsDrawnOutsideTheBox() throws {
    for width in [0, 10] {
      try withText(width: width) { label in
        XCTAssertEqual(label.bounds.size, CGSize(width: CGFloat(width), height: 40))
        XCTAssertEqual(label.inlinePaint?.fragments.map(\.line), [0, 1])
        XCTAssertEqual(label.rawText, "Mina Kim")
        let overlay = try XCTUnwrap(label.overflowTextView, "nothing draws outside a box \(width) wide")
        let widest = label.inlinePaint?.fragments.map(\.rect.maxX).max() ?? 0
        XCTAssertGreaterThan(widest, 20)
        XCTAssertGreaterThanOrEqual(overlay.frame.maxX, widest)
      }
    }
  }

  func testABoxThatClipsShowsNothingOutside() throws {
    try withText(width: 0, css: "overflow: hidden;") { label in
      XCTAssertTrue(label.clipsToBounds)
      XCTAssertNil(label.overflowTextView)
    }
  }

  /// The control: a text that fits stays with the label and gets no picture of its own.
  func testATextThatFitsKeepsTheLabel() throws {
    try withText(width: 120, css: "height: 40px;") { label in XCTAssertNil(label.inlinePaint) }
  }

  func testOnlyAPieceThatSticksOutNeedsRoom() {
    let pieces = [CGRect(x: 0, y: 0, width: 100.4, height: 20), CGRect(x: 0, y: 20, width: 60, height: 20)]
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: pieces, width: 100) == (0, 0))
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: pieces, width: 30) == (0, 71))
    let fromTheRight = [CGRect(x: -24.2, y: 0, width: 24.2, height: 20)]
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: fromTheRight, width: 0) == (25, 0))
  }

  /// A line has at least one character, and never half of one.
  func testALineWithoutWidthHasOneCharacter() {
    let text = "a👍🏽b" as NSString
    let typesetter = CTTypesetterCreateWithAttributedString(NSAttributedString(string: text as String))
    var ends: [Int] = []
    var start = 0
    while start < text.length {
      start += BakeTextLayoutLogic.lineLength(typesetter, of: text, from: start, width: 0)
      ends.append(start)
    }
    XCTAssertEqual(ends, [1, 5, 6])
  }
}
#endif
