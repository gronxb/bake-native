#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// A subview that draws part of its superview's own background: not one of the core's children.
protocol BakeDecorationView: UIView {}

/// The border width of each side (`border_widths`: top, right, bottom, left).
func bakeBorderInsets(_ visual: bake_applied_visual) -> UIEdgeInsets {
  let w = visual.border_widths
  return UIEdgeInsets(top: CGFloat(w.0), left: CGFloat(w.3), bottom: CGFloat(w.2), right: CGFloat(w.1))
}

/// How far inside its bounds a clipping view cuts its children: at the padding edge (CSS Overflow 3).
@MainActor
func bakeClipInsets(of view: UIView) -> UIEdgeInsets {
  bakeAuxState(for: view, create: false)?.clipInsets ?? .zero
}

func bakePaddingBoxInsets(_ visual: bake_applied_visual) -> UIEdgeInsets? {
  visual.background_clip == 1 && visual.border_width > 0 ? bakeBorderInsets(visual) : nil
}

final class BakeBorderRing: UIView, BakeDecorationView {
  override class var layerClass: AnyClass { CAShapeLayer.self }
  var visual = bake_applied_visual()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    (layer as! CAShapeLayer).fillRule = .evenOdd
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func place(in bounds: CGRect) {
    frame = bounds
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let owner = superview else { return }
    let ring = owner.bakeBorderPaint.ring(visual, bounds: bounds, edge: bounds.inset(by: bakeBorderInsets(visual)))
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let shape = layer as! CAShapeLayer
    shape.path = ring
    shape.fillColor = bakeColor(visual.border_argb).cgColor
    CATransaction.commit()
  }
}

/// Shared `CALayer.actions` dictionary disabling Core Animation's implicit 0.25s actions on
/// BakeNative decoration layers driven directly by `bake-core` commits and motion ticks.
@MainActor
let bakeDisabledLayerActions: [String: CAAction] = Dictionary(
  uniqueKeysWithValues: BakeDecorationLogic.disabledLayerActionKeys.map { ($0, NSNull()) }
)

@MainActor
func bakeGradientLayer(
  for visual: bake_applied_visual, on view: UIView, reusing layer: CAGradientLayer?, z: CGFloat
) -> CAGradientLayer? {
  let gradient = visual.gradient
  let count = min(Int(gradient.stop_count), 4)
  guard count > 1 else {
    layer?.removeFromSuperlayer()
    return nil
  }
  let result = layer ?? CAGradientLayer()
  if layer == nil {
    result.actions = bakeDisabledLayerActions
    result.zPosition = z
    view.layer.insertSublayer(result, at: 0)
  }
  let colors = gradient.colors
  let stops = gradient.stops
  result.colors = [colors.0, colors.1, colors.2, colors.3].prefix(count).map { bakeColor($0).cgColor }
  result.locations = [stops.0, stops.1, stops.2, stops.3].prefix(count).map { NSNumber(value: $0) }
  let points = bakeAuxState(for: view, create: false)?.gradientPoints
    ?? (start: CGPoint(x: 0.5, y: 1), end: CGPoint(x: 0.5, y: 0))
  result.startPoint = points.start
  result.endPoint = points.end
  result.isHidden = false
  return result
}

/// Syncs or removes `view`'s outside ring layer (`border_is_ring`). Returns `true` when an outside
/// ring is active (so callers do not also draw an inset `CALayer` border).
@MainActor
@discardableResult
func bakeSyncOuterRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  guard visual.border_curve & 2 != 0, visual.border_width > 0, borderAlpha > 0 else {
    if let state = bakeAuxState(for: view, create: false) {
      state.outerRingLayer?.removeFromSuperlayer()
      state.outerRingLayer = nil
      state.outerRingVisual = nil
    }
    return false
  }
  guard let state = bakeAuxState(for: view, create: true) else { return false }
  let shape = state.outerRingLayer ?? {
    let s = CAShapeLayer()
    s.actions = bakeDisabledLayerActions
    s.fillRule = .evenOdd
    s.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
    state.outerRingLayer = s
    return s
  }()
  shape.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
  state.outerRingVisual = visual
  shape.fillColor = bakeColor(visual.border_argb).cgColor
  bakeLayoutOuterRing(of: view)
  return true
}

