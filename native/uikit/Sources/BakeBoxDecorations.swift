#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// A subview that draws part of its superview's own background: not one of the core's children.
protocol BakeDecorationView: UIView {}

func bakeDrawBackgroundImage(
  _ decoded: BakeDecodedImage,
  spec: bake_bg_image_spec,
  in ctx: CGContext,
  bounds: CGRect,
  borderInsets: UIEdgeInsets = .zero
) {
  guard let layout = BakeViewBackgroundImageLayout.compute(
    spec: spec,
    naturalSize: decoded.naturalSize,
    bounds: bounds,
    borderInsets: BakeViewEdgeInsets(borderInsets)
  ) else { return }

  ctx.saveGState()
  ctx.clip(to: bounds)
  for tileRect in layout.tileRects() {
    decoded.image.draw(in: tileRect)
  }
  ctx.restoreGState()
}

func bakeBgOriginInsets(_ visual: bake_applied_visual?) -> UIEdgeInsets {
  guard let visual, !bakeIsOuterRing(visual) else { return .zero }
  return bakeBorderInsets(visual)
}

@MainActor
final class BakeBgImageLayerView: UIView, BakeDecorationView {
  var decoded: BakeDecodedImage?
  var spec = bake_bg_image_spec()
  var borderInsets: UIEdgeInsets = .zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    clipsToBounds = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func draw(_ rect: CGRect) {
    guard let decoded, let ctx = UIGraphicsGetCurrentContext(), bounds.width > 0, bounds.height > 0 else { return }
    bakeDrawBackgroundImage(decoded, spec: spec, in: ctx, bounds: bounds, borderInsets: borderInsets)
  }
}

/// The border width of each side (`border_widths`: top, right, bottom, left).
func bakeBorderInsets(_ visual: bake_applied_visual) -> UIEdgeInsets {
  bakeBorderEdgeInsets(visual).uiEdgeInsets
}

/// `background-clip: padding-box`: the padding box's insets from the border box (each side's
/// border width), or nil when the background fills the border box.
func bakePaddingBoxInsets(_ visual: bake_applied_visual) -> UIEdgeInsets? {
  bakePaddingBoxEdgeInsets(visual)?.uiEdgeInsets
}

/// The padding box's corner radii (tl, tr, br, bl) for a view of `bounds`: each outer radius,
/// clamped to the view, less the left / right border horizontally and less the top / bottom
/// border vertically, at least 0 (CSS Backgrounds 3 §4.2, as Chromium shapes it).
func bakePaddingBoxInnerRadii(
  _ outer: (CGFloat, CGFloat, CGFloat, CGFloat), insets i: UIEdgeInsets, bounds: CGRect
) -> (BakeCornerRadii, BakeCornerRadii, BakeCornerRadii, BakeCornerRadii) {
  bakePaddingBoxInnerRadii(outer, edgeInsets: BakeViewEdgeInsets(i), bounds: bounds)
}

/// The padding box of a view of `bounds` with `visual`, as a path in the view's coordinates.
func bakePaddingBoxPath(_ visual: bake_applied_visual, insets: UIEdgeInsets, bounds: CGRect) -> CGPath {
  bakePaddingBoxPath(visual, edgeInsets: BakeViewEdgeInsets(insets), bounds: bounds)
}

/// The border of `bakeHasUnequalSolidBorder`: the border box less the padding box (even-odd),
/// filled with the border color, behind the view's content and over its background.
final class BakeBorderRing: UIView, BakeDecorationView {
  override class var layerClass: AnyClass { CAShapeLayer.self }
  var visual = bake_applied_visual()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    layer.zPosition = -1000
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
    let ring = bakeBorderRingPath(visual, bounds: bounds)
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
  uniqueKeysWithValues: BakeBackdropBlurLogic.disabledLayerActionKeys.map { ($0, NSNull()) }
)

