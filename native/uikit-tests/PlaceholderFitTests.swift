#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A placeholder that is wider than its field keeps its font size and is cut at the content box, as in Chromium 159: at
/// `font-size: 31.0588px` a text 251.9px wide in a box 234.9px wide is drawn at 31.0588px. The part that a narrow field
/// shows is therefore the start of what a wide field shows, pixel by pixel.
///
/// UIKit itself ends the text with "…" (seen in pictures of iOS 26.4.1 and 27.2). With an accessibility text size it
/// draws all of the text smaller instead (seen on iOS 26.4.1, `AccessibilityL`).
/// The label in which UIKit draws had, on iOS 27.2, `adjustsFontSizeToFitWidth` false and a `minimumScaleFactor` of 1.0
/// at 14 points, 0.875 at 16 and 0.4507579 at 31.0588, in boxes 174 and 374 points wide. No other size was measured.
@MainActor
final class PlaceholderFitTests: XCTestCase {
  private static let height: CGFloat = 60, inset: CGFloat = 13, wide: CGFloat = 400
  /// The scale of the screen: at another one the layers of UIKit are resampled, and equal texts get unequal pixels.
  private static let scale = Int(UIScreen.main.scale)
  private nonisolated static let latin = "name@acme.dev", hebrew = "שלום עולם שלום"

  private struct Look: Equatable {
    var text = PlaceholderFitTests.latin
    var size: Float = 31.0588
    var argb: UInt32 = 0xFF00_0000
    var rtl = false
    /// `text-align`: 0 start, 1 center, 2 right.
    var align: UInt8 = 0
    /// The text size setting of the system, one of the accessibility sizes. The font size stays as it is.
    var accessibilitySize = false
  }

  private struct Picture: Equatable, CustomStringConvertible {
    /// One array of pixels for each column.
    var columns: [[UInt32]]

    var ink: [Int] { columns.indices.filter { columns[$0].contains { $0 != 0xFFFF_FFFF } } }

    /// Short: a failure prints both pictures.
    var description: String { "ink \(ink.first ?? -1)...\(ink.last ?? -1) of \(columns.count) columns" }
  }

  private func show(_ look: Look, on field: BakeTextInput) {
    var meta = bake_text_meta()
    meta.argb = 0xFF00_00FF
    meta.font_size = look.size
    meta.weight = 400
    meta.max_lines = 1
    meta.direction = look.rtl ? 1 : 0
    meta.text_align = look.align
    meta.inset_left = Float(Self.inset)
    meta.inset_right = Float(Self.inset)
    field.applyTextStyle(meta)
    field.applyPlaceholderColor(look.argb)
    field.applyControl(value: "", disabled: false, placeholderText: look.text)
  }

