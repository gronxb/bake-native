#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// A field in a row that moves to another parent keeps the composition of its input method (#550).
@MainActor final class KeyedMoveCompositionTests: XCTestCase {
  private func move(_ field: UIView & UITextInput, remove: Bool = false) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let host = BakeUIKitHost(), page = try XCTUnwrap(window.rootViewController?.view)
    let lists = [BakeView(frame: page.bounds), BakeView(frame: page.bounds)]
    lists.forEach(page.addSubview)
    let row = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    field.frame = row.bounds
    host.insertChild(parent: lists[0], child: row, index: 0)
    host.insertChild(parent: row, child: field, index: 0)
    XCTAssertTrue(field.becomeFirstResponder())
    field.insertText("abc")
    field.setMarkedText("하", selectedRange: NSRange(location: 1, length: 0))
    func text() -> String? {
      field.textRange(from: field.beginningOfDocument, to: field.endOfDocument).flatMap(field.text(in:))
    }
    func state() -> String {
      let marked = field.markedTextRange.flatMap(field.text(in:))
      let caret = field.selectedTextRange.map { field.offset(from: field.beginningOfDocument, to: $0.start) }
      return "first=\(field.isFirstResponder) text=\(text() ?? "nil") marked=\(marked ?? "nil") caret=\(caret ?? -1)"
    }
    let before = state()
    XCTAssertEqual(before, "first=true text=abc하 marked=하 caret=4")
    if remove { host.removeChild(parent: lists[0], child: row) }
    host.insertChild(parent: lists[1], child: row, index: 0)
    if remove { return }
    XCTAssertEqual(state(), before)
    host.insertChild(parent: lists[0], child: row, index: 0)
    XCTAssertEqual(state(), before)
    field.setMarkedText("한", selectedRange: NSRange(location: 1, length: 0))
    field.unmarkText()
    XCTAssertEqual(text(), "abc한")
  }

  func testAFieldKeepsItsComposition() throws { try move(BakeTextInput(frame: .zero)) }

  func testATextAreaKeepsItsComposition() throws { try move(BakeTextArea(frame: .zero)) }

  /// Calibration: a removal ends the focus, and with it the composition.
  func testARemovalEndsIt() throws {
    let field = BakeTextInput(frame: .zero)
    try move(field, remove: true)
    XCTAssertFalse(field.isFirstResponder)
  }
}
#endif