/// Syncs or removes `view`'s outside ring layer (`border_is_ring`). Returns `true` when an outside
/// ring is active (so callers do not also draw an inset `CALayer` border).
@MainActor
@discardableResult
func bakeSyncOuterRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  guard bakeIsOuterRing(visual), visual.border_width > 0, borderAlpha > 0 else {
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
/// decorations (`effectsHostLayer`, `backdropBlurLayer`, `outerRingLayer`).
@MainActor
func bakeLayoutOuterRing(of view: UIView) {
  bakeLayoutEffectsHostLayer(of: view)
  bakeLayoutBackdropBlurLayer(of: view)
  bakeLayoutMaskLayer(of: view)
  guard let state = bakeAuxState(for: view, create: false),
        let shape = state.outerRingLayer,
        let visual = state.outerRingVisual
  else { return }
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
  let ringPath = bakeOuterRingPath(visual, bounds: b)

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
  state.backdropBlurLayer?.removeFromSuperlayer()
}

@MainActor
func bakeSetBackdropBlurRadius(_ radiusPt: CGFloat, on view: UIView) {
  let clamped = radiusPt.isFinite && radiusPt > 0 ? radiusPt : 0
  if clamped <= 0 {
    if let state = bakeAuxState(for: view, create: false) {
      state.backdropBlurRadius = 0
      state.backdropBlurLayer?.removeFromSuperlayer()
      state.backdropBlurLayer = nil
    }
    return
  }
  if let state = bakeAuxState(for: view, create: true) {
    state.backdropBlurRadius = clamped
  }
}

@MainActor
func bakeBackdropBlurRadius(of view: UIView) -> CGFloat {
  bakeAuxState(for: view, create: false)?.backdropBlurRadius ?? 0
}

@MainActor
func bakeBackdropBlurLayer(of view: UIView, create: Bool) -> CALayer? {
  guard let state = bakeAuxState(for: view, create: create) else { return nil }
  if let existing = state.backdropBlurLayer {
    return existing
  }
  guard create else { return nil }
  let layer = CALayer()
  layer.actions = bakeDisabledLayerActions
  state.backdropBlurLayer = layer
  return layer
}

@MainActor
func bakeLayoutBackdropBlurLayer(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false),
        let blurLayer = state.backdropBlurLayer
  else { return }
  let resolved = BakeBackdropBlurLogic.resolveLayerSync(
    .init(
      boundsSize: view.layer.bounds.size,
      anchorPoint: view.layer.anchorPoint,
      position: view.layer.position,
      zPosition: view.layer.zPosition,
      opacity: view.layer.opacity,
      cornerRadius: view.layer.cornerRadius,
      isHidden: view.isHidden,
      hasSuperview: view.superview != nil
    )
  )
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  if resolved.shouldAttachToSuperlayer, let parent = view.superview {
    let needsReinsert: Bool
    if blurLayer.superlayer !== parent.layer {
      needsReinsert = true
    } else if let sublayers = parent.layer.sublayers,
              let blurIdx = sublayers.firstIndex(of: blurLayer),
              let viewIdx = sublayers.firstIndex(of: view.layer)
    {
      needsReinsert = blurIdx > viewIdx
    } else {
      needsReinsert = false
    }
    if needsReinsert {
      blurLayer.removeFromSuperlayer()
      parent.layer.insertSublayer(blurLayer, below: view.layer)
    }
    blurLayer.anchorPoint = resolved.anchorPoint
    blurLayer.bounds = resolved.bounds
    blurLayer.position = resolved.position
    blurLayer.transform = view.layer.transform
    blurLayer.zPosition = resolved.zPosition
    blurLayer.opacity = resolved.opacity
    blurLayer.cornerRadius = resolved.cornerRadius
    blurLayer.cornerCurve = view.layer.cornerCurve
    blurLayer.masksToBounds = resolved.masksToBounds
    blurLayer.isHidden = resolved.isHidden
  } else {
    blurLayer.removeFromSuperlayer()
  }
  CATransaction.commit()
}

@MainActor
func bakeHasSuperlayerDecorations(_ view: UIView) -> Bool {
  guard let state = bakeAuxState(for: view, create: false) else { return false }
  return BakeBackdropBlurLogic.needsSuperlayerDecorationSync(
    isOuterRing: false,
    hasOuterRingLayer: state.outerRingLayer != nil,
    hasEffectsHostLayer: state.effectsHostLayer != nil,
    hasBackdropBlurLayer: state.backdropBlurLayer != nil
  )
}

