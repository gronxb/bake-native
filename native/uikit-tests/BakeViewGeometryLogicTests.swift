@testable import BakeNativeKit
import CBakeNativeRust
import CoreGraphics
import Foundation
import XCTest

final class BakeViewGeometryLogicTests: XCTestCase {
  func testARGBComponentsUnpacksAllChannels() {
    let c = BakeViewARGBComponents(argb: 0x80_FF_7F_00)
    XCTAssertEqual(c.alphaByte, 0x80)
    XCTAssertEqual(c.redByte, 0xFF)
    XCTAssertEqual(c.greenByte, 0x7F)
    XCTAssertEqual(c.blueByte, 0x00)
    XCTAssertEqual(c.a, 128.0 / 255.0, accuracy: 1e-6)
    XCTAssertEqual(c.r, 1.0, accuracy: 1e-6)
    XCTAssertEqual(c.g, 127.0 / 255.0, accuracy: 1e-6)
    XCTAssertEqual(c.b, 0.0, accuracy: 1e-6)
  }

  func testFontWeightBucketAndCacheKeyPacking() {
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 0), .ultraLight)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 150), .ultraLight)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 151), .thin)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 400), .regular)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 500), .medium)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 600), .semibold)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 700), .bold)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 850), .heavy)
    XCTAssertEqual(BakeViewFontWeightBucket(weight: 900), .black)

    let regular = bakeFontCacheKey(size: 16, weight: 400, italic: false)
    let italic = bakeFontCacheKey(size: 16, weight: 400, italic: true)
    let bold = bakeFontCacheKey(size: 16, weight: 700, italic: false)
    let bigger = bakeFontCacheKey(size: 16.5, weight: 400, italic: false)
    XCTAssertNotEqual(regular, italic)
    XCTAssertNotEqual(regular, bold)
    XCTAssertNotEqual(regular, bigger)

    let weights = (1...1000).map { bakeFontCacheKey(size: 16, weight: UInt16($0), italic: false) }
    XCTAssertEqual(Set(weights).count, 1000, "every weight has a key of its own")
    let numeric = (1...255).map { bakeFontCacheKey(size: 16, weight: 1, italic: false, fontVariantNumeric: $0) }
    XCTAssertTrue(Set(numeric).subtracting([weights[0]]).isDisjoint(with: weights), "no weight reads as a numeric variant")

    // Every size of the core has a key of its own (#620), and the noise of a `Double` does not make a second one.
    let near = [Float(13.2), Float(13.2).nextUp, 13.25, 13.3, 65_535, 65_536, 100_000]
    XCTAssertEqual(Set(near.map { bakeFontCacheKey(size: CGFloat($0), weight: 400, italic: false) }).count, near.count)
    let noisy = 13.2 + 1e-9
    XCTAssertNotEqual(noisy, 13.2, "SETUP: two values")
    XCTAssertEqual(
      bakeFontCacheKey(size: noisy, weight: 400, italic: false), bakeFontCacheKey(size: 13.2, weight: 400, italic: false)
    )
    XCTAssertEqual(bakeFontSize(noisy), Float(13.2))
    let largest = bakeFontCacheKey(size: CGFloat(Float.greatestFiniteMagnitude), weight: .max, italic: true, fontVariantNumeric: .max)
    XCTAssertEqual(largest >> 25, UInt64(Float.greatestFiniteMagnitude.bitPattern), "the size keeps all its bits")

    // Non-finite and <= 0 sizes clamp safely to 1pt without trapping.
    let minKey = bakeFontCacheKey(size: 1, weight: 400, italic: false)
    XCTAssertEqual(bakeFontCacheKey(size: -10, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: 0, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: .nan, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: .infinity, weight: 400, italic: false), minKey)
  }

  func testDisplayListContourBuildsTheBorderAndPaddingPaths() throws {
    var words = [UInt32](repeating: 0, count: 32)
    words[0] = 1
    words[1] = 1
    words[16] = 9
    words[24..<32] = [2, 8, 2, 8, 2, 8, 2, 8].map { Float($0).bitPattern }[...]
    let edge = try words.withUnsafeBytes { bytes in
      try XCTUnwrap(BakePaintSpan(bytes, count: 2)).box().borderPaint
    }
    XCTAssertTrue(edge.unequal)
    let rect = CGRect(x: 8, y: 2, width: 44, height: 36)
    let path = edge.path(in: rect)
    XCTAssertEqual(path.boundingBoxOfPath, rect)
    XCTAssertFalse(path.contains(CGPoint(x: 8.1, y: 2.1)))
    XCTAssertTrue(path.contains(CGPoint(x: 8.1, y: 10)))
    let bounds = CGRect(x: 0, y: 0, width: 60, height: 40)
    let ring = edge.ring(bake_applied_visual(), bounds: bounds, edge: rect)
    XCTAssertTrue(ring.contains(CGPoint(x: 5, y: 20), using: .evenOdd))
    XCTAssertFalse(ring.contains(CGPoint(x: 30, y: 20), using: .evenOdd))
  }

  func testTransformOriginPivotMathAndStickyResolution() {
    XCTAssertEqual(BakeViewTransformMath.anchorPoint(oxPercent: 50, oyPercent: 50), CGPoint(x: 0.5, y: 0.5))
    XCTAssertEqual(BakeViewTransformMath.anchorPoint(oxPercent: .nan, oyPercent: .infinity), CGPoint(x: 0.5, y: 0.5))

    let frame = CGRect(x: 20, y: 30, width: 100, height: 40)
    XCTAssertEqual(
      BakeViewTransformMath.layerPosition(forFrame: frame, anchor: CGPoint(x: 0, y: 1)),
      CGPoint(x: 20, y: 70)
    )

    // Pin to the left and bottom. The x offset stops at the containing block.
    var sticky = BakeStickyConstraint()
    sticky.edge_mask = 8 | 4
    sticky.flow_x = 20
    sticky.flow_y = 300
    sticky.flow_w = 40
    sticky.flow_h = 30
    sticky.limit_w = 100
    sticky.inset_bottom = 5
    let offset = bake_native_sticky_offset(sticky, 90, 10, 320, 240)
    XCTAssertEqual(offset.x, 40)
    XCTAssertEqual(offset.y, -85)

    // Pure translation + sticky combines cleanly.
    let translate = bake_transform2d(a: 1, b: 0, c: 0, d: 1, tx: 10, ty: -4)
    XCTAssertEqual(
      BakeViewTransformMath.resolve(transform: translate, stickyOffset: CGPoint(x: 5, y: 20)),
      .pureTranslation(dx: 15, dy: 16)
    )
    XCTAssertEqual(BakeViewTransformMath.resolve(transform: nil, stickyOffset: .zero), .identity)
    XCTAssertEqual(
      BakeViewTransformMath.resolve(transform: nil, stickyOffset: CGPoint(x: 0, y: 12)),
      .pureTranslation(dx: 0, dy: 12)
    )

    // Non-translation affine transform preserves linear matrix and combines sticky translation.
    let scale2 = bake_transform2d(a: 2, b: 0, c: 0, d: 2, tx: 4, ty: 6)
    if case let .affine(m) = BakeViewTransformMath.resolve(transform: scale2, stickyOffset: CGPoint(x: 10, y: -2)) {
      XCTAssertEqual(m.a, 2, accuracy: 1e-5)
      XCTAssertEqual(m.d, 2, accuracy: 1e-5)
      XCTAssertEqual(m.tx, 14, accuracy: 1e-5)
      XCTAssertEqual(m.ty, 4, accuracy: 1e-5)
    } else {
      XCTFail("Expected affine transform mode for scaled matrix")
    }

    // Transform equality check.
    let scaleSame = bake_transform2d(a: 2, b: 0, c: 0, d: 2, tx: 4, ty: 6)
    let scaleDifferent = bake_transform2d(a: 2.1, b: 0, c: 0, d: 2, tx: 4, ty: 6)
    XCTAssertTrue(BakeViewTransformMath.transformsEqual(scale2, scaleSame))
    XCTAssertFalse(BakeViewTransformMath.transformsEqual(scale2, scaleDifferent))
  }

  func testUniformRadiiPathsAndStructEquality() {
    var vis = bake_applied_visual()
    vis.radius_tl = 8
    vis.radius_tr = 8
    vis.radius_br = 8
    vis.radius_bl = 8
    XCTAssertTrue(vis.hasUniformCornerRadii)
    vis.radius_tr = 8.005
    XCTAssertTrue(vis.hasUniformCornerRadii)
    vis.radius_tr = 12
    XCTAssertFalse(vis.hasUniformCornerRadii)
    vis.radius_tr = 8
    vis.border_width = 4
    vis.border_widths = (2, 4, 2, 4)
    vis.border_argb = 0xFF00_0000
    vis.background_clip = 1
    // Visual geometry equality ignores opacity (layer-only) and catches geometry/decoration deltas.
    var vis2 = vis
    XCTAssertTrue(bakeVisualGeometryEqual(vis, vis2))
    vis2.opacity = 0.5
    XCTAssertTrue(bakeVisualGeometryEqual(vis, vis2))
    vis2.border_width = 6
    XCTAssertFalse(bakeVisualGeometryEqual(vis, vis2))

    var tm1 = bake_text_meta()
    tm1.font_size = 16
    tm1.weight = 600
    var tm2 = tm1
    XCTAssertTrue(bakeTextMetaEqual(tm1, tm2))
    tm2.letter_spacing = 1.0
    XCTAssertFalse(bakeTextMetaEqual(tm1, tm2))

    var bg1 = bake_bg_image_spec()
    bg1.size_mode = UInt8(BAKE_BG_SIZE_COVER)
    var bg2 = bg1
    XCTAssertTrue(bakeBgSpecsEqual(bg1, bg2))
    bg2.repeat_mode = UInt8(BAKE_BG_REPEAT_X)
    XCTAssertFalse(bakeBgSpecsEqual(bg1, bg2))
  }

  func testBackgroundImageLayoutCoverContainAndRepeat() {
    let bounds = CGRect(x: 0, y: 0, width: 200, height: 100)
    let nat = CGSize(width: 50, height: 50)

    // Cover: max(200/50, 100/50) = 4 -> 200x200, centered (pos 0.5, 0.5) -> (0, -50).
    var coverSpec = bake_bg_image_spec()
    coverSpec.size_mode = UInt8(BAKE_BG_SIZE_COVER)
    coverSpec.pos_x_pct = 0.5
    coverSpec.pos_y_pct = 0.5
    let cover = BakeViewBackgroundImageLayout.compute(spec: coverSpec, naturalSize: nat, bounds: bounds)
    XCTAssertEqual(cover?.tileSize, CGSize(width: 200, height: 200))
    XCTAssertEqual(cover?.origin, CGPoint(x: 0, y: -50))
    XCTAssertEqual(cover?.tileRects(), [CGRect(x: 0, y: -50, width: 200, height: 200)])

    // Contain with border insets: area = 180x80 -> scale min(180/50, 80/50) = 1.6 -> 80x80.
    var containSpec = bake_bg_image_spec()
    containSpec.size_mode = UInt8(BAKE_BG_SIZE_CONTAIN)
    containSpec.pos_x_pct = 0.5
    containSpec.pos_y_pct = 0.5
    let insets = BakeViewEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
    let contain = BakeViewBackgroundImageLayout.compute(spec: containSpec, naturalSize: nat, bounds: bounds, borderInsets: insets)
    XCTAssertEqual(contain?.tileSize, CGSize(width: 80, height: 80))
    XCTAssertEqual(contain?.origin, CGPoint(x: 60, y: 10))

    // Repeat both axes with 50x50 natural size in 200x100 -> 4 * 2 = 8 tiles.
    var repeatSpec = bake_bg_image_spec()
    repeatSpec.size_mode = UInt8(BAKE_BG_SIZE_AUTO)
    repeatSpec.width_auto = 1
    repeatSpec.height_auto = 1
    repeatSpec.repeat_mode = UInt8(BAKE_BG_REPEAT_BOTH)
    let tiled = BakeViewBackgroundImageLayout.compute(spec: repeatSpec, naturalSize: nat, bounds: bounds)
    XCTAssertEqual(tiled?.tileRects().count, 8)

    // Invalid bounds / naturalSize / zero area return nil.
    XCTAssertNil(BakeViewBackgroundImageLayout.compute(spec: coverSpec, naturalSize: .zero, bounds: bounds))
    XCTAssertNil(BakeViewBackgroundImageLayout.compute(spec: coverSpec, naturalSize: nat, bounds: .zero))
    XCTAssertNil(
      BakeViewBackgroundImageLayout.compute(
        spec: coverSpec,
        naturalSize: nat,
        bounds: bounds,
        borderInsets: BakeViewEdgeInsets(top: 60, left: 0, bottom: 60, right: 0)
      )
    )
  }

  func testImageContentLayoutObjectFitModesAndInsets() {
    var spec = bake_image_spec(
      object_fit: 1, // contain
      pos_x_pct: 0.5,
      pos_x_px: 0,
      pos_y_pct: 0.5,
      pos_y_px: 0,
      inset_top: 10,
      inset_right: 10,
      inset_bottom: 10,
      inset_left: 10
    )
    let bounds = CGRect(x: 0, y: 0, width: 120, height: 120)
    let contain = BakeViewImageContentLayout.compute(
      spec: spec,
      bounds: bounds,
      naturalSize: CGSize(width: 200, height: 100),
      outerCornerRadius: 16
    )
    XCTAssertEqual(contain.clipFrame, CGRect(x: 10, y: 10, width: 100, height: 100))
    XCTAssertEqual(contain.clipCornerRadius, 6)
    XCTAssertEqual(contain.imageFrame, CGRect(x: 0, y: 25, width: 100, height: 50))

    // scale-down does not upscale a smaller natural image.
    spec.object_fit = 4
    let scaleDown = BakeViewImageContentLayout.compute(
      spec: spec,
      bounds: bounds,
      naturalSize: CGSize(width: 40, height: 20),
      outerCornerRadius: 16
    )
    XCTAssertEqual(scaleDown.imageFrame, CGRect(x: 30, y: 40, width: 40, height: 20))
  }
}
