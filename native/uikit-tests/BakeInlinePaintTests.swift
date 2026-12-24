#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreGraphics
import CoreText
import UIKit
import XCTest

/// What the core asked the text callbacks for.
private final class TextCallbackCalls {
  struct Font: Equatable {
    var families: String
    var size: Float
    var weight: UInt16
    var italic: UInt8
    var numeric: UInt8 = 0
    var text = ""
  }
  var ellipsis: [Font] = []
  var advances: [Font] = []
}

@MainActor
final class BakeInlinePaintTests: XCTestCase {
  private func render(_ label: BakeText, width: Int, height: Int) throws -> [UInt8] {
    label.frame = CGRect(x: 0, y: 0, width: width, height: height)
    label.layoutIfNeeded()
    var buf = [UInt8](repeating: 0, count: width * height * 4)
    let ctx = try XCTUnwrap(CGContext(
      data: &buf,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    ctx.translateBy(x: 0, y: CGFloat(height))
    ctx.scaleBy(x: 1, y: -1)
    label.layer.render(in: ctx)
    return buf
  }

  private func makeRun(
    _ text: String,
    argb: UInt32 = 0xff00_0000,
    fontSize: Float = 20,
    weight: UInt16 = 400,
    textDecoration: UInt8 = 0,
    letterSpacing: Float = 0,
    fontFamily: String = ""
  ) -> BakeInlineRun {
    BakeInlineRun(
      text: text,
      fontFamily: fontFamily,
      argb: argb,
      fontSize: fontSize,
      weight: weight,
      italic: false,
      textDecoration: textDecoration,
      letterSpacing: letterSpacing,
      lineHeight: 26
    )
  }

  private func makeFrag(
    _ text: String,
    runIndex: Int = 0,
    x: CGFloat = 4,
    baseline: Float = 24,
    width: CGFloat = 60,
    rtl: Bool = false,
    isEllipsis: Bool = false
  ) -> BakeInlineTextFragment {
    BakeInlineTextFragment(
      rect: CGRect(x: x, y: 4, width: width, height: 24),
      runIndex: runIndex,
      rtl: rtl,
      isEllipsis: isEllipsis,
      baseline: baseline,
      ascent: 18,
      descent: 5,
      utf16Start: 0,
      utf16End: isEllipsis ? 0 : (text as NSString).length,
      line: 0
    )
  }

  func testInlineTextShadowRendersPixelsBeyondGlyph() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 90, height: 40))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "24,0,0,4294901760"
    )
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("H", x: 2, baseline: 26, width: 20)])
    label.applyInlineRuns([makeRun("H", argb: 0xff00_0000, fontSize: 22)])
    let pixels = try render(label, width: 90, height: 40)
    let hasRedShadow = (0..<40).contains { y in
      (24..<56).contains { x in
        let i = (90 * y + x) * 4
        return pixels[i] > 180 && pixels[i + 1] < 40 && pixels[i + 2] < 40
      }
    }
    XCTAssertTrue(hasRedShadow, "inline fragment must paint text-shadow pixels beyond glyph")
  }

  func testInlineFontVariantNumericAppliedToPreparedFragment() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      fontVariantNumeric: BakeFontVariantNumeric.tabularNums
    )
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("1111")])
    label.applyInlineRuns([makeRun("1111")])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.inlinePaint?.preparedFragments.first)
    let desc = CTFontCopyFontDescriptor(frag.primaryFont)
    let features = CTFontDescriptorCopyAttribute(desc, kCTFontFeatureSettingsAttribute) as? [[CFString: Any]]
    XCTAssertNotNil(features, "font-variant-numeric must propagate to prepared inline fragment CTFont")
  }

  func testInlineUnderlineOffsetAndThicknessRendered() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 44))
    label.applyTextExtras(
      fontFamilyCSV: "",
      fontSynthesis: bakeFontSynthesisAll,
      textShadowSpec: "",
      underlineOffset: 8
    )
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("A", x: 10, baseline: 22, width: 50)])
    label.applyInlineRuns([makeRun("A", argb: 0xff00_00ff, fontSize: 16, textDecoration: 1)])
    let pixels = try render(label, width: 100, height: 44)
    // Explicit underlineOffset: 8 below baseline 22 -> blue pixels around y = 30..34 across x = 15..55.
    let hasOffsetUnderline = (28..<36).contains { y in
      (15..<55).contains { x in
        let i = (100 * y + x) * 4
        return pixels[i + 2] > 200 && pixels[i] < 40
      }
    }
    XCTAssertTrue(hasOffsetUnderline, "inline fragment underline must honor explicit underlineOffset")
  }

  func testInlineLetterSpacingOffsetsPreparedGlyphPositions() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 160, height: 40))
    label.applyInlinePaint(boxes: [], fragments: [makeFrag("AB", width: 80)])
    label.applyInlineRuns([makeRun("AB", fontSize: 16, letterSpacing: 6.0)])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.inlinePaint?.preparedFragments.first)
    XCTAssertFalse(frag.spacedRuns.isEmpty, "letter-spacing must precompute spaced glyph runs")
    let positions = frag.spacedRuns.flatMap(\.positions)
    XCTAssertGreaterThanOrEqual(positions.count, 2)
    XCTAssertGreaterThan(positions[1].x - positions[0].x, 10.0)
  }

  func testInlineEmojiAndMultiFamilyFallbackPreservedInSingleFragment() throws {
    let text = "Hi 😀 שלום"
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    label.applyInlinePaint(boxes: [], fragments: [makeFrag(text, width: 160)])
    label.applyInlineRuns([makeRun(text, fontFamily: "MissingFontA, MissingFontB")])
    label.ensureInlineTextCache()
    let frag = try XCTUnwrap(label.inlinePaint?.preparedFragments.first)
    let line = try XCTUnwrap(frag.line)
    XCTAssertGreaterThan(CTLineGetGlyphCount(line), 0)
    XCTAssertGreaterThan(CTLineGetTypographicBounds(line, nil, nil, nil), 10.0)
  }

  func testInlineEllipsisAndLineClampAttachesCmapEllipsis() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 140, height: 40))
    // Run 0: 24px bold red nested span at the cut; Run 1: synthetic empty-text 16px regular block run.
    label.applyInlinePaint(
      boxes: [],
      fragments: [
        makeFrag("Clamped", runIndex: 0, x: 4, baseline: 26, width: 52, isEllipsis: false),
        makeFrag("", runIndex: 1, x: 56, baseline: 26, width: 12, isEllipsis: true),
      ]
    )
    label.applyInlineRuns([
      makeRun("Clamped", argb: 0xffff_0000, fontSize: 24, weight: 700),
      makeRun("", argb: 0xff11_2233, fontSize: 16, weight: 400),
    ])
    label.ensureInlineTextCache()
    let prepared = try XCTUnwrap(label.inlinePaint).preparedFragments
    XCTAssertEqual(prepared.count, 2)
    XCTAssertNil(prepared[0].cmapEllipsis)
    let ell = prepared[1]
    XCTAssertNotNil(ell.cmapEllipsis, "core-positioned ellipsis fragment must attach cmap glyph")
    XCTAssertEqual(ell.originX, 56)
    XCTAssertEqual(ell.baselineY, 26, "ellipsis must align to the line's baseline")
    XCTAssertEqual(ell.fontSize, 16, "ellipsis must use the 16px block style, not the 24px cut span")
    XCTAssertEqual(ell.color, bakeColor(0xff11_2233), "ellipsis must use the block color, not the red cut span")
  }

  /// Commits `lead`, a pill and `tail` in one paragraph and gives its label to `check`.
  private func withParagraph(
    _ css: String, lead: String, pill: String, tail: String, check: (BakeText) throws -> Void
  ) throws {
    BakeBundleFonts.use(try loadFontManifest([("Probe", "400")]))
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = 3
    bake_native_doc_set_environment(doc, 0, 3, 0, "en", 2)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    let outer = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(outer, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), outer, nil)
    for (text, isPill) in [(lead, false), (pill, true), (tail, false)] where !text.isEmpty {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      if isPill {
        bake_native_node_set_attr(node, "class", 5, "pill", 4)
      } else {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      }
      bake_native_node_set_text(node, text, text.utf8.count)
      bake_native_node_insert(outer, node, nil)
    }
    _ = bake_native_doc_commit(doc, 320, 480)
    let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(outer)))
    try check(try XCTUnwrap(view as? BakeText))
  }

  func testRightToLeftPiecesDrawInsideTheirOwnFrames() throws {
    let css = """
      .p { direction: rtl; width: 260px; font-family: Probe; font-size: 16px; line-height: 26px }
      .pill { padding: 2px 6px; border: 2px solid blue; border-radius: 6px }
      """
    try withParagraph(css, lead: "סטטוס 120 ", pill: "תווית RTL", tail: " סוף") { label in
      label.ensureInlineTextCache()
      let pieces = try XCTUnwrap(label.inlinePaint).preparedFragments
      var words = 0
      for piece in pieces {
        let line = try XCTUnwrap(piece.line)
        var xs: [CGFloat] = []
        var hasInk = false
        for run in try XCTUnwrap(CTLineGetGlyphRuns(line) as? [CTRun]) {
          let all = CFRange(location: 0, length: CTRunGetGlyphCount(run))
          var positions = [CGPoint](repeating: .zero, count: all.length)
          var glyphs = [CGGlyph](repeating: 0, count: all.length)
          CTRunGetPositions(run, all, &positions)
          CTRunGetGlyphs(run, all, &glyphs)
          let attributes = CTRunGetAttributes(run) as NSDictionary
          let font = try XCTUnwrap(attributes[kCTFontAttributeName as String]) as! CTFont
          hasInk = hasInk || !CTFontGetBoundingRectsForGlyphs(font, .default, glyphs, nil, glyphs.count).isEmpty
          xs += positions.map(\.x)
        }
        // Core Text puts the space that ends a right-to-left line at a negative x, so a word drawn
        // together with its space covers the gap before the pill. A space alone draws nothing.
        guard hasInk else { continue }
        words += 1
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(xs.min()), -0.01, "a glyph is left of its piece")
      }
      XCTAssertEqual(words, 5, "סטטוס, 120, תווית, RTL, סוף")
    }
  }

  /// The core cuts nothing here and sends 0 for the sign. The pieces are the whole text, with its shadow.
  func testAClampThatCutsNothingAddsNoSignAndKeepsTheShadow() throws {
    let css = """
      .p { width: 120px; font-family: Probe; font-size: 16px; line-height: 26px; display: -webkit-box;
           -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; color: black;
           text-shadow: 0 6px 0 red }
      .pill { color: blue }
      """
    try withParagraph(css, lead: "one two ", pill: "three four", tail: " five") { label in
      XCTAssertFalse(label.lastEllipsis)
      let inline = try XCTUnwrap(label.inlinePaint)
      XCTAssertGreaterThan(try XCTUnwrap(inline.fragments.map(\.line).max()), 0, "SETUP: more than one line")
      XCTAssertFalse(inline.fragments.contains(where: \.isEllipsis))
      XCTAssertEqual(label.attributedText?.string, "one two three four five")
      let width = Int(label.bounds.width), height = Int(label.bounds.height)
      let pixels = try render(label, width: width, height: height)
      XCTAssertTrue(
        stride(from: 0, to: pixels.count, by: 4).contains { pixels[$0] > 150 && pixels[$0 + 1] < 60 && pixels[$0 + 2] < 60 },
        "no red ink of the shadow"
      )
    }
  }

  /// PROBE, not for main. The same paragraph drawn by UILabel (no clamp) and from the core's pieces (a clamp that cuts
  /// nothing). Prints the ink of each line in device pixels, and fails where an edge differs by more than 0.5 pt.
  func testProbeTheSameParagraphWithAndWithoutAClamp() throws {
    continueAfterFailure = true
    let latin = ("one two ", "three four", " five"), hebrew = ("אחת שתיים ", "שלוש ארבע", " חמש")
    for (name, css, pill, text) in [
      ("plain", "", "", latin),
      ("letter-spacing", "letter-spacing: 2px", "", latin),
      ("underline", "", "text-decoration: underline", latin),
      ("line-through", "", "text-decoration: line-through", latin),
      ("text-shadow", "text-shadow: 0 6px 0 red", "", latin),
      ("right-to-left", "direction: rtl", "", hebrew),
      ("colored word, font 20 px, line 32 px", "font-size: 20px; line-height: 32px", "font-weight: 400; color: red", latin),
    ] {
      let step = css.contains("line-height: 32px") ? 96 : 78
      func ink(_ clamp: String) throws -> [[Int]] {
        let sheet = """
          .p { width: 120px; font-family: Probe; font-size: 16px; line-height: 26px; color: black; \(css); \(clamp) }
          .pill { font-weight: 700; \(pill) }
          """
        var lines: [[Int]] = []
        try withParagraph(sheet, lead: text.0, pill: text.1, tail: text.2) { label in
          let format = UIGraphicsImageRendererFormat()
          format.scale = 3
          format.opaque = false
          let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
            label.draw(label.bounds)
            if let overlay = label.overflowTextView {
              context.cgContext.translateBy(x: overlay.frame.minX, y: overlay.frame.minY)
              overlay.draw(overlay.bounds)
            }
          }
          let cg = try XCTUnwrap(image.cgImage)
          var bytes = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
          let context = try XCTUnwrap(CGContext(
            data: &bytes, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ))
          context.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
          for top in stride(from: 0, to: cg.height, by: step) {
            var box = [Int.max, Int.max, -1, -1]
            for y in top..<min(top + step, cg.height) {
              for x in 0..<cg.width where bytes[(y * cg.width + x) * 4 + 3] > 64 {
                box = [min(box[0], x), min(box[1], y - top), max(box[2], x), max(box[3], y - top)]
              }
            }
            lines.append(box)
          }
        }
        return lines
      }
      let free = try ink("")
      let clamped = try ink("display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; overflow: hidden")
      print("PROBE same-look \(name): left, top, right, bottom of each line; no clamp \(free), clamp \(clamped)")
      XCTAssertEqual(free.count, clamped.count, name)
      for (line, (a, b)) in zip(free, clamped).enumerated() {
        XCTAssertTrue(zip(a, b).allSatisfy { abs($0 - $1) <= 1 }, "\(name), line \(line): \(a) and \(b)")
      }
    }
  }

  func testInlineEllipsisIsMeasuredAsTheGlyphThatIsDrawn() throws {
    // Bake Parity Sans has a 16px "…" and a 16.95px one for Latin text. "pill" ends at 203.64px
    // of 220px, so it stays only beside the first one. Chromium keeps it.
    let css = """
      .p { width: 220px; font-family: Probe; font-size: 16px; line-height: 26px; display: -webkit-box;
           -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
      .pill { padding: 2px 6px; border: 2px solid blue; border-radius: 6px }
      """
    let pill = "a very long pill that wraps on to a third line of text"
    try withParagraph(css, lead: "Two line clamp that cuts right inside ", pill: pill, tail: " end.") { label in
      let fragments = try XCTUnwrap(label.inlinePaint).fragments
      let ellipsis = try XCTUnwrap(fragments.last { $0.isEllipsis })
      let cut = try XCTUnwrap(fragments.last { !$0.isEllipsis && $0.line == ellipsis.line })
      let kept = (pill as NSString).substring(with: NSRange(location: cut.utf16Start, length: cut.utf16End - cut.utf16Start))
      XCTAssertEqual(kept, "a very long pill")
      label.ensureInlineTextCache()
      let drawn = try XCTUnwrap(label.inlinePaint?.preparedFragments.last?.cmapEllipsis)
      XCTAssertEqual(ellipsis.rect.width, drawn.advance, accuracy: 0.02)
    }
  }

  /// The C header and the core each list the arguments. `italic` beside `numeric`, and the two advances,
  /// have one type: in the wrong order they compile.
  func testTextCallbacksGetEachArgumentInItsOwnPlace() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let calls = TextCallbackCalls()
    let doc = try XCTUnwrap(root.core)
    bake_native_doc_set_hooks(doc, Unmanaged.passUnretained(calls).toOpaque(), nil, nil, nil)
    let ellipsis: BakeNativeEllipsisWidth = { ctx, family, count, text, length, size, weight, italic, numeric, w in
      guard let ctx, let w else { return false }
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      Unmanaged<TextCallbackCalls>.fromOpaque(ctx).takeUnretainedValue().ellipsis.append(
        .init(
          families: names, size: size, weight: weight, italic: italic, numeric: numeric,
          text: BakeCStringWriter.decodeUTF8(text, length: length)
        )
      )
      w.pointee = 23
      return true
    }
    let advances: BakeNativeCharAdvances = { ctx, family, count, size, weight, italic, x, zero in
      guard let ctx, let x, let zero else { return false }
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      Unmanaged<TextCallbackCalls>.fromOpaque(ctx).takeUnretainedValue().advances.append(
        .init(families: names, size: size, weight: weight, italic: italic)
      )
      (x.pointee, zero.pointee) = (10, 12)
      return true
    }
    let style = bake_native_doc_set_styled_text_hooks(doc, nil, nil, ellipsis)
    bake_native_doc_set_char_advances_hook(doc, style, advances)
    // The document goes first, then the handle it uses.
    defer { withExtendedLifetime(calls) { root.destroy(); bake_native_style_free(style) } }

    let css = """
      .p, .field { font-family: Probe; font-size: 17px; font-weight: 700; font-style: italic }
      .p { width: 120px; line-height: 26px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
           font-variant-numeric: tabular-nums }
      .pill { padding: 2px 6px }
      .field { padding: 0; border-width: 0 }
      .column { display: flex; flex-direction: column; align-items: flex-start }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func add(_ tag: UInt32, _ name: String, _ text: String?, to parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      if let text { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let column = try add(0, "column", nil, to: bake_native_doc_root(doc))
    let paragraph = try add(1, "p", nil, to: column)
    _ = try add(1, "pill", "a pill that is far too long for its line", to: paragraph)
    let field = try add(5, "field", nil, to: column)
    _ = bake_native_doc_commit(doc, 320, 480)

    XCTAssertEqual(calls.ellipsis.first, .init(families: "Probe", size: 17, weight: 700, italic: 1, numeric: 8, text: "…"))
    XCTAssertEqual(calls.advances.first, .init(families: "Probe", size: 17, weight: 700, italic: 1))
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    let drawn = try XCTUnwrap(label.inlinePaint?.fragments.first { $0.isEllipsis })
    XCTAssertEqual(drawn.rect.width, 23, accuracy: 0.01)
    // 20 characters of 'x' (10px), and less than two more. Of '0' (12px) they would be at least 240px.
    var frame = bake_frame()
    bake_native_node_get_rect(field, &frame)
    XCTAssertGreaterThanOrEqual(frame.w, 200)
    XCTAssertLessThan(frame.w, 220)
  }

  func testStackedFractionsKeepTheWidthOfTheText() throws {
    // iOS does not draw the value, so it must not change a width either.
    func widths(_ numeric: String) throws -> [CGFloat] {
      let css = """
        .p { width: 300px; font-family: Probe; font-size: 16px; line-height: 26px; font-variant-numeric: \(numeric) }
        .pill { padding: 2px 6px; border: 2px solid blue; border-radius: 6px }
        """
      var widths: [CGFloat] = []
      try withParagraph(css, lead: "Some words ", pill: "in a pill", tail: " end") { label in
        widths = try XCTUnwrap(label.inlinePaint).fragments.map(\.rect.width)
      }
      return widths
    }
    let normal = try widths("normal")
    XCTAssertEqual(normal.count, 3)
    XCTAssertGreaterThan(try XCTUnwrap(normal.first), 40)
    XCTAssertEqual(try widths("stacked-fractions"), normal)
  }

  func testWrappedRoundedSemiTransparentInlineBoxDoesNotDoublePaintCorners() throws {
    // Wrapped rounded pill: right border suppressed (width 0), semi-transparent red border (alpha 0x80).
    let pill = BakeInlineBoxPaint(
      rect: CGRect(x: 4, y: 4, width: 60, height: 24),
      bgArgb: 0,
      borderColors: SIMD4(0x80ff_0000, 0, 0x80ff_0000, 0x80ff_0000),
      borderWidths: SIMD4(4, 0, 4, 4),
      borderStyles: SIMD4(0, 3, 0, 0),
      radii: SIMD4(8, 0, 0, 8),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 72, height: 32))
    label.applyInlinePaint(boxes: [pill], fragments: [])
    let pixels = try render(label, width: 72, height: 32)
    // Corner pixel at (4, 4) is outside the 8pt rounded radius -> must remain transparent (not square rect!).
    let cornerAlpha = pixels[(72 * 4 + 4) * 4 + 3]
    XCTAssertEqual(cornerAlpha, 0, "rounded corner must not be overpainted by a square rect border")
    // No border pixel anywhere may exceed single-pass semi-transparent alpha (~128 + AA slack).
    var maxAlpha: UInt8 = 0
    for y in 4..<28 {
      for x in 4..<64 {
        maxAlpha = max(maxAlpha, pixels[(72 * y + x) * 4 + 3])
      }
    }
    XCTAssertGreaterThan(maxAlpha, 100)
    XCTAssertLessThanOrEqual(maxAlpha, 145, "semi-transparent rounded border corners must not double-paint")
  }

  func testInlineCachePreparesOnceAndSynthesizesRunWhenBoxAppearsLater() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 32))
    var meta = bake_text_meta()
    meta.argb = 0xff11_2233
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 24
    // Initial state: plain single-run text without inline paint.
    label.applyText("SameText", meta: meta)
    XCTAssertFalse(label.hasInlinePaint)

    // Later: inline box + fragment arrive on the identical single-run text.
    let box = BakeInlineBoxPaint(
      rect: CGRect(x: 2, y: 2, width: 80, height: 24),
      bgArgb: 0xffff_f3b0,
      borderColors: SIMD4(0, 0, 0, 0),
      borderWidths: SIMD4(0, 0, 0, 0),
      borderStyles: SIMD4(3, 3, 3, 3),
      radii: SIMD4(4, 4, 4, 4),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    label.applyInlinePaint(boxes: [box], fragments: [makeFrag("SameText", width: 70)])
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(label.inlinePaint?.preparedBoxes.count, 1)
    XCTAssertEqual(label.inlinePaint?.preparedFragments.count, 1)
    let inline = try XCTUnwrap(label.inlinePaint)
    let boxPrepares = inline.boxPrepareCount
    let textPrepares = inline.textPrepareCount
    // Repeated draws must reuse cached prepared boxes and CTLine fragments with zero rebuilds.
    _ = try render(label, width: 120, height: 32)
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(inline.boxPrepareCount, boxPrepares)
    XCTAssertEqual(inline.textPrepareCount, textPrepares)

    // Box-only visual update (e.g. animating background color) rebuilds ONLY boxes, never text!
    let updatedBox = BakeInlineBoxPaint(
      rect: box.rect,
      bgArgb: 0xffaa_bbcc,
      borderColors: box.borderColors,
      borderWidths: box.borderWidths,
      borderStyles: box.borderStyles,
      radii: box.radii,
      opacity: box.opacity,
      backgroundClip: box.backgroundClip,
      borderIsRing: box.borderIsRing
    )
    label.applyInlinePaint(boxes: [updatedBox], fragments: [makeFrag("SameText", width: 70)])
    _ = try render(label, width: 120, height: 32)
    XCTAssertEqual(inline.boxPrepareCount, boxPrepares + 1)
    XCTAssertEqual(inline.textPrepareCount, textPrepares, "box-only update must never re-shape text")
  }

  func testTallInlinePillOnFirstAndLastLineExpandsOverflowPaddingUnclipped() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 22))
    let tallPill = BakeInlineBoxPaint(
      rect: CGRect(x: 8, y: -3, width: 44, height: 28), // extends 3pt above top and 3pt below bottom
      bgArgb: 0xffff_0000,
      borderColors: SIMD4(0xff00_00ff, 0xff00_00ff, 0xff00_00ff, 0xff00_00ff),
      borderWidths: SIMD4(1, 1, 1, 1),
      borderStyles: SIMD4(0, 0, 0, 0),
      radii: SIMD4(4, 4, 4, 4),
      opacity: 1.0,
      backgroundClip: 0,
      borderIsRing: false
    )
    label.applyInlinePaint(boxes: [tallPill], fragments: [])
    let pad = label.computeTextOverflowPadding()
    XCTAssertGreaterThanOrEqual(pad.top, 3, "tall pill above first line must expand top overflow padding")
    XCTAssertGreaterThanOrEqual(pad.bottom, 3, "tall pill below last line must expand bottom overflow padding")
    XCTAssertNotNil(label.overflowTextView, "tall pill extending outside bounds must mount overflow overlay")
  }

  func testOnlyOuterBackgroundPaintAfterInlinePaintClearsIt() throws {
    let services = BakeUIKitHost()
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 60, height: 30))
    var p = BakePaintProperties()
    p.opacity = 1
    var fill = BakePaintItem()
    fill.tag = 1
    var pill = BakePaintItem()
    pill.tag = 11
    pill.flags = 255 << 8
    pill.xywh = (10, 5, 40, 20)
    pill.payload.0 = 0xffff_0000
    func paint(_ items: [BakePaintItem]) throws {
      try items.withUnsafeBytes { bytes in
        let span = try XCTUnwrap(BakePaintSpan(bytes, count: UInt32(items.count)))
        services.nativeHost.applyPaint(span, to: label, properties: p, index: 0)
      }
    }
    func alphaInPill() throws -> UInt8 { try render(label, width: 60, height: 30)[(60 * 15 + 30) * 4 + 3] }

    try paint([fill])
    XCTAssertNil(label.inlinePaint, "a plain label keeps no inline state")
    try paint([fill, pill])
    XCTAssertTrue(label.hasInlinePaint)
    XCTAssertEqual(try alphaInPill(), 255)
    try paint([fill])
    XCTAssertNil(label.inlinePaint)
    XCTAssertEqual(try alphaInPill(), 0, "the removed inline background must not stay")
    fill.payload.0 = 0xff00_ff00
    try paint([fill])
    XCTAssertNil(label.inlinePaint)
    XCTAssertEqual(label.lastVisual?.bg_argb, 0xff00_ff00)
  }

  func testInlineBackgroundCanBeRemovedAndAddedWithoutATextChange() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let css = """
      .outer { display: block; font-size: 16px; line-height: 26px; width: 300px }
      .green { background-color: #00ff00 }
      .pill { background-color: #ff0000 }
      .flex { display: flex }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func setClass(_ node: OpaquePointer, _ value: String) {
      bake_native_node_set_attr(node, "class", 5, value, value.utf8.count)
    }
    let outer = try XCTUnwrap(bake_native_node_create(doc, 1))
    setClass(outer, "outer")
    bake_native_node_insert(bake_native_doc_root(doc), outer, nil)
    func child(_ value: String, anonymous: Bool) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      if anonymous { bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1) }
      bake_native_node_set_text(node, value, value.utf8.count)
      bake_native_node_insert(outer, node, nil)
      return node
    }
    _ = try child("before ", anonymous: true)
    let span = try child("pill", anonymous: false)
    func commit() { _ = bake_native_doc_commit(doc, 320, 480) }

    commit()
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(outer))) as? BakeText)
    XCTAssertNil(label.inlinePaint)

    for _ in 0..<2 {
      setClass(span, "pill")
      commit()
      let inline = try XCTUnwrap(label.inlinePaint)
      XCTAssertEqual(inline.boxes.map(\.bgArgb), [0xffff_0000])
      XCTAssertEqual(inline.runs.map(\.text), ["before ", "pill"], "the runs must come with the paint")

      setClass(span, "")
      commit()
      XCTAssertNil(label.inlinePaint)
      XCTAssertEqual(label.attributedText?.string, "before pill")
    }

    setClass(outer, "outer green")
    commit()
    XCTAssertNil(label.inlinePaint)
    XCTAssertEqual(label.lastVisual?.bg_argb, 0xff00_ff00)

    // A flex container is no paragraph and gets a plain view. The label that follows it is a new one.
    setClass(span, "pill")
    commit()
    XCTAssertTrue(label.hasInlinePaint)
    setClass(outer, "outer flex")
    commit()
    setClass(outer, "outer")
    commit()
    let next = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(outer))) as? BakeText)
    XCTAssertFalse(next === label, "the view must be a new one")
    let inline = try XCTUnwrap(next.inlinePaint)
    XCTAssertEqual(inline.boxes.map(\.bgArgb), [0xffff_0000])
    XCTAssertEqual(inline.fragments.count, 2)
    XCTAssertEqual(inline.runs.map(\.text), ["before ", "pill"])
  }
}
#endif
