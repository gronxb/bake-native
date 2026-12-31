#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import Foundation
import UIKit
import XCTest

@MainActor
final class TextParityTests: XCTestCase {
  static let fontURL = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")

  override func setUp() async throws {
    var error: Unmanaged<CFError>?
    _ = CTFontManagerRegisterFontsForURL(Self.fontURL as CFURL, .process, &error)
    BakeFontRegistry.setDefaultFamily("Bake Parity Sans")
  }

  override func tearDown() async throws {
    BakeFontRegistry.setDefaultFamily(nil)
  }

  /// Renders `draw` into an 8-bit sRGB bitmap at `scale` and returns the ink-weighted (X, Y) centroid
  /// in CSS points (device pixels / scale), optionally restricted to a horizontal CSS-point range.
  private func inkCentroid(
    size: CGSize,
    scale: CGFloat,
    xRange: ClosedRange<CGFloat>? = nil,
    draw: (CGContext) -> Void
  ) throws -> CGPoint {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    let img = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
      draw(ctx.cgContext)
    }
    let cg = try XCTUnwrap(img.cgImage)
    let w = cg.width
    let h = cg.height
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpaceCreateDeviceRGB()
    let bctx = try XCTUnwrap(
      CGContext(
        data: &rgba,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    )
    bctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    let minX = xRange.map { max(0, Int(floor($0.lowerBound * scale))) } ?? 0
    let maxX = xRange.map { min(w, Int(ceil($0.upperBound * scale))) } ?? w
    var sumX: Double = 0
    var sumY: Double = 0
    var sumA: Double = 0
    for y in 0..<h {
      for x in minX..<maxX {
        let a = Double(rgba[(y * w + x) * 4 + 3]) / 255.0
        if a > 0 {
          sumX += (Double(x) + 0.5) * a
          sumY += (Double(y) + 0.5) * a
          sumA += a
        }
      }
    }
    XCTAssertGreaterThan(sumA, 1.0, "expected rendered glyph ink")
    return CGPoint(
      x: CGFloat((sumX / sumA) / Double(scale)),
      y: CGFloat((sumY / sumA) / Double(scale))
    )
  }

  /// Renders `draw` into an 8-bit sRGB bitmap at `scale` and returns the ink-weighted Y centroid
  /// in CSS points (device pixels / scale).
  private func inkCentroidY(size: CGSize, scale: CGFloat, draw: (CGContext) -> Void) throws -> CGFloat {
    try inkCentroid(size: size, scale: scale, draw: draw).y
  }

