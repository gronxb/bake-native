@testable import BakeNativeKit
import CoreGraphics
import Foundation
import XCTest

final class BackdropBlurLogicTests: XCTestCase {
  func testLayerSyncMirrorsHostGeometryOpacityAndAnchorPoint() {
    let out = BakeBackdropBlurLogic.resolveLayerSync(
      .init(
        boundsSize: CGSize(width: 200, height: 80),
        anchorPoint: CGPoint(x: 0.25, y: 0.75),
        position: CGPoint(x: 100, y: 60),
        zPosition: 10,
        opacity: 0.4,
        cornerRadius: 12,
        isHidden: false,
        hasSuperview: true
      )
    )
    XCTAssertTrue(out.shouldAttachToSuperlayer)
    XCTAssertEqual(out.bounds, CGRect(x: 0, y: 0, width: 200, height: 80))
    XCTAssertEqual(out.anchorPoint, CGPoint(x: 0.25, y: 0.75))
    XCTAssertEqual(out.position, CGPoint(x: 100, y: 60))
    XCTAssertEqual(out.zPosition, 10)
    XCTAssertEqual(out.opacity, 0.4, accuracy: 1e-6)
    XCTAssertEqual(out.cornerRadius, 12)
    XCTAssertTrue(out.masksToBounds)
    XCTAssertFalse(out.isHidden)
  }

  func testLayerSyncClampsInvalidOpacityRadiusAndDetachesWithoutSuperview() {
    let detached = BakeBackdropBlurLogic.resolveLayerSync(
      .init(
        boundsSize: CGSize(width: 50, height: 50),
        anchorPoint: CGPoint(x: 0.5, y: 0.5),
        position: .zero,
        zPosition: 0,
        opacity: .nan,
        cornerRadius: -4,
        isHidden: true,
        hasSuperview: false
      )
    )
    XCTAssertFalse(detached.shouldAttachToSuperlayer)
    XCTAssertEqual(detached.opacity, 0)
    XCTAssertEqual(detached.cornerRadius, 0)
    XCTAssertFalse(detached.masksToBounds)
    XCTAssertTrue(detached.isHidden)

    let overOpaque = BakeBackdropBlurLogic.resolveLayerSync(
      .init(
        boundsSize: CGSize(width: 50, height: 50),
        anchorPoint: CGPoint(x: 0.5, y: 0.5),
        position: .zero,
        zPosition: 5,
        opacity: 1.5,
        cornerRadius: .infinity,
        isHidden: false,
        hasSuperview: true
      )
    )
    XCTAssertEqual(overOpaque.opacity, 1)
    XCTAssertEqual(overOpaque.cornerRadius, 0)
    XCTAssertFalse(overOpaque.masksToBounds)
  }

