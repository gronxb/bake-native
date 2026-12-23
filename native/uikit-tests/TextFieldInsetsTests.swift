#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// A text field draws its text and caret where Chromium does: inside its content box, after the
/// border and the padding, at the text start, in the field's font and color. The core sends the
/// field's text style and content-box insets with set_text (native/rust/crates/bake-core/tests/
/// text_field.rs); the host's UITextField / UITextView lay their text out in that box.
@MainActor
final class TextFieldInsetsTests: XCTestCase {
  /// shadcn's Input at 14px: `h-9 border px-3 py-1` → insets 5 / 13 / 5 / 13.
  private func sendStyle(_ cb: BakeCHostVTable, _ ptr: UnsafeMutableRawPointer, left: Float = 13) {
    var meta = BakeResolvedTextRun()
    var runs = BakeResolvedTextRuns()
    meta.argb = 0xFFFF_0000
    meta.font_size = 14
    meta.weight = 500
    runs.max_lines = 1
    runs.insets.0 = 5
    runs.insets.1 = 13
    runs.insets.2 = 5
    runs.insets.3 = left
    withUnsafePointer(to: &meta) { m in
      runs.runs_ptr = m
      runs.runs_len = 1
      cb.set_text?(cb.ctx, ptr, &runs)
    }
  }

  /// The caret's left edge in the field's own coordinates (caretRect is in the text input view's).
  private func caretX(_ input: UITextInput & UIView, at position: UITextPosition) -> CGFloat {
    (input.textInputView ?? input).convert(input.caretRect(for: position), to: input).minX
  }

  func testTransparentEntryHidesTheSystemCaretUntilTextIsVisible() {
    let field = BakeTextInput()
    var meta = bake_text_meta()
    meta.font_size = 14
    field.applyTextStyle(meta)
    XCTAssertEqual(field.tintColor.cgColor.alpha, 0)
    meta.argb = 0xff112233
    field.applyTextStyle(meta)
    XCTAssertGreaterThan(field.tintColor.cgColor.alpha, 0)
  }

  func testAnInputDrawsItsTextAndCaretInItsContentBox() throws {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let tf = host.adoptForTesting(BakeTextInput())
    let ptr = Unmanaged.passUnretained(tf).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, 240, 36)
    sendStyle(cb, ptr)
    tf.layoutIfNeeded()

    XCTAssertEqual(tf.font?.pointSize, 14)
    XCTAssertEqual(tf.textColor, UIColor(red: 1, green: 0, blue: 0, alpha: 1))
    let box = CGRect(x: 13, y: 5, width: 240 - 26, height: 26)
    XCTAssertEqual(tf.textRect(forBounds: tf.bounds), box)
    XCTAssertEqual(tf.editingRect(forBounds: tf.bounds), box)
    XCTAssertEqual(tf.placeholderRect(forBounds: tf.bounds), box)

    // An empty field's caret sits at the content box's start, as Chromium draws it.
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.addSubview(tf)
    window.makeKeyAndVisible()
    XCTAssertTrue(tf.becomeFirstResponder())
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    tf.layoutIfNeeded()
    XCTAssertEqual(caretX(tf, at: tf.beginningOfDocument), 13, accuracy: 1.0)

    // The padding changes: the text moves with it.
    sendStyle(cb, ptr, left: 25)
    tf.layoutIfNeeded()
    XCTAssertEqual(tf.textRect(forBounds: tf.bounds).minX, 25)
    tf.resignFirstResponder()
  }

  func testATextareaDrawsItsTextInItsContentBox() throws {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }
    let ta = host.adoptForTesting(BakeTextArea())
    let ptr = Unmanaged.passUnretained(ta).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, 240, 80)
    sendStyle(cb, ptr)
    ta.layoutIfNeeded()

    XCTAssertEqual(ta.font?.pointSize, 14)
    XCTAssertEqual(ta.textContainerInset, UIEdgeInsets(top: 5, left: 13, bottom: 5, right: 13))
    XCTAssertEqual(ta.textContainer.lineFragmentPadding, 0, "Chromium starts the line at the content box's edge")
    XCTAssertEqual(caretX(ta, at: ta.beginningOfDocument), 13, accuracy: 1.0)
  }
}
#endif
