import XCTest
@testable import BakeNativeKit
#if canImport(UIKit)
import UIKit
import CBakeNativeRust
#endif

final class BakeFontFaceAndEffectsTests: XCTestCase {
  func testParseBakeTextShadows() {
    let parsed = parseBakeTextShadows("1.000,2.500,4.000,2164195328;-2.000,0.000,0.000,4278190335")
    XCTAssertEqual(parsed.count, 2)
    XCTAssertEqual(parsed[0].dx, 1.0, accuracy: 0.001)
    XCTAssertEqual(parsed[0].dy, 2.5, accuracy: 0.001)
    XCTAssertEqual(parsed[0].blur, 4.0, accuracy: 0.001)
    XCTAssertEqual(parsed[0].argb, 2164195328)
    XCTAssertEqual(parsed[1].dx, -2.0, accuracy: 0.001)
    XCTAssertEqual(parsed[1].argb, 4278190335)
    XCTAssertTrue(parseBakeTextShadows("").isEmpty)
  }

  func testParseCssFontWeightRange() {
    XCTAssertEqual(parseCssFontWeightRange("400").0, 400)
    XCTAssertEqual(parseCssFontWeightRange("400").1, 400)
    XCTAssertEqual(parseCssFontWeightRange("100 900").0, 100)
    XCTAssertEqual(parseCssFontWeightRange("100 900").1, 900)
    XCTAssertEqual(parseCssFontWeightRange("bold").0, 700)
    XCTAssertEqual(parseCssFontWeightRange("normal").1, 400)
    XCTAssertEqual(parseCssFontWeightRange(nil).0, 400)
  }

  func testParseCssUnicodeRanges() {
    let ranges = parseCssUnicodeRanges("font-family: \"Mixed\"; unicode-range: U+30-39, U+4??, U+0020;")
    XCTAssertEqual(ranges, [0x30...0x39, 0x400...0x4FF, 0x20...0x20])
    XCTAssertTrue(parseCssUnicodeRanges("font-family: \"Plain\";").isEmpty)
  }

  func testParseCssFamilyList() {
    XCTAssertEqual(
      parseCssFamilyList("\"Bake Face\", 'Bake Parity Sans', sans-serif"),
      ["Bake Face", "Bake Parity Sans", "sans-serif"]
    )
  }

  func testMatchCssFontFacesWeightAndOrder() {
    let reg = BakeFontFaceRule(
      family: "Bake Face", familyLower: "bake face",
      weightMin: 400, weightMax: 400, italic: false,
      unicodeRanges: [], fileURL: nil, isVariable: false, order: 0
    )
    let bold = BakeFontFaceRule(
      family: "Bake Face", familyLower: "bake face",
      weightMin: 700, weightMax: 700, italic: false,
      unicodeRanges: [], fileURL: nil, isVariable: false, order: 1
    )
    let matchedSemi = matchCssFontFaces(candidates: [reg, bold], targetWeight: 600, italic: false)
    XCTAssertEqual(matchedSemi.first?.weightMin, 700)

    let matchedMid = matchCssFontFaces(candidates: [reg, bold], targetWeight: 500, italic: false)
    XCTAssertEqual(matchedMid.first?.weightMin, 400)

    // Segmented faces with identical weight range return last-declared first per CSS Fonts 4 §4.5.
    let seg1 = BakeFontFaceRule(
      family: "Mixed", familyLower: "mixed",
      weightMin: 400, weightMax: 400, italic: false,
      unicodeRanges: [0x0...0x7F], fileURL: nil, isVariable: false, order: 0
    )
    let seg2 = BakeFontFaceRule(
      family: "Mixed", familyLower: "mixed",
      weightMin: 400, weightMax: 400, italic: false,
      unicodeRanges: [0x30...0x39], fileURL: nil, isVariable: false, order: 1
    )
    let segMatch = matchCssFontFaces(candidates: [seg1, seg2], targetWeight: 400, italic: false)
    XCTAssertEqual(segMatch.map(\.order), [1, 0])
  }