  private func field(_ look: Look, width: CGFloat, height: CGFloat = PlaceholderFitTests.height) -> BakeTextInput {
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: width, height: height))
    show(look, on: field)
    return field
  }

  /// The pixels of a field in a window, over white.
  private func picture(_ field: UIView, accessibilitySize: Bool = false) throws -> Picture {
    let window = UIWindow(frame: field.bounds)
    if accessibilitySize {
      guard #available(iOS 17.0, *) else { throw XCTSkip("the text size of one window needs iOS 17") }
      window.traitOverrides.preferredContentSizeCategory = .accessibilityLarge
    }
    window.backgroundColor = .white
    window.addSubview(field)
    window.isHidden = false
    defer {
      field.removeFromSuperview()
      window.isHidden = true
    }
    return try picture(in: window)
  }

  private func picture(in window: UIWindow) throws -> Picture {
    window.layoutIfNeeded()
    let width = Int(window.bounds.width) * Self.scale, height = Int(window.bounds.height) * Self.scale
    var pixels = [UInt32](repeating: 0, count: width * height)
    try pixels.withUnsafeMutableBytes { bytes in
      let context = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ))
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: CGFloat(Self.scale), y: -CGFloat(Self.scale))
      window.layer.render(in: context)
    }
    return Picture(columns: (0..<width).map { x in (0..<height).map { pixels[$0 * width + x] } })
  }

  /// The width of the text by itself, whole points.
  private func textWidth(_ look: Look) -> CGFloat {
    let font = BakeRootFonts.unopened.font(size: CGFloat(look.size), weight: 400, italic: false)
    return NSAttributedString(string: look.text, attributes: [.font: font]).size().width.rounded(.up)
  }

  /// Compares a field whose content box has `part` of the width of the text with the wide one, which shows the text
  /// from its start.
  private func assertCut(_ look: Look, part: CGFloat, line: UInt = #line) throws {
    let box = (textWidth(look) * part).rounded(.down)
    let narrow = try picture(field(look, width: box + 2 * Self.inset), accessibilitySize: look.accessibilitySize)
    var start = look
    start.align = 0
    let whole = try picture(field(start, width: Self.wide), accessibilitySize: look.accessibilitySize)
    let inset = Int(Self.inset) * Self.scale, shown = Int(box) * Self.scale
    let first = look.rtl ? whole.columns.count - inset - shown : inset
    let what = "\(look.text) at \(look.size), align \(look.align), in \(part) of its width, \(narrow) and \(whole)"
    XCTAssertFalse(whole.ink.isEmpty, "SETUP: \(what)", line: line)
    let same = (0..<shown).filter { narrow.columns[inset + $0] == whole.columns[first + $0] }.count
    XCTAssertEqual(same, shown, "\(what): columns as in the wide field", line: line)
    let outside = narrow.ink.filter { $0 < inset || $0 >= inset + shown }
    XCTAssertEqual(outside, [], "\(what): ink beside the content box", line: line)
  }

  func testAPlaceholderThatIsTooWideKeepsItsSizeAndIsCut() throws {
    // 0.93 is the field of the measured cell.
    for part in [0.93, 0.5] { try assertCut(Look(), part: part) }
  }

  func testARightToLeftPlaceholderIsCutAtItsLeft() throws {
    for part in [0.93, 0.5] { try assertCut(Look(text: Self.hebrew, rtl: true), part: part) }
  }

  /// CSS Text 3, 6.1: a line that is too long for its box is aligned to its start, whatever `text-align` says.
  func testATooWidePlaceholderShowsItsStartInEveryAlignment() throws {
    for align: UInt8 in [1, 2] {
      try assertCut(Look(align: align), part: 0.93)
      try assertCut(Look(text: Self.hebrew, rtl: true, align: align), part: 0.93)
    }
  }

  /// With such a setting UIKit makes the text smaller to fit all of it.
  func testAnAccessibilityTextSizeDoesNotMakeThePlaceholderSmaller() throws {
    for part in [0.93, 0.5] { try assertCut(Look(accessibilitySize: true), part: part) }
    try assertCut(Look(text: Self.hebrew, rtl: true, accessibilitySize: true), part: 0.93)
    try assertCut(Look(accessibilitySize: true), part: 1.1)
  }

  /// A field that is lower than the line of its placeholder shows the middle rows of a high one, in every alignment.
  /// With an accessibility text size UIKit makes the text smaller here too, although it is not too wide.
  func testALowFieldDoesNotMakeThePlaceholderSmaller() throws {
    let low: CGFloat = 30, above = Int((Self.height - low) / 2) * Self.scale
    let starts = [Look(), Look(align: 1), Look(align: 2), Look(text: Self.hebrew, rtl: true)]
    for start in starts {
      for accessibilitySize in [false, true] {
        var look = start
        look.accessibilitySize = accessibilitySize
        let shown = try picture(field(look, width: Self.wide, height: low), accessibilitySize: accessibilitySize)
        let high = try picture(field(look, width: Self.wide), accessibilitySize: accessibilitySize)
        let middle = Picture(columns: high.columns.map { Array($0.dropFirst(above).dropLast(above)) })
        XCTAssertFalse(middle.ink.isEmpty, "SETUP: \(look)")
        XCTAssertEqual(shown, middle, "\(look): the middle rows of a high field")
      }
    }
  }

  /// The start side comes from the `direction` of the field, not from the letters of the text.
  func testALowFieldStartsRightToLeftTextAtItsOwnStart() throws {
    let look = Look(text: Self.hebrew)
    let ink = try picture(field(look, width: Self.wide, height: 30)).ink
    // The first letter has a few pixels of its own space beside it.
    let first = try XCTUnwrap(ink.first), start = Int(Self.inset) * Self.scale
    XCTAssertTrue((start..<start + 4 * Self.scale).contains(first), "\(look): ink from \(first), box from \(start)")
  }

  /// The control: a text that fits is the same in both fields.
  func testAPlaceholderThatFitsIsDrawnAsBefore() throws {
    for look in [Look(), Look(size: 16), Look(text: Self.hebrew, rtl: true)] { try assertCut(look, part: 1.1) }
  }

  /// Another size, color or text draws the placeholder again, and VoiceOver still names the field by it.
  func testAChangedPlaceholderIsDrawnAgain() throws {
    let changed = field(Look(), width: Self.wide)
    var last = try picture(changed)
    for look in [Look(size: 20), Look(size: 20, argb: 0xFFFF_0000), Look(text: "other", size: 20, argb: 0xFFFF_0000)] {
      show(look, on: changed)
      let now = try picture(changed)
      XCTAssertNotEqual(now, last, "\(look): drawn again")
      XCTAssertEqual(now, try picture(field(look, width: Self.wide)), "\(look): as in a new field")
      XCTAssertEqual(changed.accessibilityLabel, look.text)
      last = now
    }
  }

  /// With `text-align: right` written out, UIKit hears nothing of another `direction`. The field stays in its window:
  /// a move to another one could draw it again by itself.
  func testAChangedDirectionAloneMovesTheCut() throws {
    let before = Look(align: 2), after = Look(rtl: true, align: 2)
    let width = (textWidth(before) * 0.5).rounded(.down) + 2 * Self.inset
    let changed = field(before, width: width)
    let window = UIWindow(frame: changed.bounds)
    window.backgroundColor = .white
    window.addSubview(changed)
    window.isHidden = false
    defer { window.isHidden = true }
    let first = try picture(in: window)
    show(after, on: changed)
    let now = try picture(in: window)
    XCTAssertNotEqual(now, first, "drawn again")
    XCTAssertEqual(now, try picture(field(after, width: width)), "as in a new field")
  }
}
#endif