@MainActor
func bakeClearBackdropBlurLayer(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false) else { return }
  state.backdropBlurLayer?.removeFromSuperlayer()
  state.backdropBlurLayer = nil
}

@MainActor
func bakeAuxSuperlayerDecorations(of view: UIView) -> [CALayer] {
  guard let state = bakeAuxState(for: view, create: false) else { return [] }
  var out: [CALayer] = []
  if let l = state.effectsHostLayer { out.append(l) }
  if let l = state.outerRingLayer, l.superlayer !== view.layer { out.append(l) }
  if let l = state.backdropBlurLayer { out.append(l) }
  return out
}

/// Syncs a superlayer-hosted effects bitmap behind a clipping (`clipsToBounds == true`) view so
/// outer `box-shadow` / `outline` paint unclipped while children stay clipped to `view.bounds`.
@MainActor
func bakeLayoutEffectsHostLayer(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false),
        let host = state.effectsHostLayer,
        let img = state.effectsImageLayer
  else { return }
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  if let parent = view.superview {
    if host.superlayer !== parent.layer {
      host.removeFromSuperlayer()
      parent.layer.insertSublayer(host, below: view.layer)
    }
    host.anchorPoint = view.layer.anchorPoint
    host.bounds = CGRect(origin: .zero, size: view.layer.bounds.size)
    host.position = view.layer.position
    host.transform = view.layer.transform
    host.zPosition = view.layer.zPosition
    host.opacity = view.layer.opacity
    host.isHidden = view.isHidden
    img.frame = state.effectsHostRect
  } else {
    host.removeFromSuperlayer()
  }
  CATransaction.commit()
}

/// Hosts a premultiplied CSS paint-effects bitmap on `view.superview.layer` behind `view.layer`
/// so outer shadows/rings/outlines render unclipped for clipping containers (`BakeView` with
/// `overflow: hidden` and `BakeScrollView`).
@MainActor
@discardableResult
func bakeApplySuperlayerEffectsBitmap(
  to view: UIView,
  padLeft: CGFloat,
  padTop: CGFloat,
  widthPx: Int,
  heightPx: Int,
  rgba: UnsafePointer<UInt8>,
  rgbaLen: Int,
  scale: CGFloat
) -> Bool {
  guard let cgImage = makeBakePremulCGImage(widthPx: widthPx, heightPx: heightPx, rgba: rgba, rgbaLen: rgbaLen),
        let state = bakeAuxState(for: view, create: true)
  else { return false }
  let hostLayer = state.effectsHostLayer ?? {
    let l = CALayer()
    l.actions = bakeDisabledLayerActions
    l.masksToBounds = false
    l.opacity = view.layer.opacity
    state.effectsHostLayer = l
    return l
  }()
  let imgLayer = state.effectsImageLayer ?? {
    let l = CALayer()
    l.actions = bakeDisabledLayerActions
    l.contentsGravity = .resize
    l.magnificationFilter = .nearest
    l.minificationFilter = .nearest
    hostLayer.addSublayer(l)
    state.effectsImageLayer = l
    return l
  }()
  let s = max(1, scale)
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  imgLayer.contents = cgImage
  imgLayer.contentsScale = s
  CATransaction.commit()
  state.effectsHostRect = CGRect(
    x: -padLeft,
    y: -padTop,
    width: CGFloat(widthPx) / s,
    height: CGFloat(heightPx) / s
  )
  bakeLayoutEffectsHostLayer(of: view)
  return true
}

/// Removes a superlayer-hosted CSS paint-effects bitmap from `view`, returning whether one existed.
@MainActor
@discardableResult
func bakeClearSuperlayerEffectsBitmap(of view: UIView) -> Bool {
  guard let state = bakeAuxState(for: view, create: false), state.effectsHostLayer != nil else {
    return false
  }
  state.effectsHostLayer?.removeFromSuperlayer()
  state.effectsHostLayer = nil
  state.effectsImageLayer = nil
  return true
}

/// Shows or removes `view`'s `BakeBorderRing` and returns whether it shows one.
@MainActor
@discardableResult
func bakeSyncBorderRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let existing = view.subviews.lazy.compactMap { $0 as? BakeBorderRing }.first
  guard visual.border_width > 0, bakeHasUnequalSolidBorder(visual) else {
    existing?.removeFromSuperview()
    return false
  }
  let ring = existing ?? {
    let v = BakeBorderRing(frame: .zero)
    view.insertSubview(v, at: 0)
    return v
  }()
  ring.visual = visual
  ring.place(in: view.bounds)
  return true
}

