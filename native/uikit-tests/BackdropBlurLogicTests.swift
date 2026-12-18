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
}