/// Updates the geometry, transform, opacity and host superlayer of `view`'s superlayer-hosted
/// decorations (`effectsHostLayer`, `clipBackdrop`, `outerRingLayer`).
@MainActor
func bakeLayoutOuterRing(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false) else { return }
  state.clipBackdrop?.place(under: view, hidden: state.effectsHostLayer != nil)
  bakeLayoutEffectsHostLayer(of: view)
  bakeLayoutBackdropBlurLayer(of: view)
  guard let shape = state.outerRingLayer, let visual = state.outerRingVisual else { return }
  if state.effectsHostLayer != nil
      || (view as? BakeView)?.hasEffectsOverlay == true
      || (view as? BakeText)?.hasEffectsOverlay == true
  {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    shape.isHidden = true
    CATransaction.commit()
    return
  }
  let b = view.bounds
  let width = CGFloat(visual.border_width)
  let ringPath = state.borderPaint.ring(visual, bounds: b, edge: b.insetBy(dx: -width, dy: -width))

  CATransaction.begin()
  CATransaction.setDisableActions(true)
  shape.path = ringPath
  if view.clipsToBounds, let parent = view.superview {
    if shape.superlayer !== parent.layer {
      shape.removeFromSuperlayer()
      parent.layer.insertSublayer(shape, below: view.layer)
    }
    shape.anchorPoint = view.layer.anchorPoint
    shape.bounds = view.layer.bounds
    shape.position = view.layer.position
    shape.transform = view.layer.transform
    shape.zPosition = view.layer.zPosition
    shape.opacity = view.layer.opacity
    shape.isHidden = view.isHidden
  } else {
    if shape.superlayer !== view.layer {
      shape.removeFromSuperlayer()
      view.layer.insertSublayer(shape, at: 0)
    }
    shape.anchorPoint = CGPoint(x: 0.5, y: 0.5)
    shape.bounds = b
    shape.position = CGPoint(x: b.midX, y: b.midY)
    shape.transform = CATransform3DIdentity
    shape.zPosition = -1000
    shape.opacity = 1
    shape.isHidden = false
  }
  CATransaction.commit()
}

/// Detaches `view`'s outside ring layer from any parent superlayer when `view` leaves its superview.
@MainActor
func bakeDetachOuterRing(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false) else { return }
  if let shape = state.outerRingLayer, shape.superlayer !== view.layer {
    shape.removeFromSuperlayer()
  }
  state.effectsHostLayer?.removeFromSuperlayer()
  state.clipBackdrop?.layer.removeFromSuperlayer()
  state.backdropBlurLayer?.removeFromSuperlayer()
}

@MainActor
func bakeHasSuperlayerDecorations(_ view: UIView) -> Bool {
  guard let state = bakeAuxState(for: view, create: false) else { return false }
  return state.outerRingLayer != nil || state.effectsHostLayer != nil || state.clipBackdrop != nil
    || state.backdropBlurLayer != nil
}

/// Shows or removes `view`'s `BakeBorderRing` and returns whether it shows one.
@MainActor
@discardableResult
func bakeSyncBorderRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let existing = view.subviews.lazy.compactMap { $0 as? BakeBorderRing }.first
  let state = bakeAuxState(for: view, create: false)
  let clip = state?.clipBorder ?? .plain
  // A box draws the border of some sides in its own layer (`bakeSyncShapeBorder`), a scroll view has none.
  let someSides = clip == .above && view is UIScrollView && !visual.hasEqualBorder
  guard visual.border_argb >> 24 != 0, view.bakeBorderPaint.unequal || someSides,
        clip == .plain || clip == .above && state?.edgePaint == nil
  else {
    existing?.removeFromSuperview()
    return false
  }
  let ring = existing ?? {
    let v = BakeBorderRing(frame: .zero)
    view.insertSubview(v, at: 0)
    return v
  }()
  ring.visual = visual
  ring.isHidden = false
  ring.layer.zPosition = clip == .above ? bakeAboveChildrenZ : -1000
  ring.place(in: view.bounds)
  return true
}

/// Keeps the box decorations (padding-box background, border ring and sides) on the visible box of a
/// scrolled view: call from its `layoutSubviews`.
@MainActor
func bakePlaceBoxDecorations(of view: UIView) {
  bakePlaceEdgeLayers(of: view)
  for sub in view.subviews {
    if let bg = sub as? BakePaddingBoxBackground { bg.place(in: view.bounds) }
    if let ring = sub as? BakeBorderRing { ring.place(in: view.bounds) }
  }
}

/// Autoresizing padding-box layer behind the view's content.
final class BakePaddingBoxBackground: UIView, BakeDecorationView {
  var insets: UIEdgeInsets = .zero
  private let cornerMask = CAShapeLayer()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    layer.zPosition = -1001
    layer.masksToBounds = true  // clips a gradient sublayer to the inner corners
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func place(in bounds: CGRect) {
    frame = bounds.inset(by: insets)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let owner = superview else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let paint = owner.bakeBorderPaint
    if paint.contour == SIMD8(repeating: paint.contour[0]) {
      layer.mask = nil
      layer.cornerRadius = CGFloat(paint.contour[0])
    } else {
      layer.cornerRadius = 0
      cornerMask.frame = bounds
      cornerMask.path = paint.path(in: bounds)
      layer.mask = cornerMask
    }
    CATransaction.commit()
  }
}

