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
  /// The label of `text` in a box `width` wide, in a root away from the window's corner. With `part`, the
  /// CSS of its last word, the text is a paragraph of two pieces. With `first`, the same label shows that text with
  /// that `style` before, in a commit of its own.
  private func withText(
    _ text: String = "Mina Kim", part: String? = nil, width: Double, css: String = "",
    font: String = "font-family: system-ui;", first: (text: String, style: String)? = nil, style: String = "",
    check: (BakeText) throws -> Void
  ) throws {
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
    bake_native_node_set_attr(node, "class", 5, "box", 3)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    func write(_ text: String, _ style: String) {
      bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
      bake_native_node_set_text(node, text, text.utf8.count)
    }
    if part == nil {
      write(first?.text ?? text, first?.style ?? style)
    } else {
      let cut = try XCTUnwrap(text.lastIndex(of: " ").map(text.index(after:)))
      for (piece, name) in [(String(text[..<cut]), "data-bake-text"), (String(text[cut...]), "class")] {
        let child = try XCTUnwrap(bake_native_node_create(doc, 1))
        let value = name == "class" ? "part" : "1"
        bake_native_node_set_attr(child, name, name.utf8.count, value, value.utf8.count)
        bake_native_node_set_text(child, piece, piece.utf8.count)
        bake_native_node_insert(node, child, nil)
      }
    }
    let sheet = """
      body { margin: 0 }
      .box {
        position: absolute; left: 100px; top: 20px; width: \(width)px; color: black;
        font-size: 16px; line-height: 20px; \(font) \(css)
      }
      .part { \(part ?? "") }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    root.commitForTesting(width: 240, height: 200)
    if first != nil {
      let before = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
      write(text, style)
      root.commitForTesting(width: 240, height: 200)
      XCTAssertTrue(before === bakeMountedView(try XCTUnwrap(bake_native_node_view(node))), "SETUP: the same label")
    }
    try check(try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText))
    let word = try XCTUnwrap(root.wordWidthsForTesting(like: "box", width: 240, height: 200))
    XCTAssertEqual(word.core, word.label, accuracy: word.pixel, "SETUP: the core and the label have one font, \(font) \(css)")
  }

  func testAWordThatDoesNotFitIsDrawnOutsideTheBox() throws {
    for width in [0.0, 10] {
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

  /// The core places the lines from the corner of the content box, so the padding moves what sticks out.
  func testAWordThatDoesNotFitBesideThePaddingIsDrawnOutsideTheBox() throws {
    try withText(width: 40, css: "box-sizing: border-box; padding-left: 30px;") { label in
      XCTAssertEqual(label.bounds.width, 40)
      let widest = try XCTUnwrap(label.inlinePaint).fragments.map(\.rect.maxX).max() ?? 0
      XCTAssertGreaterThan(widest, 20)
      let overlay = try XCTUnwrap(label.overflowTextView, "nothing draws outside the box")
      XCTAssertGreaterThanOrEqual(overlay.frame.maxX, 30 + widest)
    }
  }

  private struct Case {
    let name: String
    let css: String
    let text: String
    let lines: Int
  }

  /// Boxes narrower than one character, with this host's own measure. `narrow_text_tests.rs` and
  /// `NarrowTextMeasureDeviceTest.kt` have the same cases. The expected lines are the ones of Chromium 159.0.8154.6 at
  /// device scale 1 and 3 (`docs/design/narrow-text/widths.html`). The core places the lines unless a
  /// word may be cut (`anywhere`).
  func testNarrowLinesBreakAsInChromium() throws {
    let cases = [
      Case(name: "two words", css: "", text: "Mina Kim", lines: 2),
      Case(name: "Korean", css: "", text: "한국 사람", lines: 4),
      Case(name: "a long word", css: "", text: "extraordinary", lines: 1),
      Case(name: "a long word that may be cut", css: "overflow-wrap: anywhere;", text: "extraordinary", lines: 13),
      Case(name: "right to left", css: "direction: rtl;", text: "שלום עולם", lines: 2),
    ]
    for font in ["", "font-family: 'Times New Roman';"] {
      for item in cases {
        for width in [0, 0.3, 0.6] {
          let name = "\(item.name) at \(width), \(font)"
          try withText(item.text, width: width, css: item.css + font) { label in
            XCTAssertEqual(label.bounds.height, CGFloat(item.lines * 20), accuracy: 0.01, name)
            guard !item.css.contains("anywhere") else {
              XCTAssertNil(label.inlinePaint, name)
              return
            }
            let pieces = try XCTUnwrap(label.inlinePaint, name).fragments
            XCTAssertEqual(Set(pieces.map(\.line)).count, item.lines, name)
            let left = pieces.map(\.rect.minX).min() ?? 0, right = pieces.map(\.rect.maxX).max() ?? 0
            if item.css.contains("rtl") {
              XCTAssertLessThan(left, -8, name)
              XCTAssertLessThan(right, CGFloat(width) + 0.5, name)
            } else {
              XCTAssertEqual(left, 0, accuracy: 0.1, name)
              XCTAssertGreaterThan(right, 8, name)
            }
          }
        }
      }
    }
  }

  /// The core measures the word and cuts it, and the label draws its pieces: no second cut, and no part shaped alone.
  func testACutAddressIsShapedOnce() throws {
    let lines = BakeTextLines.shared
    for font in ["", "font-family: 'Times New Roman';"] {
      lines.clear()
      let before = lines.shapeCount
      let address = "R0001,degnapens.com/bagekapan/mesevezens/kadepaga"
      let css = "overflow: hidden; -webkit-line-clamp: 1; text-overflow: ellipsis;" + font
      try withText(address, width: 100, css: css) { label in
        XCTAssertEqual(lines.shapeCount - before, 1, font)
        let pieces = try XCTUnwrap(label.inlinePaint).fragments
        XCTAssertEqual(pieces.map(\.isEllipsis), [false, true])
        XCTAssertLessThanOrEqual(try XCTUnwrap(pieces.last).rect.maxX, 100.01)
        XCTAssertEqual(label.text, address)
        XCTAssertEqual(label.accessibilityLabel, address)
      }
    }
  }

  /// What the label shows on the screen: a view does not draw outside of its own bounds.
  private func picture(_ label: BakeText, _ area: CGRect) throws -> (_ x: CGFloat, _ y: CGFloat) -> Bool {
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(label.textScale)
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: area.size, format: format).image { renderer in
      let ctx = renderer.cgContext
      UIColor.white.setFill()
      renderer.fill(CGRect(origin: .zero, size: area.size))
      ctx.translateBy(x: -area.minX, y: -area.minY)
      if let overlay = label.overflowTextView {
        ctx.clip(to: overlay.frame)
        ctx.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
        overlay.draw(overlay.bounds)
      } else {
        ctx.clip(to: label.bounds)
        label.draw(label.bounds)
      }
    }
    let source = try XCTUnwrap(image.cgImage)
    let (width, height) = (source.width, source.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let copy = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    copy.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
    let pixels = bytes
    return { x, y in
      let column = Int(((x - area.minX) * format.scale).rounded(.down))
      let row = Int(((y - area.minY) * format.scale).rounded(.down))
      guard (0..<width).contains(column), (0..<height).contains(row) else { return false }
      return pixels[(row * width + column) * 4] < 128
    }
  }

  /// Under each piece from its left to its right edge, and not under the "…" (#442).
  private func checkUnderlines(
    _ text: String = "Mina Kim", width: Double, css: String = "", offset: CGFloat? = nil, pieces: Int
  ) throws {
    let lined = "text-decoration: underline;" + (offset.map { "text-underline-offset: \($0)px;" } ?? "") + css
    try withText(text, width: width, css: lined) { label in
      let placed = try XCTUnwrap(label.inlinePaint).fragments
      let words = placed.filter { !$0.isEllipsis && $0.rect.width > 6 }
      XCTAssertEqual(words.count, pieces, "SETUP: \(placed)")
      let ink = try picture(label, CGRect(x: 0, y: 0, width: 160, height: label.bounds.height + 20))
      for piece in placed where piece.isEllipsis || piece.rect.width > 6 {
        let line = BakeTextTypography.decorationLines(
          baselineY: CGFloat(piece.baseline), fontSize: 16, ascent: Double(piece.ascent), offset: offset,
          scale: label.textScale
        ).underline
        let y = (line.top + line.bottom) / 2
        let columns = Array(stride(from: piece.rect.minX + 1, to: piece.rect.maxX - 1, by: 0.5))
        let inked = columns.filter { ink($0, y) }.count
        XCTAssertGreaterThan(columns.count, 8, "SETUP")
        XCTAssertEqual(inked, piece.isEllipsis ? 0 : columns.count, "\(piece) at \(y)")
      }
    }
  }

  func testEachPlacedPieceHasItsUnderline() throws {
    try checkUnderlines(width: 0, pieces: 2)
    try checkUnderlines(width: 10, pieces: 2)
  }

  func testAPieceThatIsCutInsideAWordHasItsUnderline() throws {
    try checkUnderlines(
      "R0001,degnapens.com/bagekapan/mesevezens/kadepaga", width: 100,
      css: "overflow: hidden; -webkit-line-clamp: 1; text-overflow: ellipsis;", pieces: 1
    )
  }

  /// The underline of the last line starts below the box. The label has to make room for it.
  func testAnUnderlineBelowTheBoxOfPlacedPiecesIsDrawn() throws {
    try checkUnderlines(width: 0, offset: 8, pieces: 2)
  }

  /// The label cuts its text itself only while it has no pieces of the core.
  func testALabelCutsItsTextAgainWhenThePiecesAreGone() {
    let address = "R0001,degnapens.com/bagekapan/mesevezens/kadepaga"
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 20))
    var meta = bake_text_meta()
    meta.font_size = 16
    meta.weight = 400
    meta.max_lines = 1
    meta.text_overflow = 1
    meta.argb = 0xFF123456
    let pieces = [BakeInlineTextFragment(
      rect: CGRect(x: 0, y: 0, width: 80, height: 20), runIndex: 0, rtl: false, isEllipsis: false,
      baseline: 15, ascent: 15, descent: 5, utf16Start: 0, utf16End: 9, line: 0
    )]
    func show(_ pieces: [BakeInlineTextFragment]) {
      label.applyInlinePaint(boxes: [], fragments: pieces)
      label.applyText(address, meta: meta)
      label.layoutIfNeeded()
    }
    show([])
    let cut = label.text
    XCTAssertEqual(cut?.last, "…")
    for _ in 0..<2 {
      show(pieces)
      XCTAssertEqual(label.accessibilityLabel, address)
      // Another width while the core has the pieces.
      label.applyFrame(CGRect(x: 0, y: 0, width: 60, height: 20))
      label.applyFrame(CGRect(x: 0, y: 0, width: 100, height: 20))
      XCTAssertEqual(label.text, address)
      // The core takes its pieces back and sends no text.
      label.applyInlinePaint(boxes: [], fragments: [])
      label.layoutIfNeeded()
      XCTAssertEqual(label.text, cut)
      XCTAssertEqual(label.accessibilityLabel, address)
    }
  }

  func testABoxThatClipsShowsNothingOutside() throws {
    try withText(width: 0, css: "overflow: hidden;") { label in
      XCTAssertTrue(label.clipsToBounds)
      XCTAssertNil(label.overflowTextView)
    }
  }

  /// The lowest row with ink, in points below the top of `label`'s box: what UIKit draws, also outside the box.
  private func lowestInk(_ label: BakeText) throws -> CGFloat { try ink(label).bottom }

  /// The rows with ink, in points from the top of `label`'s box.
  private func ink(_ label: BakeText) throws -> (top: CGFloat, bottom: CGFloat) {
    let scale = 3
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = false
    label.layer.displayIfNeeded()
    label.overflowTextView?.layer.displayIfNeeded()
    let above: CGFloat = 20
    let area = CGRect(x: -20, y: -above, width: 200, height: 120)
    let image = UIGraphicsImageRenderer(bounds: area, format: format).image { label.layer.render(in: $0.cgContext) }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var alpha = [UInt8](repeating: 0, count: width * height)
    try alpha.withUnsafeMutableBytes { bytes in
      let ctx = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue
      ))
      ctx.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    let first = try XCTUnwrap(alpha.firstIndex { $0 > 127 }, "no ink")
    let last = try XCTUnwrap(alpha.lastIndex { $0 > 127 })
    let row = { (index: Int) in CGFloat(index / width) / CGFloat(scale) - above }
    return (row(first), row(last) + 1 / CGFloat(scale))
  }

  // Its line is less than half as high as its letters. The box has no height of its own: in a box of fixed width
  // and height the host breaks the text, and there are no pieces.
  private let price = "font-size: 29.12px; line-height: 14px; font-weight: 600; text-align: right;"

  /// A price in large text: one word, wider and taller than its box. Chromium draws it whole.
  func testAWordTallerThanItsBoxIsDrawnBelowTheBox() throws {
    var whole: CGFloat = 0
    try withText("$121.42", width: 96, css: price + "min-height: 60px;") { label in
      XCTAssertEqual(label.inlinePaint?.fragments.map(\.line), [0])
      whole = try lowestInk(label)
      XCTAssertGreaterThan(whole, 15, "the letters need more room than a line of 14 px below")
    }
    try withText("$121.42", width: 96, css: price) { label in
      XCTAssertEqual(label.bounds.size, CGSize(width: 96, height: 14))
      XCTAssertEqual(label.inlinePaint?.fragments.map(\.line), [0])
      XCTAssertEqual(try lowestInk(label), whole, accuracy: 0.34)
    }
    try withText("$121.42", width: 96, css: price + "overflow: hidden;") { label in
      XCTAssertLessThanOrEqual(try lowestInk(label), 14, "a box that clips shows nothing below it")
    }
  }

  /// The same price in an app without a `font-family`: the core and the label both take the initial font. The price is
  /// narrower in it, so it is one line of the label in this box, and a word that the core places in a narrower one.
  func testAPriceInTheInitialFontIsOneLine() throws {
    for (width, placed) in [(96.0, false), (90, true)] {
      var whole: CGFloat = 0
      try withText("$121.42", width: width, css: price + "min-height: 60px;", font: "") { label in
        XCTAssertEqual(label.inlinePaint?.fragments.map(\.line), placed ? [0] : nil, "\(width)")
        whole = try lowestInk(label)
        XCTAssertGreaterThan(whole, 15, "the letters need more room than a line of 14 px below, \(width)")
        XCTAssertLessThan(whole, 26, "no second line, \(width)")
      }
      try withText("$121.42", width: width, css: price, font: "") { label in
        XCTAssertEqual(label.bounds.size, CGSize(width: width, height: 14))
        XCTAssertEqual(try lowestInk(label), whole, accuracy: 0.34, "\(width)")
      }
    }
  }

  /// An ordinary heading of two lines, broken by the host, with a line less than half as high as its letters. The same
  /// heading with a padding of 20 px has all its ink inside the box, so it says where the ink belongs.
  func testAHeadingOfTwoLinesIsDrawnAboveAndBelowTheBox() throws {
    let heading = "font-size: 29.12px; line-height: 14px; font-weight: 600; box-sizing: content-box;"
    var whole: (top: CGFloat, bottom: CGFloat) = (0, 0)
    try withText("Big gap", width: 80, css: heading + "padding: 20px;") { label in
      XCTAssertNil(label.inlinePaint, "the host breaks this text")
      XCTAssertEqual(label.bounds.height, 68, accuracy: 0.01, "two lines and the padding")
      let rows = try ink(label)
      whole = (rows.top - 20, rows.bottom - 20)
      XCTAssertLessThan(whole.top, -1, "the letters of the first line begin above their line")
      XCTAssertGreaterThan(whole.bottom, 31, "the letters of the last line end below their line")
    }
    try withText("Big gap", width: 80, css: heading) { label in
      XCTAssertNil(label.inlinePaint)
      XCTAssertEqual(label.bounds.height, 28, accuracy: 0.01, "two lines")
      let rows = try ink(label)
      XCTAssertEqual(rows.top, whole.top, accuracy: 0.34)
      XCTAssertEqual(rows.bottom, whole.bottom, accuracy: 0.34)
    }
    try withText("Big gap", width: 80, css: heading + "overflow: hidden;") { label in
      let rows = try ink(label)
      XCTAssertGreaterThanOrEqual(rows.top, 0, "a box that clips shows nothing above it")
      XCTAssertLessThanOrEqual(rows.bottom, 28, "a box that clips shows nothing below it")
    }
  }

  /// Low lines and an underline below the letters: the room is the larger one of the two, not their sum. The host breaks
  /// the text in the wide box, and the core places its words in the narrow one.
  func testLowLinesWithAnUnderlineGetTheLargerRoom() throws {
    let heading = "font-size: 29.12px; line-height: 14px; font-weight: 600; box-sizing: content-box;"
    for width in [80.0, 10] {
      var letters: CGFloat = 0
      try withText("Big gap", width: width, css: heading) { label in
        letters = label.computeTextOverflowPadding().bottom
        XCTAssertGreaterThan(letters, 1, "SETUP: the letters need room, \(width)")
      }
      for offset in [1, 12] {
        let name = "\(width) px wide, underline \(offset) px below"
        let css = heading + "text-decoration: underline; text-underline-offset: \(offset)px;"
        var whole: CGFloat = 0
        // A padding of 40 px holds all of it, so this one says where the ink ends.
        try withText("Big gap", width: width, css: css + "padding: 40px;") { label in
          XCTAssertEqual(label.bounds.height, 108, accuracy: 0.01, name)
          whole = try ink(label).bottom - 40
        }
        try withText("Big gap", width: width, css: css) { label in
          XCTAssertEqual(label.inlinePaint == nil, width == 80, name)
          XCTAssertEqual(label.bounds.height, 28, accuracy: 0.01, name)
          XCTAssertEqual(try ink(label).bottom, whole, accuracy: 0.34, name)
          let room = label.computeTextOverflowPadding().bottom
          if offset == 1 {
            XCTAssertEqual(room, letters, "the letters end lower, \(name)")
          } else {
            XCTAssertGreaterThan(room, letters, "the underline ends lower, \(name)")
            XCTAssertLessThan(room, whole - 28 + 3, "no more than the underline needs, \(name)")
          }
        }
      }
    }
  }

  // A heading whose line is less than half as high as its letters. Each of its words is a line of its own at 80 px.
  private let lowHeading = "font-size: 29.12px; line-height: 14px; font-weight: 600; box-sizing: content-box;"

  /// The box is one line high and the host breaks its text into more: Chromium draws them all, below the box too. The
  /// same text in a box as high as its lines, with a padding that holds all the ink, says where the ink ends.
  func testLinesBelowABoxOfFixedHeightAreDrawn() throws {
    for (text, lines) in [("Big gap", 2), ("Big gap big", 3)] {
      for underline in ["", "text-decoration: underline; text-underline-offset: 12px;"] {
        let name = "\(lines) lines, \(underline)"
        var whole: CGFloat = 0
        try withText(text, width: 80, css: lowHeading + underline + "padding: 30px;") { label in
          XCTAssertEqual(label.bounds.height, CGFloat(lines * 14 + 60), accuracy: 0.01, "SETUP: \(name)")
          whole = try ink(label).bottom - 30
          XCTAssertGreaterThan(whole, CGFloat(lines * 14 + 3), "SETUP: the ink ends below the last line, \(name)")
        }
        // A new box, and one that held a single line before and gets no other size.
        for first in [nil, (text: "Big", style: "")] {
          try withText(text, width: 80, css: lowHeading + underline + "height: 14px;", first: first) { label in
            XCTAssertNil(label.inlinePaint, name)
            XCTAssertEqual(label.bounds.height, 14, accuracy: 0.01, name)
            XCTAssertEqual(try ink(label).bottom, whole, accuracy: 0.34, "\(name), before: \(first?.text ?? "nothing")")
          }
        }
      }
    }
  }

  /// The letters are higher than their lines, but this box is higher than its text and holds them all.
  func testLowLinesInsideAHighBoxGetNoSecondView() throws {
    try withText("Big gap", width: 80, css: lowHeading + "height: 56px; padding-top: 20px;") { label in
      XCTAssertEqual(label.bounds.height, 76, accuracy: 0.01, "SETUP: room for four lines")
      let rows = try ink(label)
      XCTAssertGreaterThan(rows.top, 0, "SETUP: the letters begin inside the box")
      XCTAssertLessThan(rows.bottom, 76, "SETUP: the letters end inside the box")
      XCTAssertNil(label.overflowTextView)
    }
  }

  /// A text without ink has nothing to draw outside its box. The same text in black is the control.
  func testATextWithoutInkGetsNoSecondView() throws {
    for (css, seen) in [("", true), ("visibility: hidden;", false), ("color: transparent;", false)] {
      try withText("Big gap", width: 80, css: lowHeading + css) { label in
        XCTAssertNil(label.inlinePaint, css)
        XCTAssertEqual(label.overflowTextView != nil, seen, css)
      }
    }
  }

  /// The box of one label clips and then does not, and the other way round. Nothing else changes, so the core does not
  /// send the text again. The letter spacing makes UIKit keep an attributed text for the label.
  func testAChangeOfOverflowOnTheSameLabelShowsAndHidesTheLetters() throws {
    let css = lowHeading + "letter-spacing: 1px;"
    var whole: (top: CGFloat, bottom: CGFloat) = (0, 0)
    try withText("Big gap", width: 80, css: css) { label in
      whole = try ink(label)
      XCTAssertLessThan(whole.top, -1, "SETUP: the letters begin above the box")
      XCTAssertGreaterThan(whole.bottom, 31, "SETUP: the letters end below the box")
    }
    let (visible, hidden) = ("overflow: visible;", "overflow: hidden;")
    try withText("Big gap", width: 80, css: css, first: ("Big gap", hidden), style: visible) { label in
      let rows = try ink(label)
      XCTAssertEqual(rows.top, whole.top, accuracy: 0.34)
      XCTAssertEqual(rows.bottom, whole.bottom, accuracy: 0.34)
    }
    try withText("Big gap", width: 80, css: css, first: ("Big gap", visible), style: hidden) { label in
      XCTAssertNil(label.overflowTextView)
      let rows = try ink(label)
      XCTAssertGreaterThanOrEqual(rows.top, 0)
      XCTAssertLessThanOrEqual(rows.bottom, 28)
    }
  }

  /// How many lines the host breaks the text into.
  private func brokenLines(_ label: BakeText) -> Int {
    let text = NSAttributedString(string: label.rawText, attributes: [.font: label.font as Any])
    let typesetter = BakeTextLines.shared.paragraph(text, scale: label.textScale).typesetter
    let width = Double(label.bounds.width - label.contentInsets.left - label.contentInsets.right) + 0.05
    var (start, lines) = (0, 0)
    while start < text.length {
      start += BakeTextLayoutLogic.lineLength(typesetter, of: text.string as NSString, from: start, width: width)
      lines += 1
    }
    return lines
  }

  /// Text whose letters fit their line gets no second view: body text, a heading and a text with a padding.
  func testAnOrdinaryTextOfTwoLinesGetsNoSecondView() throws {
    for css in [
      "line-height: normal;", "width: 140px; font-size: 14px; line-height: 20px;", "font-size: 16px; line-height: 24px;",
      "font-size: 24px; line-height: 32px;", "font-size: 30px; line-height: 36px;", "padding: 3px 5px;",
      // A box higher than its lines, by half a line and by less than one: it holds two lines and not three.
      "min-height: 50px;", "height: 50px;", "min-height: 58px;",
    ] {
      try withText("Paid on Friday, 12 December", width: 170, css: css) { label in
        XCTAssertNil(label.inlinePaint, css)
        // Not from the height of the box: some of these are higher than one line by themselves.
        XCTAssertGreaterThan(brokenLines(label), 1, "SETUP: more than one line, \(css)")
        XCTAssertNil(label.overflowTextView, css)
      }
    }
  }

  /// The second views that are really made for ordinary text of two lines in the font of the system: none. A
  /// text with an underline offset is the control: it always gets one, so the count can see a view.
  func testOrdinaryTextInTheSystemFontMakesNoSecondView() throws {
    let bold = "font-weight: 700;"
    let sizes = [(12, 16, ""), (14, 20, ""), (16, 24, ""), (18, 28, ""), (20, 28, ""), (14, 20, bold)]
    for text in ["Paid on Friday, 12 December", "금요일 12월 12일에 결제했습니다"] {
      for (size, line, css) in sizes {
        for (more, wanted) in [("", 0), ("text-decoration: underline; text-underline-offset: 12px;", 1)] {
          let name = "\(text) at \(size)/\(line) \(css) \(more)"
          let style = "font-size: \(size)px; line-height: \(line)px; \(css)\(more)"
          try withText(text, width: Double(size * 10), css: style) { label in
            XCTAssertEqual(label.bounds.height, CGFloat(line * 2), accuracy: 0.01, "SETUP: two lines, \(name)")
            let made = label.subviews.filter { $0 is BakeOverflowTextView }.count
            let room = label.computeTextOverflowPadding()
            XCTAssertEqual(made, wanted, "\(name): \(fonts(of: text, in: label)), \(room)")
          }
        }
      }
    }
  }

  /// The fonts that draw `text`, with their ascent and descent.
  private func fonts(of text: String, in label: BakeText) -> String {
    let base = label.font ?? UIFont.systemFont(ofSize: 0)
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: base]))
    let runs = CTLineGetGlyphRuns(line) as? [CTRun] ?? []
    let names = runs.map { run in
      let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String] as? UIFont ?? base
      return "\(font.fontName) \(CTFontGetAscent(font as CTFont))/\(CTFontGetDescent(font as CTFont))"
    }
    return Set(names).sorted().joined(separator: ", ")
  }

  /// The control: a text that fits stays with the label and gets no picture of its own.
  func testATextThatFitsKeepsTheLabel() throws {
    try withText(width: 120, css: "height: 40px;") { label in XCTAssertNil(label.inlinePaint) }
  }

  /// An ordinary paragraph gets no second view: with a line height of its font, no piece sticks out of its box.
  func testAParagraphOfTwoLinesKeepsTheLabel() throws {
    for part in ["color: red;", "color: red; padding-left: 2px;", "color: red; font-weight: 700;"] {
      let text = "Paid on Friday, 12 December"
      try withText(text, part: part, width: 170, css: "line-height: normal;") { label in
        XCTAssertEqual(label.rawText, text, part)
        XCTAssertEqual(label.bounds.height, 38, accuracy: 3, "two lines, \(part)")
        let pieces = label.inlinePaint?.fragments ?? []
        // The padding makes the core place the pieces, so this case looks at real ones.
        if part.contains("padding") { XCTAssertEqual(Set(pieces.map(\.line)), [0, 1], part) }
        let rows = BakeTextLayoutLogic.rowOverflow(
          of: pieces.map(\.rect), insetTop: label.contentInsets.top, height: label.bounds.height
        )
        XCTAssertTrue(rows == (0, 0), "\(part) \(rows)")
        XCTAssertNil(label.overflowTextView, part)
      }
    }
  }

  func testOnlyAPieceThatSticksOutNeedsRoom() {
    let pieces = [CGRect(x: 0, y: 0, width: 100.4, height: 20), CGRect(x: 0, y: 20, width: 60, height: 20)]
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: pieces, insetLeft: 0, width: 100) == (0, 0))
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: pieces, insetLeft: 0, width: 30) == (0, 71))
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: pieces, insetLeft: 30, width: 100) == (0, 31))
    let fromTheRight = [CGRect(x: -24.2, y: 0, width: 24.2, height: 20)]
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: fromTheRight, insetLeft: 0, width: 0) == (25, 0))
    XCTAssertTrue(BakeTextLayoutLogic.sideOverflow(of: fromTheRight, insetLeft: 10, width: 10) == (15, 0))
  }

  func testOnlyAPieceThatSticksOutNeedsRoomAboveOrBelow() {
    let pieces = [CGRect(x: 0, y: -0.4, width: 60, height: 20), CGRect(x: 0, y: 20, width: 60, height: 20)]
    XCTAssertTrue(BakeTextLayoutLogic.rowOverflow(of: pieces, insetTop: 0, height: 40) == (0, 0))
    XCTAssertTrue(BakeTextLayoutLogic.rowOverflow(of: pieces, insetTop: 0, height: 22) == (0, 19))
    let tight = [CGRect(x: 0, y: -3.2, width: 60, height: 24)]
    XCTAssertTrue(BakeTextLayoutLogic.rowOverflow(of: tight, insetTop: 0, height: 21) == (5, 0))
    // The pieces count from the content box: a padding above them moves them down.
    XCTAssertTrue(BakeTextLayoutLogic.rowOverflow(of: tight, insetTop: 10, height: 21) == (0, 11))
  }

  func testOnlyLinesLowerThanTheirLettersNeedRoomAboveOrBelow() {
    func room(lineHeight: Double, baseline: CGFloat, inset: CGFloat = 0, height: CGFloat) -> [CGFloat] {
      let rows = BakeTextLayoutLogic.rowOverflow(
        firstBaseline: inset + baseline, ascent: 15, descent: 5, lineHeight: lineHeight,
        contentHeight: height - 2 * inset, height: height
      )
      return [rows.top, rows.bottom]
    }
    XCTAssertEqual(room(lineHeight: 20, baseline: 15, height: 40), [0, 0])
    XCTAssertEqual(room(lineHeight: 30, baseline: 20, height: 90), [0, 0])
    // The box is a third of a point lower than its lines, as after rounding to device pixels.
    XCTAssertEqual(room(lineHeight: 20, baseline: 15, height: 39.67), [0, 0])
    // A box higher than its lines has room for the letters of the last one.
    for height in stride(from: CGFloat(20), through: 120, by: 1) {
      XCTAssertEqual(room(lineHeight: 20, baseline: 15, height: height), [0, 0], "\(height)")
    }
    // The letters of a line of 10 begin 5 above it and end 5 below it.
    XCTAssertEqual(room(lineHeight: 10, baseline: 10, height: 30), [6, 6])
    // Rounding makes a box of three lines lower: by a layout unit, or by a device pixel at scale 3 and 2. It holds three.
    for less in [1.0 / 64, 1.0 / 3, 0.5] {
      XCTAssertEqual(room(lineHeight: 10, baseline: 10, height: CGFloat(30 - less)), [6, 7], "\(less)")
    }
    XCTAssertEqual(room(lineHeight: 10, baseline: 10, inset: 3, height: 36), [3, 3])
    XCTAssertEqual(room(lineHeight: 10, baseline: 10, inset: 5, height: 40), [0, 0])
    XCTAssertEqual(room(lineHeight: 0, baseline: 5, height: 10), [11, 0])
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