/// Keeps the box decorations (padding-box background, border ring) on the visible box of a
/// scrolled view: call from its `layoutSubviews`.
@MainActor
func bakePlaceBoxDecorations(of view: UIView) {
  for sub in view.subviews {
    if let bg = sub as? BakePaddingBoxBackground { bg.place(in: view.bounds) }
    if let ring = sub as? BakeBorderRing { ring.place(in: view.bounds) }
  }
}

/// The background of a `background-clip: padding-box` view: its color in the padding box, each
/// corner `bakePaddingBoxInnerRadii`. It follows the
/// view's size (autoresizing) and stays behind everything the view draws.
final class BakePaddingBoxBackground: UIView, BakeDecorationView {
  var insets: UIEdgeInsets = .zero
  /// The view's own corner radii (tl, tr, br, bl), unclamped.
  var outerRadii: (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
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

  /// The inner radii (tl, tr, br, bl) for a view of `bounds`.
  func innerRadii(for bounds: CGRect) -> (BakeCornerRadii, BakeCornerRadii, BakeCornerRadii, BakeCornerRadii) {
    bakePaddingBoxInnerRadii(outerRadii, insets: insets, bounds: bounds)
  }

  func place(in bounds: CGRect) {
    frame = bounds.inset(by: insets)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let (tl, tr, br, bl) = innerRadii(for: superview?.bounds ?? bounds)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if [tl, tr, br, bl].allSatisfy({ $0.x == tl.x && $0.y == tl.x }) {
      layer.mask = nil
      layer.cornerRadius = tl.x
    } else {
      layer.cornerRadius = 0
      cornerMask.frame = bounds
      cornerMask.path = bakeEllipticalRoundedRectPath(in: bounds, tl, tr, br, bl)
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
  bg.outerRadii = (CGFloat(visual.radius_tl), CGFloat(visual.radius_tr), CGFloat(visual.radius_br), CGFloat(visual.radius_bl))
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
func applyCommonVisual(_ view: UIView, _ visual: bake_applied_visual, paddingBox: Bool = true, drawsGradient: Bool = false) {
  let bgAlpha = (visual.bg_argb >> 24) & 0xFF
  view.backgroundColor = bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
  if paddingBox && bakeSyncPaddingBoxBackground(view, visual, color: !drawsGradient || visual.gradient.stop_count < 2) {
    view.backgroundColor = .clear
  }
  view.alpha = BakeBackdropBlurLogic.clampedViewOpacity(visual.opacity)
  let r = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
  view.layer.cornerRadius = bakeClampedRadius(r, bounds: view.bounds)
  view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
  view.clipsToBounds = visual.overflow_clip != 0
  let baseZ = bakePaintLevel(visual)
  bakeApplyZPosition(max(baseZ, view.bakeHasStickyConstraint ? 10 : baseZ), to: view)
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
  } else if visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && isAllSides {
    view.layer.borderWidth = CGFloat(visual.border_width)
    view.layer.borderColor = bakeColor(visual.border_argb).cgColor
  } else {
    view.layer.borderWidth = 0
  }
  let shadowAlphaByte = (visual.shadow.color_argb >> 24) & 0xFF
  let hasShadow = (visual.shadow.opacity > 0 && shadowAlphaByte > 0
    && (visual.shadow.radius > 0 || visual.shadow.offset_x != 0 || visual.shadow.offset_y != 0))
    || visual.shadow.elevation > 0
  if hasShadow {
    // Strip alpha from shadowColor so CoreAnimation does not double-multiply with shadowOpacity.
    let opaqueRgb = visual.shadow.color_argb | 0xFF00_0000
    view.layer.shadowColor = bakeColor(opaqueRgb).cgColor
    let resolvedOpacity: Float = visual.shadow.opacity > 0
      ? visual.shadow.opacity
      : (shadowAlphaByte > 0 ? Float(shadowAlphaByte) / 255.0 : 0.25)
    view.layer.shadowOpacity = resolvedOpacity
    // CSS box-shadow blur radius is 2 * Gaussian sigma; CALayer.shadowRadius is sigma.
    let blur = visual.shadow.radius > 0 ? visual.shadow.radius : visual.shadow.elevation
    view.layer.shadowRadius = CGFloat(blur) * 0.5
    view.layer.shadowOffset = CGSize(width: CGFloat(visual.shadow.offset_x), height: CGFloat(visual.shadow.offset_y))
  } else {
    view.layer.shadowOpacity = 0
  }
}

@MainActor
func bakeSyncShapeBorder(
  on view: UIView,
  visual: bake_applied_visual,
  uniformRadius: Bool,
  tl: CGFloat,
  tr: CGFloat,
  br: CGFloat,
  bl: CGFloat,
  cornerMaskLayer: inout CAShapeLayer?,
  borderOverlayLayer: inout CAShapeLayer?
) {
  let aux = bakeAuxState(for: view, create: false)
  let hasCssMask = aux?.maskState != nil
  if !uniformRadius && (tl > 0 || tr > 0 || br > 0 || bl > 0) {
    view.layer.cornerRadius = 0
    if cornerMaskLayer == nil {
      cornerMaskLayer = CAShapeLayer()
    }
    bakeAuxState(for: view, create: true)?.cornerMaskLayer = cornerMaskLayer
    bakeApplyLayerMaskOwner(on: view)
  } else {
    let hadCornerMask = cornerMaskLayer != nil
    if view.layer.mask === cornerMaskLayer {
      view.layer.mask = nil
    }
    aux?.cornerMaskLayer = nil
    cornerMaskLayer = nil
    view.layer.cornerRadius = bakeClampedRadius(tl, bounds: view.bounds)
    view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
    bakeApplyLayerMaskOwner(on: view)
    if hasCssMask && hadCornerMask {
      bakeLayoutMaskLayer(of: view, forceRedraw: true)
    }
  }

  let borderStyleKind = visual.border_style & 0x0F
  let borderSides = (visual.border_style >> 4) & 0x0F
  let isAllSides = borderSides == 0 || borderSides == 0x0F
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  let hasBorder = visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && !bakeIsOuterRing(visual)
  // An unequal solid border is the ring applyCommonVisual keeps (`BakeBorderRing`).
  let needsShapeBorder = hasBorder && !bakeHasUnequalSolidBorder(visual)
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
    blayer.strokeColor = bakeColor(visual.border_argb).cgColor
    blayer.lineWidth = bw
    switch borderStyleKind {
    case 1:
      blayer.lineCap = .butt
      blayer.lineDashPattern = [NSNumber(value: Double(max(4, bw * 3))), NSNumber(value: Double(max(3, bw * 2)))]
    case 2:
      blayer.lineCap = .round
      blayer.lineDashPattern = [NSNumber(value: Double(bw)), NSNumber(value: Double(max(2, bw * 2)))]
    default:
      blayer.lineCap = .butt
      blayer.lineDashPattern = nil
    }
  } else {
    borderOverlayLayer?.removeFromSuperlayer()
    borderOverlayLayer = nil
  }
}

@MainActor
func bakeLayoutShapeBorder(
  in bounds: CGRect,
  visual: bake_applied_visual,
  uniformRadius: Bool,
  tl: CGFloat,
  tr: CGFloat,
  br: CGFloat,
  bl: CGFloat,
  cornerMaskLayer: CAShapeLayer?,
  borderOverlayLayer: CAShapeLayer?
) {
  if let mask = cornerMaskLayer {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = bounds
    mask.path = bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl)
    CATransaction.commit()
  }

  if let blayer = borderOverlayLayer {
    let inset = CGFloat(visual.border_width) * 0.5
    let borderSides = (visual.border_style >> 4) & 0x0F
    let isAllSides = borderSides == 0 || borderSides == 0x0F
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    blayer.frame = bounds
    if isAllSides {
      let insetRect = bounds.insetBy(dx: inset, dy: inset)
      blayer.path = bakeRoundedRectPath(
        in: insetRect,
        tl: max(0, tl - inset),
        tr: max(0, tr - inset),
        br: max(0, br - inset),
        bl: max(0, bl - inset)
      )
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
