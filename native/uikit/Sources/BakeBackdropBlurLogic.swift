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

  /// Maximum Gaussian blur sigma in physical pixels, matching `bake-core::paint_effects`.
  static let maxBlurSigmaPx: Double = 64.0

  /// Maximum blurred output pixel count allowed before falling back to the clamped capture extent.
  static let maxOutputPixels: Double = 8_388_608

  /// One axis tile placement for periodic `SkTileMode::kMirror` padding.
  struct MirrorTile: Equatable {
    let index: Int
    let clipStart: Int
    let clipLength: Int
    let translate: CGFloat
    let scale: CGFloat
  }

  /// Resolves the physical-pixel blur sigma capped to `maxBlurSigmaPx` (64px), or `0` if invalid.
  static func effectiveBlurSigmaPx(radiusPt: CGFloat, scale: CGFloat) -> Double {
    guard radiusPt.isFinite, radiusPt > 0, scale.isFinite else { return 0 }
    let s = max(1.0, Double(scale))
    return min(maxBlurSigmaPx, Double(radiusPt) * s)
  }

  /// Clamps `targetInRoot` strictly to `rootBounds` on exact device-pixel boundaries with zero
  /// outward expansion.
  ///
  /// Per CSS Filter Effects Level 2 / Chromium `SkiaRenderer`, a `backdrop-filter` samples only
  /// pixels inside the element's own border box (intersected with the root) and mirrors out-of-
  /// bounds blur taps via `SkTileMode::kMirror`. Expanding outside the border box pulls
  /// surrounding page background (typically white) into the blur kernel and washes out edges.
  static func computeCaptureRectPt(
    targetInRoot: CGRect,
    rootBounds: CGRect,
    scale: CGFloat
  ) -> CGRect? {
    guard !targetInRoot.isNull, !rootBounds.isNull,
          targetInRoot.origin.x.isFinite, targetInRoot.origin.y.isFinite,
          targetInRoot.width.isFinite, targetInRoot.height.isFinite,
          rootBounds.origin.x.isFinite, rootBounds.origin.y.isFinite,
          rootBounds.width.isFinite, rootBounds.height.isFinite,
          targetInRoot.width > 0.5, targetInRoot.height > 0.5,
          rootBounds.width > 0.5, rootBounds.height > 0.5
    else { return nil }
    let s = max(1.0, scale.isFinite ? scale : 1.0)
    let x0 = max((rootBounds.minX * s).rounded(), (targetInRoot.minX * s).rounded())
    let y0 = max((rootBounds.minY * s).rounded(), (targetInRoot.minY * s).rounded())
    let x1 = min((rootBounds.maxX * s).rounded(), (targetInRoot.maxX * s).rounded())
    let y1 = min((rootBounds.maxY * s).rounded(), (targetInRoot.maxY * s).rounded())
    guard x1 > x0, y1 > y0 else { return nil }
    return CGRect(x: x0 / s, y: y0 / s, width: (x1 - x0) / s, height: (y1 - y0) / s)
  }

  /// Computes the CoreImage output crop rect (bottom-left pixel coordinates relative to
  /// `captureRect`) matching `targetInRoot` at 1:1 pixel alignment without stretching when
  /// partially off-screen.
  static func computeBlurOutputRectPx(
    targetInRoot: CGRect,
    captureRect: CGRect,
    snapWidthPx: Int,
    snapHeightPx: Int,
    scale: CGFloat
  ) -> CGRect {
    let fallback = CGRect(x: 0, y: 0, width: max(1, snapWidthPx), height: max(1, snapHeightPx))
    guard snapWidthPx > 0, snapHeightPx > 0, scale.isFinite else { return fallback }
    let s = max(1.0, scale)
    let tx0 = (targetInRoot.minX * s).rounded()
    let ty0 = (targetInRoot.minY * s).rounded()
    let tx1 = (targetInRoot.maxX * s).rounded()
    let ty1 = (targetInRoot.maxY * s).rounded()
    let cx0 = (captureRect.minX * s).rounded()
    let cy1 = (captureRect.maxY * s).rounded()
    let outW = max(1, tx1 - tx0)
    let outH = max(1, ty1 - ty0)
    guard outW * outH <= maxOutputPixels else { return fallback }
    let outX = tx0 - cx0
    let outY = cy1 - ty1
    return CGRect(x: outX, y: outY, width: outW, height: outH)
  }

  /// Computes periodic `SkTileMode::kMirror` tile placements along one axis of `lengthPx` padded
  /// outward by `padPx` on both sides. Handles thin/small elements where `padPx > lengthPx`, and
  /// collapses 1px slivers to a single stretched tile to avoid `O(pad)` draws on the main thread.
  static func mirrorTiles(lengthPx: Int, padPx: Int) -> [MirrorTile] {
    guard lengthPx > 0 else { return [] }
    let pad = max(0, padPx)
    let outLen = lengthPx + pad * 2
    if lengthPx == 1 {
      return [
        MirrorTile(
          index: 0,
          clipStart: 0,
          clipLength: outLen,
          translate: 0,
          scale: CGFloat(outLen)
        )
      ]
    }
    let count = pad > 0 ? (pad + lengthPx - 1) / lengthPx : 0
    var tiles: [MirrorTile] = []
    tiles.reserveCapacity(count * 2 + 1)
    for t in -count...count {
      let rawStart = pad + t * lengthPx
      let rawEnd = rawStart + lengthPx
      let clipStart = max(0, rawStart)
      let clipEnd = min(outLen, rawEnd)
      guard clipEnd > clipStart else { continue }
      let mirrored = (t & 1) != 0
      tiles.append(
        MirrorTile(
          index: t,
          clipStart: clipStart,
          clipLength: clipEnd - clipStart,
          translate: CGFloat(mirrored ? rawEnd : rawStart),
          scale: mirrored ? -1 : 1
        )
      )
    }
    return tiles
  }

  /// Clamps a CSS `opacity` scalar for `UIView.alpha`, guarding against NaN/infinity/out-of-range values.
  static func clampedViewOpacity(_ opacity: Float) -> CGFloat {
    guard opacity.isFinite else { return 1 }
    return CGFloat(min(1, max(0, opacity)))
  }

  /// `CALayer` action keys suppressed on host-managed decoration layers (`outerRingLayer`,
  /// `backdropBlurLayer`, `effectsHostLayer`, `effectsImageLayer`, `gradientLayer`, `borderOverlayLayer`)
  /// so `bake-core`-driven opacity/transform transitions never trigger Core Animation's 0.25s implicit actions.
  static let disabledLayerActionKeys: [String] = [
    "anchorPoint",
    "bounds",
    "position",
    "frame",
    "contents",
    "contentsScale",
    "hidden",
    "opacity",
    "cornerRadius",
    "cornerCurve",
    "masksToBounds",
    "transform",
    "zPosition",
    "path",
    "fillColor",
    "strokeColor",
    "lineWidth",
    "colors",
    "locations",
  ]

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
