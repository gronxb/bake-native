import CoreGraphics
import Foundation

/// Pure state & policy calculations for CSS `backdrop-filter: blur(...)` and superlayer-hosted
/// decorations (`backdropBlurLayer`, `effectsHostLayer`, `outerRingLayer`) across motion ticks.
enum BakeBackdropBlurLogic {
  struct LayerSyncInput: Equatable {
    let boundsSize: CGSize
    let anchorPoint: CGPoint
    let position: CGPoint
    let zPosition: CGFloat
    let opacity: Float
    let cornerRadius: CGFloat
    let isHidden: Bool
    let hasSuperview: Bool
  }

  struct LayerSyncOutput: Equatable {
    let shouldAttachToSuperlayer: Bool
    let bounds: CGRect
    let anchorPoint: CGPoint
    let position: CGPoint
    let zPosition: CGFloat
    let opacity: Float
    let cornerRadius: CGFloat
    let masksToBounds: Bool
    let isHidden: Bool
  }

  /// Resolves the target geometry, opacity, corner masking, and attachment state for a
  /// superlayer-hosted `backdropBlurLayer` mirroring its host `UIView`'s layer.
  static func resolveLayerSync(_ input: LayerSyncInput) -> LayerSyncOutput {
    let clampedOpacity = input.opacity.isFinite ? min(1, max(0, input.opacity)) : 0
    let clampedRadius = input.cornerRadius.isFinite ? max(0, input.cornerRadius) : 0
    return LayerSyncOutput(
      shouldAttachToSuperlayer: input.hasSuperview,
      bounds: CGRect(origin: .zero, size: input.boundsSize),
      anchorPoint: input.anchorPoint,
      position: input.position,
      zPosition: input.zPosition,
      opacity: clampedOpacity,
      cornerRadius: clampedRadius,
      masksToBounds: clampedRadius > 0,
      isHidden: input.isHidden
    )
  }

  /// Whether a view is eligible to capture a backdrop blur snapshot at its current visual state.
  static func shouldCaptureBackdrop(
    radiusPt: CGFloat,
    isHidden: Bool,
    alpha: CGFloat,
    boundsSize: CGSize,
    hasSuperlayer: Bool
  ) -> Bool {
    radiusPt.isFinite
      && radiusPt > 0
      && !isHidden
      && alpha.isFinite
      && alpha > 0
      && boundsSize.width > 0.5
      && boundsSize.height > 0.5
      && hasSuperlayer
  }

  /// Whether active `backdrop-filter` views must refresh on a motion tick (both mid-transition
  /// while `remainingMotionCount > 0` and on the settled final frame `remainingMotionCount == 0`).
  static func shouldRefreshBackdropBlursOnMotionTick(
    activeBlurViewCount: Int,
    remainingMotionCount: UInt32
  ) -> Bool {
    _ = remainingMotionCount
    return activeBlurViewCount > 0
  }

  /// Whether direct transforms or visual fast-path updates must resync superlayer decorations.
  static func needsSuperlayerDecorationSync(
    isOuterRing: Bool,
    hasOuterRingLayer: Bool,
    hasEffectsHostLayer: Bool,
    hasBackdropBlurLayer: Bool
  ) -> Bool {
    isOuterRing || hasOuterRingLayer || hasEffectsHostLayer || hasBackdropBlurLayer
  }
}