  @MainActor
  func testHasCustomMatchRespectsDefaultFamilyAndNonAsciiFallback() {
    let reg = BakeFontFaceRegistry()
    reg.registerRules([
      BakeFontFaceRule(
        family: "Bake Parity Sans", familyLower: "bake parity sans",
        weightMin: 1, weightMax: 1000, italic: false,
        unicodeRanges: [], fileURL: nil, isVariable: true, order: 0
      ),
      BakeFontFaceRule(
        family: "Bake Parity Hebrew", familyLower: "bake parity hebrew",
        weightMin: 400, weightMax: 400, italic: false,
        unicodeRanges: [], fileURL: nil, isVariable: false, order: 1
      ),
      BakeFontFaceRule(
        family: "Bake Face", familyLower: "bake face",
        weightMin: 400, weightMax: 400, italic: false,
        unicodeRanges: [], fileURL: nil, isVariable: false, order: 2
      ),
    ])
    XCTAssertFalse(reg.hasCustomMatch(familiesCSV: "Bake Parity Sans, sans-serif", defaultFamily: "Bake Parity Sans", text: "Hello"))
    XCTAssertFalse(reg.hasCustomMatch(familiesCSV: "Bake Parity Sans, Bake Parity Hebrew", defaultFamily: "Bake Parity Sans", text: "ASCII only"))
    XCTAssertTrue(reg.hasCustomMatch(familiesCSV: "Bake Parity Sans, Bake Parity Hebrew", defaultFamily: "Bake Parity Sans", text: "שלום"))
    XCTAssertTrue(reg.hasCustomMatch(familiesCSV: "Bake Face, sans-serif", defaultFamily: "Bake Parity Sans", text: "Hello"))
  }

#if canImport(UIKit)
  @MainActor
  func testScrollViewSuperlayerEffectsIgnoreContentOffsetAndHideOuterRing() {
    let container = UIView(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
    let sv = BakeScrollView(frame: CGRect(x: 20, y: 30, width: 160, height: 120))
    container.addSubview(sv)

    var vis = bake_applied_visual()
    vis.bg_argb = 0xFFFFFFFF
    vis.border_argb = 0x33000000
    vis.border_width = 1
    vis.border_curve = 0x02 // outer ring flag
    vis.opacity = 1
    sv.applyVisual(vis)

    let rgba: [UInt8] = [255, 0, 0, 255]
    rgba.withUnsafeBufferPointer { buf in
      sv.applyEffectsBitmap(
        padLeft: 8,
        padTop: 8,
        padRight: 8,
        padBottom: 8,
        widthPx: 1,
        heightPx: 1,
        rgba: buf.baseAddress!,
        rgbaLen: buf.count,
        scale: 1,
        suppressChildren: false
      )
    }

    sv.contentOffset = CGPoint(x: 0, y: 45)
    sv.layoutSubviews()

    let state = bakeAuxState(for: sv, create: false)
    XCTAssertNotNil(state?.effectsHostLayer)
    XCTAssertTrue(state?.effectsHostLayer?.superlayer === container.layer)
    XCTAssertEqual(state?.effectsHostLayer?.bounds, CGRect(x: 0, y: 0, width: 160, height: 120))
    XCTAssertEqual(state?.outerRingLayer?.isHidden, true)

    sv.clearEffectsBitmap()
    XCTAssertNil(bakeAuxState(for: sv, create: false)?.effectsHostLayer)
  }

  @MainActor
  func testSvgViewRasterizesPolylineSynchronouslyWithBakeSvg() {
    let svg = BakeSvgView(frame: .zero)
    svg.applyFrame(CGRect(x: 0, y: 0, width: 96, height: 32))
    svg.applySvg(
      "<svg width=\"96\" height=\"32\" viewBox=\"0 0 96 32\" fill=\"none\"><polyline points=\"0,16 48,4 96,28\" stroke=\"#22c55e\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/></svg>"
    )
    let imgView = svg.subviews.compactMap { $0 as? UIImageView }.first
    XCTAssertNotNil(imgView?.image)
    XCTAssertEqual(imgView?.isHidden, false)
    XCTAssertEqual(imgView?.image?.size.width ?? 0, 96, accuracy: 0.5)
    XCTAssertEqual(imgView?.image?.size.height ?? 0, 32, accuracy: 0.5)
  }

  @MainActor
  func testGaussianBackdropBlurDiffusesSharpEdgePreservingSize() {
    // 20x20 image with left half black and right half white.
    let w = 20, h = 20
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    for y in 0..<h {
      for x in 0..<w {
        let i = (y * w + x) * 4
        let v: UInt8 = x >= 10 ? 255 : 0
        rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255
      }
    }
    let src = rgba.withUnsafeBufferPointer { buf in
      makeBakePremulCGImage(widthPx: w, heightPx: h, rgba: buf.baseAddress!, rgbaLen: buf.count)
    }
    XCTAssertNotNil(src)
    let blurred = src.flatMap { bakeApplyGaussianBlur(to: $0, radiusPt: 4, scale: 1) }
    XCTAssertEqual(blurred?.width, w)
    XCTAssertEqual(blurred?.height, h)
  }

  func testMirrorPadReflectsEdgesLikeSkiaMirror() {
    // 4x4 gradient image where pixel (x, y) has R = x*60, G = y*60, B = 0, A = 255.
    let w = 4
    let h = 4
    var rgba = [UInt8](repeating: 255, count: w * h * 4)
    for y in 0..<h {
      for x in 0..<w {
        let i = (y * w + x) * 4
        rgba[i] = UInt8(x * 60)
        rgba[i + 1] = UInt8(y * 60)
        rgba[i + 2] = 0
        rgba[i + 3] = 255
      }
    }
    let src = rgba.withUnsafeBufferPointer { buf in
      makeBakePremulCGImage(widthPx: w, heightPx: h, rgba: buf.baseAddress!, rgbaLen: buf.count)
    }
    guard let src, let padded = bakeMirrorPad(src, padPx: 2) else {
      XCTFail("Expected mirror-padded image")
      return
    }
    XCTAssertEqual(padded.pad, 2)
    XCTAssertEqual(padded.image.width, 8)
    XCTAssertEqual(padded.image.height, 8)
    var out = [UInt8](repeating: 0, count: 8 * 8 * 4)
    let ctx = CGContext(
      data: &out,
      width: 8,
      height: 8,
      bitsPerComponent: 8,
      bytesPerRow: 8 * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
    ctx?.draw(padded.image, in: CGRect(x: 0, y: 0, width: 8, height: 8))
    // Top-left pixel of original (x=0, y=0 -> R=0, G=0) sits at (2, 2); mirrored 1px left is (1, 2)
    // which must equal original (0, 0), and 2px left is (0, 2) which must equal original (1, 0) (R=60).
    XCTAssertEqual(out[(2 * 8 + 1) * 4], 0)
    XCTAssertEqual(out[(2 * 8 + 0) * 4], 60)
    // Right edge of original (x=3 -> R=180) sits at (5, 2); mirrored 1px right at (6, 2) = 180,
    // and 2px right at (7, 2) = original x=2 (R=120).
    XCTAssertEqual(out[(2 * 8 + 6) * 4], 180)
    XCTAssertEqual(out[(2 * 8 + 7) * 4], 120)

    // Padding larger than image dimension (padPx=6 > w=4) must tile periodically without truncation.
    guard let deep = bakeMirrorPad(src, padPx: 6) else {
      XCTFail("Expected deep periodic mirror-padded image")
      return
    }
    XCTAssertEqual(deep.pad, 6)
    XCTAssertEqual(deep.image.width, 16)
    XCTAssertEqual(deep.image.height, 16)
    var deepOut = [UInt8](repeating: 0, count: 16 * 16 * 4)
    let deepCtx = CGContext(
      data: &deepOut,
      width: 16,
      height: 16,
      bitsPerComponent: 8,
      bytesPerRow: 16 * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
    deepCtx?.draw(deep.image, in: CGRect(x: 0, y: 0, width: 16, height: 16))
    // Row y=6 (original y=0) periodic mirror sequence across x=0..15: [2, 3, 3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0, 1] * 60.
    let expectedR: [UInt8] = [120, 180, 180, 120, 60, 0, 0, 60, 120, 180, 180, 120, 60, 0, 0, 60]
    for x in 0..<16 {
      XCTAssertEqual(deepOut[(6 * 16 + x) * 4], expectedR[x], "periodic mirror mismatch at x=\(x)")
    }

    // 1x1 viewport-corner sliver with max 192px padding stays fast (O(1) draws) and uniform.
    let onePx: [UInt8] = [29, 78, 216, 255]
    let sliverSrc = onePx.withUnsafeBufferPointer { buf in
      makeBakePremulCGImage(widthPx: 1, heightPx: 1, rgba: buf.baseAddress!, rgbaLen: buf.count)
    }
    guard let sliverSrc, let sliverPad = bakeMirrorPad(sliverSrc, padPx: 192) else {
      XCTFail("Expected 1x1 sliver mirror-padded image")
      return
    }
    XCTAssertEqual(sliverPad.image.width, 385)
    XCTAssertEqual(sliverPad.image.height, 385)
  }

  @MainActor
  func testTextInputSuperlayerEffectsMountBehindInputLayer() {
    let container = UIView(frame: CGRect(x: 0, y: 0, width: 240, height: 80))
    let input = BakeTextInput(frame: CGRect(x: 16, y: 16, width: 160, height: 32))
    container.addSubview(input)
    let rgba: [UInt8] = [0, 0, 0, 128]
    rgba.withUnsafeBufferPointer { buf in
      input.applyEffectsBitmap(
        padLeft: 3, padTop: 3, padRight: 3, padBottom: 3,
        widthPx: 1, heightPx: 1,
        rgba: buf.baseAddress!, rgbaLen: buf.count,
        scale: 1, suppressChildren: false
      )
    }
    XCTAssertNotNil(bakeAuxSuperlayerDecorations(of: input).first)
    input.clearEffectsBitmap()
    XCTAssertTrue(bakeAuxSuperlayerDecorations(of: input).isEmpty)
  }

  @MainActor
  func testBakeTextMultiFragmentClearsUnionBackground() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
    var vis = bake_applied_visual()
    vis.opacity = 1
    vis.bg_argb = 0xFF_FF_EE_AA
    label.applyVisual(vis)
    XCTAssertNotEqual(label.backgroundColor, .clear)
    label.setInlineFragments([
      BakeInlineFragment(x: 40, y: 0, w: 60, h: 20, insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0, text: "alpha"),
      BakeInlineFragment(x: 0, y: 20, w: 50, h: 20, insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0, text: "beta"),
    ])
    XCTAssertEqual(label.backgroundColor, .clear)
    label.setInlineFragments([])
    XCTAssertNotEqual(label.backgroundColor, .clear)
  }

  @MainActor
  func testBakeTextRoundedPillKeepsDescendersUnclipped() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 72, height: 20))
    var vis = bake_applied_visual()
    vis.opacity = 1
    vis.bg_argb = 0xFF_E5_E5_EA
    vis.radius_tl = 999
    vis.radius_tr = 999
    vis.radius_br = 999
    vis.radius_bl = 999
    vis.overflow_clip = 0
    label.applyVisual(vis)
    label.applyTextForTesting("gamma", fontSize: 16, lineHeight: 20)
    XCTAssertFalse(label.clipsToBounds)
    XCTAssertEqual(label.layer.cornerRadius, 10, accuracy: 0.01)
    XCTAssertNotNil(label.layer.backgroundColor)
    XCTAssertEqual(label.backgroundColor, .clear)
    XCTAssertTrue(
      label.subviews.contains { $0.frame.maxY > label.bounds.height },
      "Expected overflow text overlay to extend below bounds for hanging descenders"
    )
  }
#endif
}