  /// Blink's reference centroid Y for a single line of `text` placed at `baselineY` (from top of box).
  private func blinkReferenceCentroidY(
    text: String,
    font: UIFont,
    boxSize: CGSize,
    baselineY: CGFloat,
    scale: CGFloat
  ) throws -> CGFloat {
    let attr = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: UIColor.black])
    let line = CTLineCreateWithAttributedString(attr)
    return try inkCentroidY(size: boxSize, scale: scale) { ctx in
      ctx.saveGState()
      ctx.textMatrix = .identity
      ctx.translateBy(x: 0, y: boxSize.height)
      ctx.scaleBy(x: 1, y: -1)
      ctx.textPosition = CGPoint(x: 0, y: boxSize.height - baselineY)
      CTLineDraw(line, ctx)
      ctx.restoreGState()
    }
  }

  /// Blink's exact device-pixel baseline below the top of a line box of height `lineHeight`:
  /// `half_leading_above(lineHeight - (asc_r + desc_r), scale) + asc_r`.
  private func blinkBaseline(font: UIFont, lineHeight: CGFloat, scale: Double) -> CGFloat {
    let m = BakeTextMeasure.metrics(font as CTFont, scale: scale)
    let leading = Double(lineHeight) - (m.ascent + m.descent)
    let device = (leading * scale * 64.0).rounded() / 64.0
    let above = floor(device / 2.0) / scale
    return CGFloat(((above + m.ascent) * scale).rounded() / scale)
  }

  func testSingleLineBaselineMatchesBlinkAt3x() throws {
    let scale: CGFloat = 3.0
    // Cases observed in parity5 at 3x (react-shadcn text-sm 14/20, react-view-defaults 20/24,
    // inline span height == content area, and button with vertical contentInsets).
    struct Case {
      let name: String
      let text: String
      let fontSize: Float
      let lineHeight: Float
      let boxSize: CGSize
      let insets: UIEdgeInsets
      let maxLines: UInt8
      /// True when the view's box is an inline span's content area (y already includes half_leading_above).
      let isContentAreaBox: Bool
    }
    let cases: [Case] = [
      Case(name: "14/20 block", text: "Weekly summary", fontSize: 14, lineHeight: 20, boxSize: CGSize(width: 200, height: 20), insets: .zero, maxLines: 0, isContentAreaBox: false),
      Case(name: "14/20 inline span", text: "Enabled", fontSize: 14, lineHeight: 20, boxSize: CGSize(width: 100, height: 61.0 / 3.0), insets: UIEdgeInsets(top: 1.0 / 3.0, left: 0, bottom: 0, right: 0), maxLines: 0, isContentAreaBox: false),
      // Float-snapped inline span height from doc.rs: snap(222) - snap(201.667) = 20.33332825
      // (5.1e-6 shy of 61/3); effectiveDrawTextRect must still match Blink's baseline.
      Case(name: "14/20 inline span f32 y=201.67", text: "Enabled", fontSize: 14, lineHeight: 20, boxSize: CGSize(width: CGFloat(Float(161.0 / 3.0)), height: CGFloat(Float(222.0) - Float(605.0 / 3.0))), insets: UIEdgeInsets(top: CGFloat(Float(1.0 / 3.0)), left: 0, bottom: 0, right: 0), maxLines: 0, isContentAreaBox: false),
      Case(name: "14/20 inline span f32 y=2001.67", text: "Enabled", fontSize: 14, lineHeight: 20, boxSize: CGSize(width: CGFloat(Float(161.0 / 3.0)), height: CGFloat(Float(2022.0) - Float(6005.0 / 3.0))), insets: UIEdgeInsets(top: CGFloat(Float(1.0 / 3.0)), left: 0, bottom: 0, right: 0), maxLines: 0, isContentAreaBox: false),
      Case(name: "14/20 button insets", text: "Edit summary", fontSize: 14, lineHeight: 20, boxSize: CGSize(width: 120, height: 32), insets: UIEdgeInsets(top: 6, left: 0, bottom: 6, right: 0), maxLines: 1, isContentAreaBox: false),
      Case(name: "14/20.667 pos odd leading", text: "Positive odd", fontSize: 14, lineHeight: Float(62.0 / 3.0), boxSize: CGSize(width: 200, height: 62.0 / 3.0), insets: .zero, maxLines: 1, isContentAreaBox: false),
      Case(name: "20/24 nowrap block", text: "Label text", fontSize: 20, lineHeight: 24, boxSize: CGSize(width: 200, height: 24), insets: .zero, maxLines: 1, isContentAreaBox: false),
      Case(name: "20/24 nowrap span", text: "Label text", fontSize: 20, lineHeight: 24, boxSize: CGSize(width: 200, height: 29), insets: UIEdgeInsets(top: 8.0 / 3.0, left: 0, bottom: 7.0 / 3.0, right: 0), maxLines: 1, isContentAreaBox: false),
      Case(name: "16/22 even leading", text: "Notifications", fontSize: 16, lineHeight: 22, boxSize: CGSize(width: 200, height: 22), insets: .zero, maxLines: 0, isContentAreaBox: false),
    ]

    for frameFirst in [false, true] {
      for c in cases {
        let label = BakeText(frame: .zero)
        var meta = bake_text_meta()
        meta.argb = 0xFF00_0000
        meta.font_size = c.fontSize
        meta.weight = 400
        meta.line_height = c.lineHeight
        meta.max_lines = c.maxLines
        meta.inset_top = Float(c.insets.top)
        meta.inset_right = Float(c.insets.right)
        meta.inset_bottom = Float(c.insets.bottom)
        meta.inset_left = Float(c.insets.left)
        if frameFirst {
          label.applyFrame(CGRect(origin: .zero, size: c.boxSize))
          label.applyText(c.text, meta: meta)
        } else {
          label.applyText(c.text, meta: meta)
          label.applyFrame(CGRect(origin: .zero, size: c.boxSize))
        }
        label.contentScaleFactor = scale

        let font = try XCTUnwrap(label.font)
        let m = BakeTextMeasure.metrics(font as CTFont, scale: Double(scale))
        let expectedBaseline: CGFloat = c.isContentAreaBox
          ? c.insets.top + CGFloat(m.ascent)
          : c.insets.top + blinkBaseline(font: font, lineHeight: CGFloat(c.lineHeight), scale: Double(scale))

        let gotY = try inkCentroidY(size: c.boxSize, scale: scale) { ctx in
          label.layer.render(in: ctx)
        }
        let wantY = try blinkReferenceCentroidY(
          text: c.text,
          font: font,
          boxSize: c.boxSize,
          baselineY: expectedBaseline,
          scale: scale
        )
        XCTAssertEqual(
          gotY,
          wantY,
          accuracy: 0.2,
          "\(c.name) (frameFirst=\(frameFirst)): BakeText centroidY=\(gotY) vs Blink=\(wantY) (diff=\(gotY - wantY) CSS px)"
        )
      }
    }
  }

  func testNowrapOverflowHiddenClipsWithoutEllipsis() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 24))
    var vis = bake_applied_visual()
    vis.opacity = 1.0
    vis.overflow_clip = 1
    label.applyVisual(vis)

    var meta = bake_text_meta()
    meta.argb = 0xFF11_1827
    meta.font_size = 20
    meta.weight = 400
    meta.max_lines = 1
    meta.text_overflow = 0
    meta.line_height = 24
    label.applyText("Label text that runs past its box", meta: meta)

    XCTAssertEqual(label.lineBreakMode, .byClipping, "white-space: nowrap + overflow: hidden without text-overflow: ellipsis must clip, not ellipsize")
  }

  func testSingleLineClampTruncatesAtWordBoundaryLikeChromium() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 220, height: 18))
    var vis = bake_applied_visual()
    vis.opacity = 1.0
    vis.overflow_clip = 1
    label.applyVisual(vis)

    var meta = bake_text_meta()
    meta.argb = 0xFF47_5569
    meta.font_size = 13
    meta.weight = 400
    meta.max_lines = 1
    meta.text_overflow = 1
    meta.line_height = 18
    let raw = "Single line clamped text that is deliberately long enough to exceed a narrow container width"
    label.applyText(raw, meta: meta)
    label.applyFrame(CGRect(x: 0, y: 0, width: 220, height: 18))

    let displayed = label.attributedText?.string ?? label.text ?? ""
    XCTAssertTrue(
      displayed.hasSuffix("…"),
      "Expected word-boundary clamped string ending in ellipsis, got: \(displayed)"
    )
    XCTAssertFalse(
      displayed.contains("del"),
      "Expected word-boundary clamp before 'deliberately' (matching Chromium -webkit-line-clamp), got: \(displayed)"
    )
    XCTAssertTrue(
      displayed.hasPrefix("Single line clamped text that is"),
      "Expected preserved words before clamp boundary, got: \(displayed)"
    )
  }

  /// The core sends 2 for a cut text whose font has no "…". The host cuts the text for that value too.
  func testTextWhoseFontHasNoEllipsisStillEndsInASign() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 18))
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 13
    meta.weight = 400
    meta.max_lines = 1
    meta.text_overflow = 2
    meta.line_height = 18
    label.applyText("A text that is much too long for its box", meta: meta)
    label.applyFrame(CGRect(x: 0, y: 0, width: 100, height: 18))

    let displayed = label.attributedText?.string ?? label.text ?? ""
    XCTAssertTrue(displayed.hasSuffix("…") || displayed.hasSuffix("..."), "no sign in: \(displayed)")
  }

  /// Blink shapes an inserted ellipsis (`-webkit-line-clamp` / `text-overflow: ellipsis`) on its own
  /// with script Common (DFLT), selecting BakeParitySans's cmap glyph 205 (midline dots "⋯").
  /// CoreText shapes U+2026 with Latin `locl`, substituting glyph 496 (baseline dots, ~4 CSS px lower).
  func testSingleLineClampEllipsisUsesCmapMidlineGlyphAt3x() throws {
    let scale: CGFloat = 3.0
    let boxSize = CGSize(width: 220, height: 18)
    let label = BakeText(frame: CGRect(origin: .zero, size: boxSize))
    var vis = bake_applied_visual()
    vis.opacity = 1.0
    vis.overflow_clip = 1
    label.applyVisual(vis)

    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 13
    meta.weight = 400
    meta.max_lines = 1
    meta.text_overflow = 1
    meta.line_height = 18
    let raw = "Single line clamped text that is deliberately long enough to exceed a narrow container width"
    label.applyFrame(CGRect(origin: .zero, size: boxSize))
    label.applyText(raw, meta: meta)
    label.contentScaleFactor = scale

    let font = try XCTUnwrap(label.font)
    let ctFont = font as CTFont
    let prefix = "Single line clamped text that is "
    let prefixAttr = NSAttributedString(string: prefix, attributes: [.font: font, .foregroundColor: UIColor.black])
    let prefixLine = CTLineCreateWithAttributedString(prefixAttr)
    let prefixW = CGFloat(CTLineGetTypographicBounds(prefixLine, nil, nil, nil))
    let baselineY = blinkBaseline(font: font, lineHeight: 18, scale: Double(scale))

    // Reference: cmap glyph for U+2026 drawn at prefixW on Blink's baseline.
    var codeUnit: UniChar = 0x2026
    var cmapGlyph: CGGlyph = 0
    XCTAssertTrue(CTFontGetGlyphsForCharacters(ctFont, &codeUnit, &cmapGlyph, 1))
    var adv = CGSize.zero
    CTFontGetAdvancesForGlyphs(ctFont, .horizontal, &cmapGlyph, &adv, 1)
    let ellipsisRange = (prefixW - 0.5)...(prefixW + adv.width + 2.0)

    let want = try inkCentroid(size: boxSize, scale: scale, xRange: ellipsisRange) { ctx in
      ctx.saveGState()
      ctx.textMatrix = .identity
      ctx.translateBy(x: 0, y: boxSize.height)
      ctx.scaleBy(x: 1, y: -1)
      ctx.setFillColor(UIColor.black.cgColor)
      var pos = CGPoint(x: prefixW, y: boxSize.height - baselineY)
      CTFontDrawGlyphs(ctFont, &cmapGlyph, &pos, 1, ctx)
      ctx.restoreGState()
    }

    let got = try inkCentroid(size: boxSize, scale: scale, xRange: ellipsisRange) { _ in
      label.draw(label.bounds)
    }

    XCTAssertEqual(
      got.y,
      want.y,
      accuracy: 0.25,
      "Inserted ellipsis Y centroid=\(got.y) vs cmap midline glyph=\(want.y) (diff=\(got.y - want.y) CSS px)"
    )
    XCTAssertEqual(
      got.x,
      want.x,
      accuracy: 0.3,
      "Inserted ellipsis X centroid=\(got.x) vs cmap midline glyph=\(want.x) (diff=\(got.x - want.x) CSS px)"
    )
  }

  /// Single-line BakeText must not systematically quantize glyph X positions left by -0.5 dev px
  /// relative to unquantized CoreText/HarfBuzz positioning (which caused "Fixed" at 3x to exceed
  /// the 0.34 CSS px horizontal ink-shift tolerance).
  func testSingleLineHorizontalCentroidMatchesUnquantizedCoreTextAt3x() throws {
    let scale: CGFloat = 3.0
    for (text, size, lh, boxW, boxH) in [
      ("Weekly summary", Float(14), Float(20), CGFloat(112), CGFloat(20)),
      ("Fixed", Float(12), Float(0), CGFloat(30), CGFloat(52.0 / 3.0)),
    ] {
      let boxSize = CGSize(width: boxW, height: boxH)
      let label = BakeText(frame: CGRect(origin: .zero, size: boxSize))
      var meta = bake_text_meta()
      meta.argb = 0xFF00_0000
      meta.font_size = size
      meta.weight = 400
      meta.line_height = lh
      label.applyFrame(CGRect(origin: .zero, size: boxSize))
      label.applyText(text, meta: meta)
      label.contentScaleFactor = scale

      let font = try XCTUnwrap(label.font)
      let attr = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: UIColor.black])
      let line = CTLineCreateWithAttributedString(attr)
      let m = BakeTextMeasure.metrics(font as CTFont, scale: Double(scale))
      let baselineY = lh > 0.5
        ? blinkBaseline(font: font, lineHeight: CGFloat(lh), scale: Double(scale))
        : CGFloat(m.ascent)

      let want = try inkCentroid(size: boxSize, scale: scale) { ctx in
        ctx.saveGState()
        ctx.setShouldSubpixelPositionFonts(true)
        ctx.setShouldSubpixelQuantizeFonts(false)
        ctx.textMatrix = .identity
        ctx.translateBy(x: 0, y: boxSize.height)
        ctx.scaleBy(x: 1, y: -1)
        ctx.textPosition = CGPoint(x: 0, y: boxSize.height - baselineY)
        CTLineDraw(line, ctx)
        ctx.restoreGState()
      }
      let got = try inkCentroid(size: boxSize, scale: scale) { ctx in
        label.layer.render(in: ctx)
      }
      XCTAssertEqual(
        got.x,
        want.x,
        accuracy: 0.08,
        "\(text): BakeText centroidX=\(got.x) vs unquantized CoreText=\(want.x) (diff=\(got.x - want.x) CSS px)"
      )
    }
  }

  func testRecycledNumericLabelsKeepTheirInkCenteredAt3x() throws {
    BakeFontRegistry.setDefaultFamily(nil)
    let scale: CGFloat = 3
    for (align, width, size, strings) in [
      (1, 68, 12, ["-14.36%", "-2.54%", "+4.88%"]),
      (2, 104, 16, ["$16.07", "$1,443.31", "$8,504.42"]),
    ] {
      let box = CGRect(x: 0, y: 0, width: CGFloat(width), height: 20)
      let label = BakeText(frame: box)
      label.contentScaleFactor = scale
      var meta = bake_text_meta()
      meta.argb = 0xFF00_0000
      meta.font_size = Float(size)
      meta.weight = 600
      meta.text_align = UInt8(align)
      for text in strings {
        label.applyText(text, meta: meta)
        let font = try XCTUnwrap(label.font)
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
        let remaining = box.width - CTLineGetTypographicBounds(line, nil, nil, nil)
        let want = try inkCentroid(size: box.size, scale: scale) { ctx in
          ctx.setShouldSubpixelPositionFonts(true)
          ctx.setShouldSubpixelQuantizeFonts(false)
          ctx.textMatrix = .identity
          ctx.translateBy(x: 0, y: box.height)
          ctx.scaleBy(x: 1, y: -1)
          ctx.textPosition = CGPoint(x: align == 1 ? remaining / 2 : remaining, y: 4)
          CTLineDraw(line, ctx)
        }
        let got = try inkCentroid(size: box.size, scale: scale) { ctx in label.layer.render(in: ctx) }
        XCTAssertEqual(got.x, want.x, accuracy: 0.08, text)
      }
    }
  }

  func testBoxShadowDoesNotDoubleApplyAlphaAndUsesHalfBlurSigma() {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 84, height: 42))
    var vis = bake_applied_visual()
    vis.opacity = 1.0
    vis.bg_argb = 0xFFFF_FFFF
    vis.shadow.color_argb = 0x290F_172A // alpha 0x29 (~0.16)
    vis.shadow.offset_x = 0
    vis.shadow.offset_y = 3
    vis.shadow.radius = 3 // Display-list sigma for a 6pt blur.
    vis.shadow.opacity = 0.16
    view.applyVisual(vis)

    XCTAssertEqual(view.layer.shadowOpacity, 0.16, accuracy: 0.005)
    let shadowColorAlpha = view.layer.shadowColor?.alpha ?? 0
    XCTAssertEqual(shadowColorAlpha, 1.0, accuracy: 0.01, "CALayer.shadowColor must be opaque RGB so shadowOpacity does not double-apply alpha")
    XCTAssertEqual(view.layer.shadowRadius, 3.0, accuracy: 0.01, "CALayer.shadowRadius is Gaussian sigma = CSS blur * 0.5")
    XCTAssertEqual(view.layer.shadowOffset, CGSize(width: 0, height: 3))
  }

  func testRootViewDefaultCanvasIsWhiteInDarkMode() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let darkTraits = UITraitCollection(userInterfaceStyle: .dark)
    let resolved = root.backgroundColor?.resolvedColor(with: darkTraits)
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    XCTAssertTrue(resolved?.getRed(&r, green: &g, blue: &b, alpha: &a) == true)
    XCTAssertEqual(r, 1.0, accuracy: 0.01, "Default page canvas without dark color-scheme must be white like Chromium")
    XCTAssertEqual(g, 1.0, accuracy: 0.01)
    XCTAssertEqual(b, 1.0, accuracy: 0.01)
  }

  /// A single-line `numberOfLines=1` / `text-overflow: ellipsis` label whose box width was
  /// rounded down to the device pixel grid (up to ~0.5 pt narrower than CoreText's unrounded
  /// advance, e.g. 72.333 pt vs 72.516 pt for "src / App.tsx" at 3x) must render the full string
  /// without inserting a false ellipsis, while genuinely overflowing widths still truncate.
  func testSingleLineEllipsisDoesNotTruncateSubpixelSnappedWidth() throws {
    let scale: CGFloat = 3.0
    let text = "src / App.tsx"
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 13
    meta.weight = 700
    meta.max_lines = 1
    meta.text_overflow = 1
    meta.line_height = 18

    let probe = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 18))
    probe.applyFrame(probe.frame)
    probe.applyText(text, meta: meta)
    let font = try XCTUnwrap(probe.font)
    let attr = NSAttributedString(string: text, attributes: [.font: font])
    let advance = CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attr), nil, nil, nil)
    let snappedW = CGFloat((advance * Double(scale)).rounded(.down) / Double(scale))
    XCTAssertLessThan(Double(snappedW), advance, "snapped width must be slightly narrower than unrounded advance")

    let label = BakeText(frame: CGRect(x: 0, y: 0, width: snappedW, height: 18))
    label.contentScaleFactor = scale
    label.applyFrame(label.frame)
    label.applyText(text, meta: meta)
    XCTAssertEqual(
      label.text,
      text,
      "Subpixel-snapped width (\(snappedW) vs \(advance)) must not falsely truncate with ellipsis"
    )

    // Genuinely overflowing width must still truncate with a trailing ellipsis.
    let narrow = BakeText(frame: CGRect(x: 0, y: 0, width: snappedW - 20, height: 18))
    narrow.contentScaleFactor = scale
    narrow.applyFrame(narrow.frame)
    narrow.applyText(text, meta: meta)
    XCTAssertTrue(
      (narrow.text ?? "").hasSuffix("…"),
      "Genuinely overflowing single-line label must still truncate with ellipsis (got \(narrow.text ?? "nil"))"
    )
  }

  /// A multi-line `numberOfLines > 1` label (e.g. `numberOfLines={2}`) whose text wraps across
  /// two lines without overflowing must wrap onto line 2 rather than being hijacked by the
  /// single-line CoreText fast path and clipped on line 1.
  func testMultiLineMaxLinesWrapsInsteadOfClippingOnSingleLine() throws {
    let scale: CGFloat = 3.0
    let text = "Port ChatShellHeader and connection pill integration"
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 12
    meta.weight = 400
    meta.max_lines = 2
    meta.text_overflow = 1
    meta.line_height = 16

    let boxSize = CGSize(width: 260.667, height: 32)
    let label = BakeText(frame: CGRect(origin: .zero, size: boxSize))
    label.contentScaleFactor = scale
    label.applyFrame(label.frame)
    label.applyText(text, meta: meta)

    // The letters of this font are higher than the line, so the second view of the label draws them.
    let second = try XCTUnwrap(label.overflowTextView)
    let shown = try inkOfHalves(boxSize, scale: scale) { ctx in
      label.draw(label.bounds)
      ctx.translateBy(x: second.frame.minX, y: second.frame.minY)
      second.draw(second.bounds)
    }
    XCTAssertGreaterThan(shown.upper, 100, "line 1")
    XCTAssertGreaterThan(shown.lower, 100, "line 2 in the lower half of a label with numberOfLines = 2")
    // Without the second view nothing is there, so the two numbers above are of what it draws.
    let alone = try inkOfHalves(boxSize, scale: scale) { _ in label.draw(label.bounds) }
    print("PARITY541 with the second view \(shown), the label alone \(alone)")
    XCTAssertEqual(alone.upper + alone.lower, 0, "the label alone")
  }

  /// The ink in the upper and in the lower half of what `draw` draws.
  private func inkOfHalves(
    _ size: CGSize, scale: CGFloat, draw: (CGContext) -> Void
  ) throws -> (upper: Double, lower: Double) {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: size, format: format).image { draw($0.cgContext) }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    let copy = try XCTUnwrap(CGContext(
      data: &rgba, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    copy.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    let ink = { (rows: Range<Int>) in
      rows.reduce(0.0) { sum, y in (0..<width).reduce(sum) { $0 + Double(rgba[(y * width + $1) * 4 + 3]) / 255 } }
    }
    return (ink(0..<(height / 2)), ink((height / 2)..<height))
  }

  /// Regression test for streaming text growing from 1 line -> 2+ lines:
  /// When `BakeText` starts as a single-line box (`hasAppliedLineHeight = false`, `lastWasPlainText = true`)
  /// and subsequently receives longer streaming text + a taller multi-line frame, `applyFrame` / `applyText`
  /// must transition to multi-line paragraph line-height and `effectiveDrawTextRect` must NEVER apply the
  /// single-line centering delta (which shifted the whole multi-line block upward by ~10pt and sliced the top
  /// half of line 1 off).
  func testStreamingTextGrowingFromSingleLineToMultiLineDoesNotClipTopLine() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 320, height: 22))
    var meta = bake_text_meta()
    meta.argb = 0xFFFFFFFF
    meta.font_size = 15
    meta.weight = 400
    meta.line_height = 22
    meta.max_lines = 0

    // Frame 1: single-line streaming prefix
    label.applyFrame(CGRect(x: 0, y: 0, width: 320, height: 22))
    label.applyText("나는 OpenAI", meta: meta)

    // Frame 2: streaming grows to 2 lines (same meta, taller frame)
    let twoLineText = "나는 OpenAI의 언어 모델이고, 나를 실행하는 서버와 이 앱의 프런트엔드 스택은 별개야."
    label.applyText(twoLineText, meta: meta)
    label.applyFrame(CGRect(x: 0, y: 0, width: 320, height: 44))

    let drawRect = label.effectiveDrawTextRect(for: label.bounds)
    // Half-leading shift for 15pt font in 22pt lineHeight is only ~-2pt, NOT -11pt!
    XCTAssertGreaterThan(
      drawRect.origin.y,
      -5.0,
      "Multi-line streaming BakeText drawRect.origin.y=\(drawRect.origin.y) must not shift upward and slice line 1"
    )
    XCTAssertNotNil(
      label.attributedText,
      "Multi-line streaming BakeText must upgrade from plain text to attributed lineHeight once frame grows past 1 line"
    )
  }

  /// Regression test for the `blank` template counter on iOS: when `BakeOverflowTextView` owns
  /// rendering (`super.textColor == .clear`) and `applyText` updates the string with an identical
  /// `bake_text_meta`, the overflow overlay must be invalidated so pixels repaint instead of
  /// staying frozen on the old glyph while `UILabel.text` / VoiceOver updates.
  func testOverflowTextOverlayRedrawsWhenPlainTextChangesWithSameMeta() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 40, height: 28))
    var meta = bake_text_meta()
    meta.argb = 0xFF27_211D
    meta.font_size = 24
    meta.weight = 600
    meta.text_align = 1

    label.applyFrame(CGRect(x: 0, y: 0, width: 40, height: 28))
    label.applyText("0", meta: meta)

    let overlay = try XCTUnwrap(
      label.subviews.first { String(describing: type(of: $0)).contains("BakeOverflowTextView") },
      "24pt counter in 28pt box should allocate BakeOverflowTextView"
    )
    overlay.layer.displayIfNeeded()
    XCTAssertFalse(overlay.layer.needsDisplay())

    // Update counter text with identical style meta (0 -> 3)
    label.applyText("3", meta: meta)
    XCTAssertEqual(label.text, "3")
    XCTAssertTrue(
      overlay.layer.needsDisplay(),
      "BakeOverflowTextView must be marked needsDisplay when plain text changes with identical meta"
    )
  }

  func testOverflowTextOverlayRedrawsWhenClampedTextChangesWithSameMeta() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 200, height: 28))
    var meta = bake_text_meta()
    meta.argb = 0xFF27_211D
    meta.font_size = 24
    meta.weight = 600
    meta.max_lines = 1
    meta.text_overflow = 1

    label.applyFrame(CGRect(x: 0, y: 0, width: 200, height: 28))
    label.applyText("0", meta: meta)

    let overlay = try XCTUnwrap(
      label.subviews.first { String(describing: type(of: $0)).contains("BakeOverflowTextView") },
      "24pt unclamped single-line label in 28pt box should allocate BakeOverflowTextView"
    )
    overlay.layer.displayIfNeeded()
    XCTAssertFalse(overlay.layer.needsDisplay())

    // Same-meta update along the `lastMaxLines > 0 && lastEllipsis` fast path while still unclamped
    label.applyText("3", meta: meta)
    XCTAssertEqual(label.text, "3")
    XCTAssertTrue(
      overlay.layer.needsDisplay(),
      "BakeOverflowTextView must be marked needsDisplay when unclamped text changes along the ellipsis fast path"
    )

    // Transitioning from unclamped to clamped must tear down the overlay and restore UILabel textColor
    label.applyText("A very long label that definitely overflows 200pt width", meta: meta)
    XCTAssertNil(
      overlay.superview,
      "BakeOverflowTextView must be removed once clampedPrefix becomes non-nil"
    )
    XCTAssertNotEqual(
      label.textColor,
      .clear,
      "UILabel.textColor must be restored when BakeOverflowTextView is torn down"
    )
  }
}
#endif
