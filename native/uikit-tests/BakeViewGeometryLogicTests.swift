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

    // Non-finite and <= 0 sizes clamp safely to 1pt without trapping.
    let minKey = bakeFontCacheKey(size: 1, weight: 400, italic: false)
    XCTAssertEqual(bakeFontCacheKey(size: -10, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: 0, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: .nan, weight: 400, italic: false), minKey)
    XCTAssertEqual(bakeFontCacheKey(size: .infinity, weight: 400, italic: false), minKey)
  }

  func testClampedRadiusEdgeCases() {
    let box = CGRect(x: 0, y: 0, width: 100, height: 40)
    XCTAssertEqual(bakeClampedRadius(12, bounds: box), 12)
    XCTAssertEqual(bakeClampedRadius(999, bounds: box), 20)
    XCTAssertEqual(bakeClampedRadius(0, bounds: box), 0)
    XCTAssertEqual(bakeClampedRadius(-5, bounds: box), 0)
    XCTAssertEqual(bakeClampedRadius(.nan, bounds: box), 0)
    XCTAssertEqual(bakeClampedRadius(.infinity, bounds: box), 0)
    // Zero-sized bounds keep raw positive radius unclamped (matches UIKit initial layout).
    XCTAssertEqual(bakeClampedRadius(12, bounds: .zero), 12)
  }

  func testEllipticalRoundedRectPathScalesOversizedRadiiToFitBounds() {
    let rect = CGRect(x: 0, y: 0, width: 100, height: 50)
    // Sum of top radii is 160 > 100 and left radii is 100 > 50 -> factor f = 0.5.
    let path = bakeEllipticalRoundedRectPath(in: rect, (80, 50), (80, 50), (80, 50), (80, 50))
    let bbox = path.boundingBoxOfPath
    XCTAssertEqual(bbox.minX, 0, accuracy: 0.5)
    XCTAssertEqual(bbox.minY, 0, accuracy: 0.5)
    XCTAssertEqual(bbox.maxX, 100, accuracy: 0.5)
    XCTAssertEqual(bbox.maxY, 50, accuracy: 0.5)

    // Zero bounds and NaN/Inf radii produce a valid empty path without NaN.
    let emptyPath = bakeEllipticalRoundedRectPath(in: .zero, (.nan, .infinity), (10, 10), (-4, 5), (0, 0))
    XCTAssertFalse(emptyPath.boundingBoxOfPath.origin.x.isNaN)
    XCTAssertFalse(emptyPath.boundingBoxOfPath.size.width.isNaN)
  }

  func testRoundedRectPathClampsCornersAndHandlesZeroBounds() {
    let rect = CGRect(x: 10, y: 20, width: 80, height: 40)
    let path = bakeRoundedRectPath(in: rect, tl: 50, tr: .nan, br: -3, bl: 10)
    let bbox = path.boundingBoxOfPath
    XCTAssertEqual(bbox.minX, 10, accuracy: 0.5)
    XCTAssertEqual(bbox.minY, 20, accuracy: 0.5)
    XCTAssertEqual(bbox.maxX, 90, accuracy: 0.5)
    XCTAssertEqual(bbox.maxY, 60, accuracy: 0.5)
  }

  func testBorderPaddingBoxUnequalBorderAndOuterRingLogic() {
    var vis = bake_applied_visual()
    vis.border_width = 8
    vis.border_widths = (2, 8, 2, 8)
    vis.border_argb = 0xFF00_0000
    vis.border_style = 0 // solid
    vis.background_clip = 1 // padding-box
    vis.radius_tl = 12
    vis.radius_tr = 12
    vis.radius_br = 12
    vis.radius_bl = 12

    XCTAssertTrue(bakeHasUnequalSolidBorder(vis))
    let insets = bakeBorderEdgeInsets(vis)
    XCTAssertEqual(insets, BakeViewEdgeInsets(top: 2, left: 8, bottom: 2, right: 8))
    XCTAssertEqual(bakePaddingBoxEdgeInsets(vis), insets)

    let (tl, tr, br, bl) = bakePaddingBoxInnerRadii((12, 12, 12, 12), edgeInsets: insets, bounds: CGRect(x: 0, y: 0, width: 100, height: 40))
    XCTAssertEqual(tl.x, 4)
    XCTAssertEqual(tl.y, 10)
    XCTAssertEqual(tr.x, 4)
    XCTAssertEqual(br.y, 10)
    XCTAssertEqual(bl.x, 4)

    // Dashed border is never an unequal solid border.
    vis.border_style = 1
    XCTAssertFalse(bakeHasUnequalSolidBorder(vis))

    // Equal widths are not unequal.
    vis.border_style = 0
    vis.border_widths = (4, 4, 4, 4)
    XCTAssertFalse(bakeHasUnequalSolidBorder(vis))

    // Outer ring bit (0x02) and paint level bit (0x04).
    XCTAssertFalse(bakeIsOuterRing(vis))
    XCTAssertEqual(bakePaintLevel(vis), 0)
    vis.border_curve = 0x06
    vis.z_index = 2
    XCTAssertTrue(bakeIsOuterRing(vis))
    XCTAssertEqual(bakePaintLevel(vis), 12)
    vis.z_index = -1
    XCTAssertEqual(bakePaintLevel(vis), -1)

    let outerPath = bakeOuterRingPath(vis, bounds: CGRect(x: 0, y: 0, width: 60, height: 30))
    let outerBox = outerPath.boundingBoxOfPath
    XCTAssertEqual(outerBox.minX, -8, accuracy: 0.5)
    XCTAssertEqual(outerBox.minY, -8, accuracy: 0.5)
    XCTAssertEqual(outerBox.width, 76, accuracy: 0.5)
    XCTAssertEqual(outerBox.height, 46, accuracy: 0.5)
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

  func testUniformRadiiPathsGradientPointsAndStructEquality() {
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
    let bounds = CGRect(x: 0, y: 0, width: 100, height: 50)
    let pbInsets = bakePaddingBoxEdgeInsets(vis)!
    let pbPath = bakePaddingBoxPath(vis, edgeInsets: pbInsets, bounds: bounds)
    XCTAssertEqual(pbPath.boundingBoxOfPath, CGRect(x: 4, y: 2, width: 92, height: 46))

    let ringPath = bakeBorderRingPath(vis, bounds: bounds)
    XCTAssertEqual(ringPath.boundingBoxOfPath, bounds)

    // Gradient start/end points at cardinal angles (0 deg = bottom->top, 90 deg = left->right).
    let (s0, e0) = bakeGradientPoints(angleDeg: 0)
    XCTAssertEqual(s0.x, 0.5, accuracy: 1e-4)
    XCTAssertEqual(s0.y, 1.0, accuracy: 1e-4)
    XCTAssertEqual(e0.x, 0.5, accuracy: 1e-4)
    XCTAssertEqual(e0.y, 0.0, accuracy: 1e-4)

    let (s90, e90) = bakeGradientPoints(angleDeg: 90)
    XCTAssertEqual(s90.x, 0.0, accuracy: 1e-4)
    XCTAssertEqual(s90.y, 0.5, accuracy: 1e-4)
    XCTAssertEqual(e90.x, 1.0, accuracy: 1e-4)
    XCTAssertEqual(e90.y, 0.5, accuracy: 1e-4)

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
