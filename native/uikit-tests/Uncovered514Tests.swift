#if canImport(UIKit)
import CoreText
import UIKit
import XCTest
@testable import BakeNativeKit

/// Shows which kinds of text still lose their last word to snapping (#514), through the real core.
/// Each kind has 16 fresh documents, one for each 1/16 device pixel of offset. `plain` calibrates
/// the check: variant B loses the word at some positions, C at none.
final class Uncovered514Tests: XCTestCase {
  private static let phrase = "after a forced break"

  @MainActor private func label(in view: UIView) -> BakeText? {
    if let found = view as? BakeText { return found }
    for child in view.subviews {
      if let found = label(in: child) { return found }
    }
    return nil
  }

  /// An empty picture has no lost word and no cut ink, so it must never count as a result.
  private func filled(_ pixels: [UInt8]) -> [UInt8] {
    XCTAssertGreaterThan(pixels.filter { $0 < 160 }.count, 100, "the picture of the second line is empty")
    return pixels
  }

  /// Gray pixels of the second 24 pt line, `width` pixels wide.
  @MainActor private func secondLine(_ label: BakeText, scale: CGFloat, width: Int) throws -> [UInt8] {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let size = CGSize(width: CGFloat(width) / scale, height: 48)
    let cg = try XCTUnwrap(UIGraphicsImageRenderer(size: size, format: format).image { r in
      label.draw(label.bounds)
      if let o = label.overflowTextView { r.cgContext.translateBy(x: o.frame.minX, y: o.frame.minY); o.draw(o.bounds) }
    }.cgImage)
    let h = Int(48 * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: width, height: h, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: h))
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    return filled(Array(UnsafeBufferPointer(start: gray + width * (h / 2), count: width * (h - h / 2))))
  }

  /// One piece of the text. A label with several pieces is a paragraph of inline spans. A piece without
  /// `css` is a bare text node. The core ignores the style of such a node, so the others are elements.
  private struct Piece {
    var text: String
    var css = ""
  }

  private struct Outcome {
    /// Positions without the last word, and positions with a box for more than two lines.
    var lost: [Int] = []
    var taller: [Int] = []
  }

  private typealias Line = @MainActor (CGFloat) -> NSAttributedString

  private static let wraps = Piece(text: "wraps\n")

  @MainActor private static func plain(_ size: CGFloat) -> NSAttributedString {
    NSAttributedString(string: phrase, attributes: [.font: bakeFont(size: size, weight: 400)])
  }

  @MainActor private static func spaced(_ spacing: CGFloat) -> Line {
    { size in
      NSAttributedString(string: phrase, attributes: [.font: bakeFont(size: size, weight: 400), .tracking: spacing])
    }
  }

  @MainActor private func withWindow<T>(_ body: (UIViewController, CGFloat) throws -> T) throws -> T {
    // Another test can have left a font of a slightly different size in the cache.
    BakeFontRegistry.setDefaultFamily(nil)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    return try body(vc, window.screen.scale)
  }

  /// A font size and the content width that just holds the phrase, plus `slack` points. The box
  /// loses `loss` device pixels at the positions where both of its edges round down. The host keeps
  /// one system font for each quarter point, so only a named font has sizes in between.
  @MainActor private func fit(
    _ line: Line, slack: CGFloat, scale: CGFloat, loss: ClosedRange<CGFloat> = 0.6...0.8, step: CGFloat = 0.25
  ) throws
    -> (size: CGFloat, advance: CGFloat, width: CGFloat) {
    for size in stride(from: 12, through: 24, by: step) {
      let advance = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(line(size)), nil, nil, nil))
      // Each run can be rounded up to 1/64 device pixel.
      let device = (ceil(advance * scale * 64) + 2) / 64 + slack * scale
      if loss.contains(device - floor(device)) { return (size, advance, device / scale) }
    }
    let none: (size: CGFloat, advance: CGFloat, width: CGFloat)? = nil
    return try XCTUnwrap(none, "no font size fits")
  }

  /// Mounts a fresh document with one label, 24 pt a line. A class without `font-family` would give
  /// the label the initial font of CSS, Times, and not the font that `plain` measures.
  @MainActor private func mount<T>(
    in vc: UIViewController, _ pieces: [Piece], size: CGFloat, width: CGFloat, x: CGFloat = 0,
    style: String = "", css: String = "", lateCSS: String? = nil, _ body: (BakeText) throws -> T
  ) throws -> T {
    func literal(_ text: String) -> String {
      "\"" + text.replacingOccurrences(of: "\n", with: "\\n") + "\""
    }
    let content = pieces.count == 1 ? "n.text(label, \(literal(pieces[0].text)));" : pieces.map { piece in
      """
      var span = n.create(1);
      \(piece.css.isEmpty ? "n.attr(span, \"data-bake-text\", \"1\");" : "n.attr(span, \"style\", \"\(piece.css)\");")
      n.text(span, \(literal(piece.text)));
      n.insert(label, span, null);
      """
    }.joined(separator: "\n")
    let keepsBreaks = pieces.contains { $0.text.contains("\n") }
    let late = lateCSS == nil ? "" : "n.className(label, \"t late\"); n.commit();"
    let source = """
    (function () {
      var n = __bn, host = n.create(0), label = n.create(1);
      n.stylesheet(".t { font-family: system-ui; \(css) } .late { \(lateCSS ?? "") }", "t.css");
      n.className(label, "t");
      n.style(host, 3, 310, 0);
      n.style(host, 4, 120, 0);
      n.style(label, 3, \(Double(width)), 0);
      n.style(label, 33, \(Double(x)), 0);
      n.style(label, 96, \(Double(size)), 0);
      n.style(label, 99, 24, 0);
      \(keepsBreaks ? "n.style(label, 104, 3, 0);" : "")
      \(style)
      \(content)
      n.insert(host, label, null);
      n.insert(n.root(), host, null);
      n.commit();
      \(late)
    })();
    """
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    defer { root.destroy(); root.removeFromSuperview() }
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
    root.layoutIfNeeded()
    let mounted = try XCTUnwrap(label(in: root))
    if let last = pieces.last, !last.css.isEmpty {
      let value = try XCTUnwrap(mounted.attributedText)
      let start = value.attributes(at: 0, effectiveRange: nil)
      let end = value.attributes(at: value.length - 1, effectiveRange: nil)
      XCTAssertFalse(start[.font] as? UIFont == end[.font] as? UIFont
        && start[.foregroundColor] as? UIColor == end[.foregroundColor] as? UIColor, "the last piece has no style: \(last.css)")
    }
    return try body(mounted)
  }

  /// `line` is the phrase as it is drawn, for its exact width. The last word of `pieces` ends the
  /// second line. `wide` is the same two lines for a wide box, when a limit or balancing needs it.
  @MainActor private func check(
    _ name: String, _ pieces: [Piece], wide: [Piece]? = nil, slack: CGFloat = 0, style: String = "",
    css: String = "", lateCSS: String? = nil, step: CGFloat = 0.25, line: Line = Uncovered514Tests.plain
  ) throws -> Outcome {
    try withWindow { vc, scale in
      let (size, advance, width) = try fit(line, slack: slack, scale: scale, step: step)
      // Compare only the part of the second line that holds the last word.
      let columns = Int(floor(advance * scale))
      let wanted = try mount(in: vc, wide ?? pieces, size: size, width: 300, style: style, css: css, lateCSS: lateCSS) {
        try secondLine($0, scale: scale, width: columns)
      }
      let word = wanted.indices.filter { $0 % columns >= columns * 4 / 5 && wanted[$0] < 160 }
      XCTAssertGreaterThan(word.count, 20, "\(name): the wide box shows no last word")
      XCTAssertGreaterThan(word.map { $0 % columns }.max() ?? 0, columns - Int(4 * scale),
                           "\(name): the label draws another font than the one the box is made for")
      var out = Outcome()
      var narrower = 0
      for i in 0...15 {
        try mount(in: vc, pieces, size: size, width: width, x: CGFloat(i) / (16 * scale),
                  style: style, css: css, lateCSS: lateCSS) { label in
          if label.bounds.width < advance { narrower += 1 }
          if label.bounds.height > 60 { out.taller.append(i); return }
          let pixels = try secondLine(label, scale: scale, width: columns)
          if word.filter({ pixels[$0] < 200 }).count * 4 < word.count * 3 { out.lost.append(i) }
        }
      }
      XCTAssertGreaterThan(narrower, 0, "\(name): no box was narrower than its text")
      print("UNCOVERED514 \(name) lost=\(out.lost.count)/16 narrower=\(narrower) taller=\(out.taller.count)"
        + " x=\(out.lost)")
      return out
    }
  }

  @MainActor private func expectNoLoss(_ out: Outcome) {
    XCTAssertEqual(out.lost, [], "the last word is lost at these positions")
    XCTAssertEqual(out.taller, [], "the box is higher than its text at these positions")
  }

  /// The calibration.
  @MainActor func testPlain() throws {
    try expectNoLoss(check("plain", [Piece(text: "wraps\n" + Self.phrase)]))
  }

  /// The core adds the spacing of all characters to the width of the widest line. The spacing of
  /// the first line is therefore slack in the second one, so only a small spacing can be tight.
  @MainActor func testSmallLetterSpacing() throws {
    try expectNoLoss(check("spacing-0.02", [Piece(text: "wraps\n" + Self.phrase)], slack: 6 * 0.02,
                         style: "n.style(label, 100, 0.02, 0);", line: Self.spaced(0.02)))
  }

  /// A higher box is not a lost word.
  @MainActor func testLetterSpacing() throws {
    let out = try check("spacing-0.5", [Piece(text: "wraps\n" + Self.phrase)],
                      style: "n.style(label, 100, 0.5, 0);", line: Self.spaced(0.5))
    XCTAssertEqual(out.lost, [])
  }

  @MainActor func testNegativeLetterSpacing() throws {
    try expectNoLoss(check("spacing-minus-0.5", [Piece(text: "wraps\n" + Self.phrase)],
                         style: "n.style(label, 100, -0.5, 0);", line: Self.spaced(-0.5)))
  }

  /// One point too narrow for the phrase. The text needs three lines, whatever the position is.
  @MainActor func testNegativeLetterSpacingGetsALineForEachBreak() throws {
    try withWindow { vc, scale in
      let (size, _, width) = try fit(Self.spaced(-0.5), slack: 0, scale: scale)
      let height = try mount(in: vc, [Piece(text: "wraps\n" + Self.phrase)], size: size, width: width - 1,
                             style: "n.style(label, 100, -0.5, 0);") { $0.bounds.height }
      print("UNCOVERED514 spacing-minus-0.5-narrow height=\(height)")
      XCTAssertEqual(height, 72, accuracy: 1 / scale)
    }
  }

  /// Two full lines fit a limit of two, so nothing may be cut.
  @MainActor func testLineLimit() throws {
    let wide = [Piece(text: Self.phrase + "\n" + Self.phrase)]
    let text = [Piece(text: Self.phrase + " " + Self.phrase)]
    try expectNoLoss(check("limit", text, wide: wide, style: "n.style(label, 108, 2, 0);"))
    try expectNoLoss(check("limit-ellipsis", text, wide: wide,
                         style: "n.style(label, 107, 1, 0); n.style(label, 108, 2, 0);"))
  }

  @MainActor func testBalanced() throws {
    try expectNoLoss(check("balanced", [Piece(text: Self.phrase + " " + Self.phrase)],
                         wide: [Piece(text: Self.phrase + "\n" + Self.phrase)], css: "text-wrap: balance;"))
  }

  @MainActor func testMixedColor() throws {
    try expectNoLoss(check("mixed-color", [Self.wraps, Piece(text: "after a forced "),
                                         Piece(text: "break", css: "color: #000040")]))
  }

  @MainActor func testBoldWord() throws {
    try expectNoLoss(check("mixed-bold", [Self.wraps, Piece(text: "after a forced "),
                                        Piece(text: "break", css: "font-weight: 700")]) { size in
      let value = NSMutableAttributedString(attributedString: Self.plain(size))
      value.addAttribute(.font, value: bakeFont(size: size, weight: 700), range: NSRange(location: 15, length: 5))
      return value
    })
  }

  /// CSS `text-align: justify` is not supported. Only the direct style number reaches this path.
  @MainActor func testJustified() throws {
    try expectNoLoss(check("justified", [Piece(text: "wraps\n" + Self.phrase)], style: "n.style(label, 101, 3, 0);"))
  }

  @MainActor func testCustomFontBeforeAndAfterTheText() throws {
    let text = [Piece(text: "wraps\n" + Self.phrase)]
    let family = "font-family: 'Courier New';"
    func line(_ size: CGFloat) -> NSAttributedString {
      NSAttributedString(string: Self.phrase, attributes: [.font: UIFont(name: "Courier New", size: size)!])
    }
    try expectNoLoss(check("font-first", text, css: family, step: 1.0 / 128, line: line))
    try expectNoLoss(check("text-first", text, lateCSS: family, step: 1.0 / 128, line: line))
  }

  /// Gray pixels of the second line as the screen shows them: with the clip of the label and the
  /// end of its own drawing surface.
  @MainActor private func shownSecondLine(_ label: BakeText, scale: CGFloat, width: Int) throws -> [UInt8] {
    let h = Int(48 * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: width, height: h, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: scale, y: -scale)
    label.layer.displayIfNeeded()
    label.overflowTextView?.layer.displayIfNeeded()
    label.layer.render(in: ctx)
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    return filled(Array(UnsafeBufferPointer(start: gray + width * (h / 2), count: width * (h - h / 2))))
  }

  /// Ink can reach past the snapped box: a line can be up to one device pixel wider than the box, and
  /// a letter such as "f" can be wider than its advance. Chromium draws all of it. With
  /// `overflow: hidden` it draws none of it and changes nothing inside the box.
  /// `body` gets the pixels in the narrow and in a wide box, and the first column past the box.
  @MainActor private func inkPastTheBox(
    _ name: String, css overflow: String, _ body: (_ shown: [UInt8], _ wanted: [UInt8], _ past: (Int) -> Bool) -> Int
  ) throws {
    try withWindow { vc, scale in
      var wrong: [String] = []
      var reached = 0
      for word in ["break", "half", "all\u{2014}", "bar\u{2588}"] {
        let phrase = "after a forced " + word
        let (size, advance, width) = try fit({ size in
          NSAttributedString(string: phrase, attributes: [.font: bakeFont(size: size, weight: 400)])
        }, slack: 0, scale: scale, loss: 0.8...0.97)
        let columns = Int(ceil(advance * scale)) + 4
        let two = [Piece(text: phrase + "\n" + phrase)], one = [Piece(text: phrase + " " + phrase)]
        let wanted = try mount(in: vc, two, size: size, width: 300) {
          try shownSecondLine($0, scale: scale, width: columns)
        }
        // Measured lines, the fallback with a width, the fallback without a width.
        for (kind, pieces, style, css) in [
          ("measured", two, "", ""),
          ("limit", one, "n.style(label, 108, 2, 0);", ""),
          ("balanced", one, "", "text-wrap: balance;"),
        ] {
          var worst = 0, edge = 0
          for i in 0...15 {
            try mount(in: vc, pieces, size: size, width: width, x: CGFloat(i) / (16 * scale),
                      style: style, css: css + overflow) { label in
              let end = Int((label.bounds.width * scale).rounded())
              let past: (Int) -> Bool = { $0 % columns >= end }
              let shown = try shownSecondLine(label, scale: scale, width: columns)
              edge = max(edge, wanted.indices.filter { past($0) && wanted[$0] < 224 }.count)
              worst = max(worst, body(shown, wanted, past))
            }
          }
          reached += edge
          print("UNCOVERED514 \(name) \(kind) \(word) ink-past-the-box=\(edge) wrong=\(worst)")
          if worst > 0 { wrong.append("\(kind) \(word)") }
        }
      }
      XCTAssertGreaterThan(reached, 0, "no ink reaches past the box, so this proves nothing")
      XCTAssertEqual(wrong, [])
    }
  }

  @MainActor func testVisibleOverflowDrawsTheInkPastTheBox() throws {
    try inkPastTheBox("visible", css: "") { shown, wanted, _ in
      wanted.indices.filter { abs(Int(shown[$0]) - Int(wanted[$0])) > 24 }.count
    }
  }

  @MainActor func testHiddenOverflowCutsAtTheSnappedEdge() throws {
    try inkPastTheBox("hidden", css: " overflow: hidden;") { shown, wanted, past in
      wanted.indices.filter { abs(Int(shown[$0]) - (past($0) ? 255 : Int(wanted[$0]))) > 24 }.count
    }
  }

  /// The core cuts a paragraph of spans itself and sends the result. The host cuts plain text.
  @MainActor func testCoreAndHostCutAtTheSameWord() throws {
    let text = [Self.phrase, Self.phrase, Self.phrase].joined(separator: " ")
    try withWindow { vc, scale in
      let (size, _, width) = try fit(Self.plain, slack: 0, scale: scale)
      for limit in 1...2 {
        // The last visible line lies inside the second span.
        let first = limit == 1 ? "after " : Self.phrase + " "
        let spans = [Piece(text: first), Piece(text: String(text.dropFirst(first.count)))]
        let style = "n.style(label, 107, 1, 0); n.style(label, 108, \(limit), 0);"
        var words: [Int] = [], characters = 0
        for i in 0...15 {
          let x = CGFloat(i) / (16 * scale)
          let host = try mount(in: vc, [Piece(text: text)], size: size, width: width, x: x, style: style) {
            try XCTUnwrap($0.clampedPrefix, "limit \(limit) x=\(i): the host did not cut")
          }
          let core: String = try mount(in: vc, spans, size: size, width: width, x: x, style: style) { label in
            let fragments = try XCTUnwrap(label.inlinePaint, "limit \(limit) x=\(i): the core sent no lines").fragments
            let ellipsis = try XCTUnwrap(fragments.last { $0.isEllipsis }, "limit \(limit) x=\(i): the core did not cut")
            let cut = try XCTUnwrap(fragments.last { !$0.isEllipsis && $0.line == ellipsis.line })
            let piece = (spans[min(cut.runIndex, 1)].text as NSString).substring(to: cut.utf16End)
            return cut.runIndex == 0 ? piece : first + piece
          }
          func kept(_ value: String) -> String { value.trimmingCharacters(in: .whitespaces) }
          if kept(host).split(separator: " ").count != kept(core).split(separator: " ").count { words.append(i) }
          if kept(host) != kept(core) { characters += 1 }
          if i == 0 || words.last == i { print("UNCOVERED514 cut limit=\(limit) x=\(i) host=\(host)| core=\(core)|") }
        }
        print("UNCOVERED514 cut-\(limit) other-word=\(words.count)/16 other-character=\(characters)/16")
        XCTAssertEqual(words, [], "limit \(limit): the core and the host cut at different words")
      }
    }
  }
}
#endif