  func testShouldCaptureBackdropRejectsZeroAlphaHiddenOrDegenerateBounds() {
    let size = CGSize(width: 120, height: 48)
    XCTAssertTrue(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 8, isHidden: false, alpha: 0.05, boundsSize: size, hasSuperlayer: true))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 8, isHidden: false, alpha: 0, boundsSize: size, hasSuperlayer: true))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 8, isHidden: true, alpha: 1, boundsSize: size, hasSuperlayer: true))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 0, isHidden: false, alpha: 1, boundsSize: size, hasSuperlayer: true))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 8, isHidden: false, alpha: 1, boundsSize: CGSize(width: 0.2, height: 48), hasSuperlayer: true))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldCaptureBackdrop(radiusPt: 8, isHidden: false, alpha: 1, boundsSize: size, hasSuperlayer: false))
  }

  func testMotionTickAlwaysRefreshesActiveBackdropBlursWhileRunningAndAtCompletion() {
    XCTAssertTrue(BakeBackdropBlurLogic.shouldRefreshBackdropBlursOnMotionTick(activeBlurViewCount: 1, remainingMotionCount: 2))
    XCTAssertTrue(BakeBackdropBlurLogic.shouldRefreshBackdropBlursOnMotionTick(activeBlurViewCount: 1, remainingMotionCount: 0))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldRefreshBackdropBlursOnMotionTick(activeBlurViewCount: 0, remainingMotionCount: 3))
    XCTAssertFalse(BakeBackdropBlurLogic.shouldRefreshBackdropBlursOnMotionTick(activeBlurViewCount: 0, remainingMotionCount: 0))
  }

  func testSuperlayerDecorationSyncTriggersForBackdropBlurAndEffectsHostWithoutOuterRing() {
    XCTAssertFalse(
      BakeBackdropBlurLogic.needsSuperlayerDecorationSync(
        isOuterRing: false,
        hasOuterRingLayer: false,
        hasEffectsHostLayer: false,
        hasBackdropBlurLayer: false
      )
    )
    XCTAssertTrue(
      BakeBackdropBlurLogic.needsSuperlayerDecorationSync(
        isOuterRing: false,
        hasOuterRingLayer: false,
        hasEffectsHostLayer: false,
        hasBackdropBlurLayer: true
      )
    )
    XCTAssertTrue(
      BakeBackdropBlurLogic.needsSuperlayerDecorationSync(
        isOuterRing: false,
        hasOuterRingLayer: false,
        hasEffectsHostLayer: true,
        hasBackdropBlurLayer: false
      )
    )
  }

  func testEffectiveBlurSigmaCapsAt64PxAndRejectsInvalidInputs() {
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: 20, scale: 2), 40, accuracy: 1e-6)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: 30, scale: 3), 64, accuracy: 1e-6)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: 10, scale: 0.5), 10, accuracy: 1e-6)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: 0, scale: 2), 0)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: -5, scale: 2), 0)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: .nan, scale: 2), 0)
    XCTAssertEqual(BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: 8, scale: .infinity), 0)
  }

  func testComputeCaptureRectClampsStrictlyToTargetAndRootOnDevicePixels() {
    let root = CGRect(x: 0, y: 0, width: 390, height: 844)
    // Interior glass element stays strictly within its own border box (zero outward expansion).
    XCTAssertEqual(
      BakeBackdropBlurLogic.computeCaptureRectPt(
        targetInRoot: CGRect(x: 40, y: 60, width: 200, height: 80),
        rootBounds: root,
        scale: 2
      ),
      CGRect(x: 40, y: 60, width: 200, height: 80)
    )
    // Subpixel edges snap to exact device-pixel coordinates so no 1px white fringe is captured.
    XCTAssertEqual(
      BakeBackdropBlurLogic.computeCaptureRectPt(
        targetInRoot: CGRect(x: 10.3, y: 20.6, width: 50, height: 30),
        rootBounds: root,
        scale: 2
      ),
      CGRect(x: 10.5, y: 20.5, width: 50, height: 30)
    )
    // Partially off-screen target clamps strictly to rootBounds.
    XCTAssertEqual(
      BakeBackdropBlurLogic.computeCaptureRectPt(
        targetInRoot: CGRect(x: -20, y: 10, width: 100, height: 40),
        rootBounds: root,
        scale: 2
      ),
      CGRect(x: 0, y: 10, width: 80, height: 40)
    )
    // Completely off-screen or degenerate target returns nil.
    XCTAssertNil(
      BakeBackdropBlurLogic.computeCaptureRectPt(
        targetInRoot: CGRect(x: -120, y: 10, width: 100, height: 40),
        rootBounds: root,
        scale: 2
      )
    )
    XCTAssertNil(
      BakeBackdropBlurLogic.computeCaptureRectPt(
        targetInRoot: CGRect(x: 10, y: 10, width: 0.2, height: 40),
        rootBounds: root,
        scale: 2
      )
    )
  }

  func testComputeBlurOutputRectAlignsInteriorAndPartialOffscreenTargets() {
    // Fully inside root: 1:1 crop matching snapCG extent.
    XCTAssertEqual(
      BakeBackdropBlurLogic.computeBlurOutputRectPx(
        targetInRoot: CGRect(x: 40, y: 60, width: 200, height: 80),
        captureRect: CGRect(x: 40, y: 60, width: 200, height: 80),
        snapWidthPx: 400,
        snapHeightPx: 160,
        scale: 2
      ),
      CGRect(x: 0, y: 0, width: 400, height: 160)
    )
    // Partially off-screen left edge (-20pt -> -40px): negative outX keeps on-screen pixels 1:1.
    XCTAssertEqual(
      BakeBackdropBlurLogic.computeBlurOutputRectPx(
        targetInRoot: CGRect(x: -20, y: 10, width: 100, height: 40),
        captureRect: CGRect(x: 0, y: 10, width: 80, height: 40),
        snapWidthPx: 160,
        snapHeightPx: 80,
        scale: 2
      ),
      CGRect(x: -40, y: 0, width: 200, height: 80)
    )
  }

  func testMirrorTilesCoverThinElementsPeriodicallyBeyondLength() {
    // Thin 4px element with 6px padding on each side -> output length 16, tiles -2...2.
    let tiles = BakeBackdropBlurLogic.mirrorTiles(lengthPx: 4, padPx: 6)
    XCTAssertEqual(tiles.map(\.index), [-2, -1, 0, 1, 2])
    XCTAssertEqual(tiles.map(\.clipStart), [0, 2, 6, 10, 14])
    XCTAssertEqual(tiles.map(\.clipLength), [2, 4, 4, 4, 2])
    XCTAssertEqual(tiles.map(\.scale), [1, -1, 1, -1, 1])
    XCTAssertEqual(tiles.map(\.translate), [-2, 6, 6, 14, 14])
    XCTAssertEqual(tiles.reduce(0) { $0 + $1.clipLength }, 16)

    // Zero padding yields only the identity tile.
    let noPad = BakeBackdropBlurLogic.mirrorTiles(lengthPx: 8, padPx: 0)
    XCTAssertEqual(noPad.count, 1)
    XCTAssertEqual(noPad[0], .init(index: 0, clipStart: 0, clipLength: 8, translate: 0, scale: 1))
  }
}
