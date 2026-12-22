#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// Prototype C draws the lines that measurement chose. A label without them breaks its text again
/// at the snapped width, which is the fault of #514.
final class Prepared514Tests: XCTestCase {
  @MainActor private func label(in view: UIView) -> BakeText? {
    if let found = view as? BakeText { return found }
    for child in view.subviews {
      if let found = label(in: child) { return found }
    }
    return nil
  }

  private func lengths(_ lines: [CTLine]?) -> [Int] {
    (lines ?? []).map { CTLineGetStringRange($0).length }
  }

  /// Every position has its own document, so this is always the first commit of the label.
  @MainActor func testFirstCommitHasTheMeasuredLinesAtEveryPosition() throws {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let scale = window.screen.scale
    var size: CGFloat = 16
    var advance: CGFloat = 0
    for i in 0..<64 {
      size = 16 + CGFloat(i) / 32
      let value = NSAttributedString(
        string: "after a forced break", attributes: [.font: bakeFont(size: size, weight: 400)])
      advance = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(value), nil, nil, nil)) * scale
      if (0.4...0.8).contains(advance - floor(advance)) { break }
    }
    XCTAssertTrue((0.4...0.8).contains(advance - floor(advance)))
    let width = ceil(advance * 64) / (64 * scale)

    var shrank = false, grew = false
    for i in 0...15 {
      let source = """
      (function () {
        var n = __bn, host = n.create(0), label = n.create(1);
        n.style(host, 3, 310, 0);
        n.style(host, 4, 96, 0);
        n.style(label, 3, \(Double(width)), 0);
        n.style(label, 33, \(Double(CGFloat(i) / (16 * scale))), 0);
        n.style(label, 96, \(Double(size)), 0);
        n.style(label, 99, 24, 0);
        n.style(label, 104, 3, 0);
        n.text(label, "wraps\\nafter a forced break");
        n.insert(host, label, null);
        n.insert(n.root(), host, null);
        n.commit();
      })();
      """
      // Lines of an earlier position must not help this one.
      BakePreparedText.shared.reset()
      let root = BakeNativeRootView(frame: box)
      vc.view.addSubview(root)
      defer { root.destroy(); root.removeFromSuperview() }
      root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
      root.layoutIfNeeded()
      let text = try XCTUnwrap(label(in: root))
      shrank = shrank || text.bounds.width * scale < advance
      grew = grew || text.bounds.width * scale > advance
      XCTAssertEqual(text.bounds.height, 48, accuracy: 1 / scale, "x=\(i)")
      XCTAssertEqual(lengths(text.preparedLines), [5, 20], "x=\(i) width=\(text.bounds.width)")
    }
    XCTAssertTrue(shrank && grew, "the box must be narrower and wider than the text")
  }

  @MainActor private func wrappedLabel() throws -> BakeText {
    BakePreparedText.shared.reset()
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 70, height: 48))
    var meta = bake_text_meta()
    meta.argb = 0xff00_0000
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 15.5
    label.applyText("one two three four", meta: meta)
    label.acceptPreparedText(width: 70)
    XCTAssertGreaterThan(try XCTUnwrap(label.preparedLines).count, 1)
    return label
  }

  /// A snapped height can cross the limit between one line and several. The label then applies its
  /// own text again, and the core does not send it a second time.
  @MainActor func testANewLineHeightModeKeepsTheMeasuredLines() throws {
    let label = try wrappedLabel()
    let before = lengths(label.preparedLines)
    XCTAssertNotNil(label.lastAttributedAttrs?[.paragraphStyle], "starts with a line height")
    label.applyFrame(CGRect(x: 0, y: 0, width: 70, height: 30))
    XCTAssertNil(label.lastAttributedAttrs?[.paragraphStyle], "the frame must change the mode")
    XCTAssertEqual(lengths(label.preparedLines), before)
  }

  /// The font family arrives after the commit that sent the text.
  @MainActor func testAFontAfterTheTextReplacesTheMeasuredLines() throws {
    let label = try wrappedLabel()
    label.applyTextExtras(fontFamilyCSV: "Courier New", fontSynthesis: bakeFontSynthesisAll, textShadowSpec: "")
    XCTAssertEqual(label.resolvedFontFamily, "Courier New", "the family must be installed")
    let lines = try XCTUnwrap(label.preparedLines)
    XCTAssertFalse(lines.isEmpty)
    for line in lines {
      for run in (CTLineGetGlyphRuns(line) as? [CTRun]) ?? [] {
        let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String] as! CTFont
        XCTAssertEqual(CTFontCopyFamilyName(font) as String, "Courier New")
      }
    }
  }

  private static let phrase = "after a forced break"

  /// A 48 pt high label whose box lost part of a device pixel to snapping. `width` is the content
  /// width that the core measured with.
  @MainActor private func snappedLabel(
    _ text: String, tracking: Float = 0, maxLines: UInt8 = 0
  ) throws -> (label: BakeText, width: Float) {
    BakePreparedText.shared.reset()
    let label = BakeText(frame: .zero)
    let scale = CGFloat(label.textScale)
    for i in 0..<64 {
      let size = 16 + CGFloat(i) / 32
      var attrs: [NSAttributedString.Key: Any] = [.font: bakeFont(size: size, weight: 400)]
      if tracking != 0 { attrs[.tracking] = CGFloat(tracking) }
      let line = CTLineCreateWithAttributedString(NSAttributedString(string: Self.phrase, attributes: attrs))
      let advance = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) * scale
      guard (0.4...0.8).contains(advance - floor(advance)) else { continue }
      label.applyFrame(CGRect(x: 0, y: 0, width: floor(advance) / scale, height: 48))
      var meta = bake_text_meta()
      meta.argb = 0xff00_0000
      meta.font_size = Float(size)
      meta.weight = 400
      meta.line_height = 24
      meta.letter_spacing = tracking
      meta.max_lines = maxLines
      meta.text_overflow = maxLines > 0 ? 1 : 0
      label.applyText(text, meta: meta)
      return (label, Float(ceil(advance * 64) / (64 * scale)))
    }
    let none: (label: BakeText, width: Float)? = nil
    return try XCTUnwrap(none, "no size has a fractional advance")
  }

  /// True when the second line has ink where only the last word can be.
  @MainActor private func drawsTheLastWord(_ label: BakeText) throws -> Bool {
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(label.textScale)
    format.opaque = false
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { r in
      label.draw(label.bounds)
      if let o = label.overflowTextView { r.cgContext.translateBy(x: o.frame.minX, y: o.frame.minY); o.draw(o.bounds) }
    }
    let cg = try XCTUnwrap(image.cgImage)
    let w = cg.width, h = cg.height
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    for y in (h / 2)..<h {
      for x in (w * 7 / 8)..<w where gray[y * w + x] < 160 { return true }
    }
    return false
  }

  /// No width and no lines arrive.
  @MainActor func testTextWithoutMeasuredLinesKeepsItsLastWord() throws {
    let (label, _) = try snappedLabel("wraps\n" + Self.phrase)
    XCTAssertNil(label.preparedLines)
    XCTAssertTrue(try drawsTheLastWord(label))
  }

  /// The label draws once before its lines arrive, and measurement left nothing to pick.
  @MainActor func testTextWithLateMeasuredLinesKeepsItsLastWord() throws {
    let (label, width) = try snappedLabel("wraps\n" + Self.phrase)
    XCTAssertTrue(try drawsTheLastWord(label), "before the lines")
    label.acceptPreparedText(width: width)
    XCTAssertEqual(lengths(label.preparedLines), [5, 20])
    XCTAssertTrue(try drawsTheLastWord(label), "after the lines")
  }

  /// Letter spacing never has measured lines, only the width. The space after the last letter gives
  /// the word room, so a wide spacing would hide the fault. Wider spacing belongs to #611.
  @MainActor func testSpacedTextKeepsItsLastWord() throws {
    let (label, width) = try snappedLabel("wraps\n" + Self.phrase, tracking: 0.02)
    label.acceptPreparedText(width: width)
    XCTAssertNil(label.preparedLines)
    XCTAssertTrue(try drawsTheLastWord(label))
  }

  /// Two full lines fit a limit of two. An earlier first break would end the text in "…".
  @MainActor func testTextWithALineLimitKeepsItsLastWord() throws {
    let (label, width) = try snappedLabel(Self.phrase + " " + Self.phrase, maxLines: 2)
    label.acceptPreparedText(width: width)
    XCTAssertNil(label.preparedLines)
    XCTAssertNil(label.clampedPrefix)
    XCTAssertTrue(try drawsTheLastWord(label))
  }
}
#endif