/// Shows `visual`'s background color in the padding box of `view` (`background-clip:
/// padding-box` with a border) and returns true, or removes it and returns false: the caller
/// then paints the background on the whole view. `color` false keeps the subview clear (a
/// gradient draws the background).
@MainActor
@discardableResult
func bakeSyncPaddingBoxBackground(_ view: UIView, _ visual: bake_applied_visual, color: Bool = true) -> Bool {
  let existing = bakePaddingBoxBackground(of: view)
  guard let insets = bakePaddingBoxInsets(visual) else {
    existing?.removeFromSuperview()
    return false
  }
  let bg = existing ?? {
    let b = BakePaddingBoxBackground(frame: .zero)
    view.insertSubview(b, at: 0)
    return b
  }()
  bg.insets = insets
  let bgAlpha = (visual.bg_argb >> 24) & 0xFF
  bg.backgroundColor = color && bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
  bg.place(in: view.bounds)
  return true
}

/// The padding-box background `bakeSyncPaddingBoxBackground` keeps for `view`, if any.
@MainActor
func bakePaddingBoxBackground(of view: UIView) -> BakePaddingBoxBackground? {
  // Inserted at index 0; another view inserted at 0 later (a background image) can sit before it.
  view.subviews.lazy.compactMap { $0 as? BakePaddingBoxBackground }.first
}

/// `background-clip: padding-box` is painted in a subview behind the view's content (its
/// subviews and sublayers), on every view but a label: a label draws its text into its own layer,
/// under every subview, so `BakeText` paints the padding box itself (`paddingBox` false).
/// `drawsGradient`: the view draws a gradient background in the padding-box subview's layer.
@MainActor
func bakeApplyLayers(_ view: UIView, _ visual: bake_applied_visual, paddingBox: Bool = true, drawsGradient: Bool = false) {
  let clip = bakeSyncClipBorder(view, visual)
  let bgAlpha = (visual.bg_argb >> 24) & 0xFF
  view.backgroundColor = bgAlpha > 0 && clip != .behind ? bakeColor(visual.bg_argb) : .clear
  if paddingBox && bakeSyncPaddingBoxBackground(view, visual, color: !drawsGradient || visual.gradient.stop_count < 2) {
    view.backgroundColor = .clear
  }
  view.alpha = BakeDecorationLogic.clampedViewOpacity(visual.opacity)
  let r = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
  view.layer.cornerRadius = r
  view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
  view.clipsToBounds = visual.overflow_clip != 0
  view.layer.zPosition = CGFloat(visual.z_index)
  let borderStyleKind = visual.border_style & 0x0F
  let borderSides = (visual.border_style >> 4) & 0x0F
  let isAllSides = borderSides == 0 || borderSides == 0x0F
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  if bakeSyncOuterRing(view, visual) {
    view.layer.borderWidth = 0
    if let existing = view.subviews.lazy.compactMap({ $0 as? BakeBorderRing }).first {
      existing.removeFromSuperview()
    }
  } else if bakeSyncBorderRing(view, visual) {
    view.layer.borderWidth = 0
  } else if visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && isAllSides
    && (clip == .plain || clip == .above && view.bakeAuxEdgePaint == nil)
  {
    view.layer.borderWidth = CGFloat(visual.border_width)
    view.layer.borderColor = bakeColor(visual.border_argb).cgColor
  } else {
    view.layer.borderWidth = 0
  }
  if visual.shadow.opacity > 0 {
    view.layer.shadowColor = bakeColor(visual.shadow.color_argb | 0xFF00_0000).cgColor
    view.layer.shadowOpacity = visual.shadow.opacity
    view.layer.shadowRadius = CGFloat(visual.shadow.radius)
    view.layer.shadowOffset = CGSize(width: CGFloat(visual.shadow.offset_x), height: CGFloat(visual.shadow.offset_y))
  } else {
    view.layer.shadowOpacity = 0
  }
}

