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
        scale: 1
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
        scale: 1
      )
    }
    XCTAssertNotNil(bakeAuxSuperlayerDecorations(of: input).first)
    input.clearEffectsBitmap()
    XCTAssertTrue(bakeAuxSuperlayerDecorations(of: input).isEmpty)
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
