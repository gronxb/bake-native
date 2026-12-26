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
    let tf = BakeTextInput()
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
    let ta = BakeTextArea()
    let ptr = Unmanaged.passUnretained(ta).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, 240, 80)
    sendStyle(cb, ptr)
    ta.layoutIfNeeded()

    XCTAssertEqual(ta.font?.pointSize, 14)
    XCTAssertEqual(ta.textContainerInset, UIEdgeInsets(top: 5, left: 13, bottom: 5, right: 13))
    XCTAssertEqual(ta.textContainer.lineFragmentPadding, 0, "Chromium starts the line at the content box's edge")
    XCTAssertEqual(caretX(ta, at: ta.beginningOfDocument), 13, accuracy: 1.0)
  }

  /// The lines of a textarea are its CSS line-height apart, as in Chromium: the app's value, typed
  /// text and the placeholder. `line-height: normal` (0) keeps the font's own.
  func testATextareaDrawsItsLinesAtItsLineHeight() throws {
    func area(lineHeight: Float) -> BakeTextArea {
      let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 240, height: 200))
      var meta = bake_text_meta()
      meta.argb = 0xFF11_2233
      meta.font_size = 12
      meta.weight = 400
      meta.line_height = lineHeight
      area.applyTextStyle(meta)
      area.applyControl(value: "", disabled: false, placeholderText: "a\nb\nc")
      return area
    }
    func lineTops(_ area: BakeTextArea) throws -> [CGFloat] {
      area.layoutIfNeeded()
      return try [0, 2, 4].map { offset in
        area.caretRect(for: try XCTUnwrap(area.position(from: area.beginningOfDocument, offset: offset))).midY
      }
    }

    let normal = area(lineHeight: 0)
    normal.applyControl(value: "a\nb\nc", disabled: false)
    let own = try XCTUnwrap(normal.font).lineHeight
    let normalTops = try lineTops(normal)
    XCTAssertEqual(normalTops[1] - normalTops[0], own, accuracy: 0.5)

    for lineHeight: CGFloat in [19, 32] {
      let area = area(lineHeight: Float(lineHeight))
      area.layoutIfNeeded()
      let placeholder = try XCTUnwrap(area.subviews.compactMap { $0 as? UILabel }.first { $0.text == "a\nb\nc" })
      XCTAssertEqual(placeholder.frame.height, lineHeight * 3, accuracy: 0.5, "placeholder at \(lineHeight)")

      // The app's value, a new value, and a letter the user types.
      for value in ["a\nb\nc", "d\ne\nf"] {
        area.applyControl(value: value, disabled: false)
        let tops = try lineTops(area)
        XCTAssertEqual(tops[1] - tops[0], lineHeight, accuracy: 0.5, "\(value) at \(lineHeight)")
        XCTAssertEqual(tops[2] - tops[1], lineHeight, accuracy: 0.5, "\(value) at \(lineHeight)")
      }
      area.selectedTextRange = area.textRange(from: area.endOfDocument, to: area.endOfDocument)
      area.insertText("\ng")
      area.layoutIfNeeded()
      let end = area.caretRect(for: area.endOfDocument).midY
      XCTAssertEqual(end - (try lineTops(area))[0], lineHeight * 3, accuracy: 0.5, "a typed line at \(lineHeight)")
    }
  }

  /// A line height gives the placeholder an attributed text. A color that comes later must reach that text and
  /// leave its lines alone, also when the placeholder changes after it.
  func testAPlaceholderWithALineHeightTakesANewColor() throws {
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 240, height: 200))
    var meta = bake_text_meta()
    meta.argb = 0xFF11_2233
    meta.font_size = 12
    meta.weight = 400
    meta.line_height = 19
    area.applyPlaceholderColor(0xFF75_7575)
    area.applyTextStyle(meta)
    area.applyControl(value: "", disabled: false, placeholderText: "a\nb")
    let label = try XCTUnwrap(area.subviews.compactMap { $0 as? UILabel }.first { $0.text == "a\nb" })

    func check(_ argb: UInt32, _ step: String) throws {
      let drawn = try XCTUnwrap(label.attributedText).attributes(at: 0, effectiveRange: nil)
      XCTAssertEqual(drawn[.foregroundColor] as? UIColor, bakeColor(argb), step)
      XCTAssertEqual((drawn[.paragraphStyle] as? NSParagraphStyle)?.minimumLineHeight, 19, step)
      area.setNeedsLayout()
      area.layoutIfNeeded()
      XCTAssertEqual(label.frame.height, 38, accuracy: 0.5, step)
    }
    try check(0xFF75_7575, "the first color")
    area.applyPlaceholderColor(0x8033_6699)
    try check(0x8033_6699, "a new color")
    area.applyControl(value: "", disabled: false, placeholderText: "c\nd")
    try check(0x8033_6699, "a new placeholder")
  }

  /// A new style while a syllable is open must not end the composition. The lines take it when the user commits.
  func testAStyleChangeKeepsAnOpenSyllableAndItsLinesFollowAtTheCommit() throws {
    let ends: [(String, (BakeTextArea) -> Void)] = [
      ("unmark", { $0.unmarkText() }),
      ("insert", { $0.insertText("한") }),
    ]
    for (name, end) in ends {
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 240, height: 200))
      let area = BakeTextArea(frame: window.bounds)
      window.rootViewController = UIViewController()
      window.makeKeyAndVisible()
      try XCTUnwrap(window.rootViewController?.view).addSubview(area)
      defer {
        area.resignFirstResponder()
        window.isHidden = true
      }
      var meta = bake_text_meta()
      meta.argb = 0xFF11_2233
      meta.font_size = 12
      meta.weight = 400
      meta.line_height = 19
      area.applyTextStyle(meta)
      area.applyControl(value: "a\nb\n", disabled: false)
      XCTAssertTrue(area.becomeFirstResponder(), name)
      area.selectedTextRange = area.textRange(from: area.endOfDocument, to: area.endOfDocument)
      area.setMarkedText("하", selectedRange: NSRange(location: 1, length: 0))

      func lineHeights() -> [CGFloat] {
        (0..<area.textStorage.length).map { at in
          let style = area.textStorage.attribute(.paragraphStyle, at: at, effectiveRange: nil) as? NSParagraphStyle
          return style?.minimumLineHeight ?? 0
        }
      }
      func checkSyllable(_ syllable: String, _ step: String) throws {
        let marked = try XCTUnwrap(area.markedTextRange, "\(name): \(step) ended the composition")
        XCTAssertEqual(area.text(in: marked), syllable, "\(name): \(step)")
        XCTAssertEqual(area.text, "a\nb\n" + syllable, "\(name): \(step)")
        XCTAssertFalse(lineHeights().contains(32), "\(name): \(step): the storage waits for the commit")
      }
      meta.argb = 0xFFFF_0000
      area.applyTextStyle(meta)
      try checkSyllable("하", "a new color")
      meta.font_size = 14
      area.applyTextStyle(meta)
      try checkSyllable("하", "a new font size")
      meta.line_height = 32
      area.applyTextStyle(meta)
      try checkSyllable("하", "a new line height")
      area.setMarkedText("한", selectedRange: NSRange(location: 1, length: 0))
      try checkSyllable("한", "the next key")

      end(area)
      XCTAssertNil(area.markedTextRange, name)
      XCTAssertEqual(area.text, "a\nb\n한", name)
      XCTAssertEqual(lineHeights(), Array(repeating: 32, count: 5), name)
      area.layoutIfNeeded()
      let tops = try [0, 2, 4].map { offset in
        area.caretRect(for: try XCTUnwrap(area.position(from: area.beginningOfDocument, offset: offset))).midY
      }
      XCTAssertEqual(tops[1] - tops[0], 32, accuracy: 0.5, name)
      XCTAssertEqual(tops[2] - tops[1], 32, accuracy: 0.5, name)
    }
  }
}
#endif