@MainActor
func bakeSyncShapeBorder(
  on view: UIView,
  visual: bake_applied_visual,
  cornerMaskLayer: inout CAShapeLayer?,
  borderOverlayLayer: inout CAShapeLayer?
) {
  let (tl, tr, br, bl) = visual.cornerRadii
  let state = bakeAuxState(for: view, create: false)
  let clip = state?.clipBorder ?? .plain
  // The mask of the view cuts its children at the padding edge then.
  let host = state?.clipBackdrop?.layer ?? view.layer
  let elliptical = state?.verticalRadii != nil
  let uniformRadius = visual.hasUniformCornerRadii && !elliptical
  if elliptical || !uniformRadius && (tl > 0 || tr > 0 || br > 0 || bl > 0) {
    view.layer.cornerRadius = 0
    if cornerMaskLayer == nil {
      cornerMaskLayer = CAShapeLayer()
    }
    host.mask = cornerMaskLayer
  } else {
    if host.mask === cornerMaskLayer {
      host.mask = nil
    }
    cornerMaskLayer = nil
    view.layer.cornerRadius = tl
    view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
  }

  let borderStyleKind = visual.border_style & 0x0F
  let borderSides = (visual.border_style >> 4) & 0x0F
  let isAllSides = borderSides == 0 || borderSides == 0x0F
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  let hasBorder = visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && visual.border_curve & 2 == 0
    && (clip == .plain || clip == .above && state?.edgePaint == nil)
  // An unequal solid border is the ring bakeApplyLayers keeps (`BakeBorderRing`).
  let needsShapeBorder = hasBorder && !view.bakeBorderPaint.unequal
    && (borderStyleKind == 1 || borderStyleKind == 2 || !uniformRadius || !isAllSides)
  if needsShapeBorder {
    view.layer.borderWidth = 0
    let blayer = borderOverlayLayer ?? {
      let s = CAShapeLayer()
      s.actions = bakeDisabledLayerActions
      s.fillColor = nil
      s.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
      view.layer.addSublayer(s)
      borderOverlayLayer = s
      return s
    }()
    blayer.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
    let bw = CGFloat(visual.border_width)
    blayer.isHidden = false
    blayer.zPosition = clip == .above ? bakeAboveChildrenZ : 0
    let filled = clip == .above && !isAllSides
    blayer.fillRule = .evenOdd
    blayer.fillColor = filled ? bakeColor(visual.border_argb).cgColor : nil
    blayer.strokeColor = filled ? nil : bakeColor(visual.border_argb).cgColor
    blayer.lineWidth = bw
    blayer.lineCap = borderStyleKind == 2 ? .round : .butt
    let dash = view.bakeBorderPaint.dash
    blayer.lineDashPattern = dash.x > 0 ? [NSNumber(value: dash.x), NSNumber(value: dash.y)] : nil
  } else {
    borderOverlayLayer?.removeFromSuperlayer()
    borderOverlayLayer = nil
  }
}

@MainActor
func bakeLayoutShapeBorder(
  in bounds: CGRect,
  visual: bake_applied_visual,
  vertical: SIMD4<Float>? = nil,
  border: BakeBorderPaint,
  cornerMaskLayer: CAShapeLayer?,
  borderOverlayLayer: CAShapeLayer?
) {
  let (tl, tr, br, bl) = visual.cornerRadii
  if let mask = cornerMaskLayer {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = bounds
    if let y = vertical {
      mask.path = bakeEllipticalRoundedRectPath(in: bounds, (tl, CGFloat(y.x)), (tr, CGFloat(y.y)),
                                              (br, CGFloat(y.z)), (bl, CGFloat(y.w)))
    } else {
      mask.path = bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl)
    }
    CATransaction.commit()
  }

  if let blayer = borderOverlayLayer {
    let inset = CGFloat(visual.border_width) * 0.5
    let borderSides = (visual.border_style >> 4) & 0x0F
    let isAllSides = borderSides == 0 || borderSides == 0x0F
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    blayer.frame = bounds
    if blayer.fillColor != nil {
      blayer.path = border.ring(visual, bounds: bounds, edge: bounds.inset(by: bakeBorderInsets(visual)))
    } else if isAllSides {
      let insetRect = bounds.insetBy(dx: inset, dy: inset)
      blayer.path = border.strokePath(in: insetRect)
    } else {
      let p = CGMutablePath()
      let w = bounds.width
      let h = bounds.height
      if (borderSides & 1) != 0 {
        p.move(to: CGPoint(x: 0, y: inset))
        p.addLine(to: CGPoint(x: w, y: inset))
      }
      if (borderSides & 2) != 0 {
        p.move(to: CGPoint(x: w - inset, y: 0))
        p.addLine(to: CGPoint(x: w - inset, y: h))
      }
      if (borderSides & 4) != 0 {
        p.move(to: CGPoint(x: 0, y: h - inset))
        p.addLine(to: CGPoint(x: w, y: h - inset))
      }
      if (borderSides & 8) != 0 {
        p.move(to: CGPoint(x: inset, y: 0))
        p.addLine(to: CGPoint(x: inset, y: h))
      }
      blayer.path = p
    }
    CATransaction.commit()
  }
}
#endif
