import CoreGraphics

enum BakeDecorationLogic {
  /// Clamps a CSS `opacity` scalar for `UIView.alpha`, guarding against NaN/infinity/out-of-range values.
  static func clampedViewOpacity(_ opacity: Float) -> CGFloat {
    guard opacity.isFinite else { return 1 }
    return CGFloat(min(1, max(0, opacity)))
  }

  /// `CALayer` action keys suppressed on host-managed decoration layers (`outerRingLayer`,
  /// `effectsHostLayer`, `effectsImageLayer`, `gradientLayer`, `borderOverlayLayer`)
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
}
