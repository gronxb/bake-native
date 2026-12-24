#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension UIView {
  // UIKit skips zero-sized containers even when their children paint outside the box.
  var bakeOverflowAccessibilityElements: [Any]? {
    func paintsOutside(_ v: UIView) -> Bool {
      v.bounds.isEmpty && !v.clipsToBounds && !v.isHidden && !v.accessibilityElementsHidden && !v.subviews.isEmpty
    }
    let views = subviews
    guard views.contains(where: paintsOutside) else { return nil }
    // Read the core's depth groups front first, keeping VoiceOver reading
    // order within each group. An empty anchor exposes its children in place.
    var elements: [UIView] = []
    var end = views.count
    while end > 0 {
      var start = end - 1
      let z = views[start].layer.zPosition
      while start > 0 && views[start - 1].layer.zPosition == z { start -= 1 }
      for view in views[start..<end] {
        if paintsOutside(view) { elements.append(contentsOf: view.subviews) }
        else { elements.append(view) }
      }
      end = start
    }
    return elements
  }
}

// MARK: - BakeView (with Gradient, Per-Corner Radius, Dashed/Dotted Border)

@MainActor
class BakeView: UIView, BakeFramedView, BakePressableView {
  private var tapGesture: BakeNativeTapGesture?
  private var gradientLayer: CAGradientLayer?
  private var cornerMaskLayer: CAShapeLayer?
  private var borderOverlayLayer: CAShapeLayer?
  private var effectsOverlay: BakeEffectsOverlayView?
  var hasEffectsOverlay: Bool { effectsOverlay != nil || bakeAuxState(for: self, create: false)?.effectsHostLayer != nil }
  private var backgroundImage: BakeBackgroundImage?
  /// A background image or an effects bitmap in a subview cannot go behind the view.
  var paintsOnlyLayers: Bool { backgroundImage?.view == nil && effectsOverlay == nil }
  private var lastVisual: bake_applied_visual?
  // Flatten compositing only. UIKit still owns the same coordinate space,
  // hit testing and accessibility slot when this box becomes interactive.
  var flatPaint = false {
    didSet {
      if oldValue != flatPaint { layer.allowsGroupOpacity = !flatPaint }
    }
  }

  func applyPaintProperties(_ p: BakePaintProperties) {
    flatPaint = p.flat != 0
    lastVisual?.z_index = p.z_index
    lastVisual?.border_curve = p.border_curve
    lastVisual?.filter_blur = p.filter_blur
    applyDirectOpacity(p.opacity)
  }
  private var directTransform: bake_transform2d?
  private var translationBase: CGPoint?
  private var directOriginX: CGFloat = 0.5
  private var directOriginY: CGFloat = 0.5
  private var lastDecorationSize: CGSize = CGSize(width: -1, height: -1)
  var inlineStickyOffset: CGPoint = .zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    isMultipleTouchEnabled = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override var accessibilityElements: [Any]? {
    get { super.accessibilityElements ?? bakeOverflowAccessibilityElements }
    set { super.accessibilityElements = newValue }
  }

  /// Bit 3 (`0x08`) of `visual.border_curve` marks `pointer-events: none` / `box-none`.
  var bakePassesPointerThrough: Bool { ((lastVisual?.border_curve ?? 0) & 0x08) != 0 }

  private func syncPointerInteraction(ignoring removed: UIView? = nil) {
    // Preserve `isUserInteractionEnabled = false` on hidden portal roots (`BakeUIKitHost`).
    if isHidden && accessibilityElementsHidden { return }
    let hasContentChildren = subviews.contains { $0 !== removed && !$0.bakeIsDecoration }
    isUserInteractionEnabled = !(bakePassesPointerThrough && !hasContentChildren)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    bakeHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: bakePassesPointerThrough
    ) { hit in
      // An accessible leaf control (e.g. checkbox/radio with an expanded ::after
      // hit box, or an icon button wrapping non-accessible subviews) owns hits on its
      // non-interactive descendants so UIKit and AX hit-testing resolve the control
      // itself rather than reporting a covering child view.
      if self.isAccessibilityElement && !Self.hasInteractiveDescendant(from: hit, upTo: self) {
        return self
      }
      return hit
    }
  }

  private static func hasInteractiveDescendant(from leaf: UIView, upTo ancestor: UIView) -> Bool {
    var cur: UIView? = leaf
    while let v = cur, v !== ancestor {
      if v.isAccessibilityElement
        || v is UIControl
        || v is UIScrollView
        || v is UITextInput
        || v is BakeNativeCustomView
        || v.bakeTouchActionMask != 0
        || !(v.gestureRecognizers?.isEmpty ?? true)
      {
        return true
      }
      cur = v.superview
    }
    return false
  }

  // Reading UIView.subviews builds a snapshot. Track its length until a decoration
  // makes UIKit positions differ from core indices, then use the filtered fallback.
  private(set) var plainSubviewCount: Int? = 0

  /// Changes the order only. UIKit does not say if it reports this as an add or a removal, so the count is kept.
  func moveSubview(_ subview: UIView, to index: Int) {
    let count = plainSubviewCount
    insertSubview(subview, at: index)
    plainSubviewCount = count
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if let count = plainSubviewCount {
      plainSubviewCount = subview.bakeIsDecoration ? nil : count + 1
    }
    if let ov = effectsOverlay, subview !== ov {
      sendSubviewToBack(ov)
    }
    if let bgv = backgroundImage?.view, subview !== bgv {
      sendSubviewToBack(bgv)
    }
    if let gl = gradientLayer, gl.superlayer === layer {
      layer.insertSublayer(gl, at: 0)
    }
    if let bl = borderOverlayLayer {
      layer.addSublayer(bl)
    }
    syncPointerInteraction()
  }

  override func willRemoveSubview(_ subview: UIView) {
    if let count = plainSubviewCount { plainSubviewCount = count - 1 }
    super.willRemoveSubview(subview)
    syncPointerInteraction(ignoring: subview)
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    restoreTranslationMatrix()
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      bakeDetachOuterRing(of: self)
    }
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if superview != nil {
      bakeLayoutOuterRing(of: self)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if lastDecorationSize != bounds.size {
      lastDecorationSize = bounds.size
      updateDecorationGeometry()
    }
    bakeLayoutOuterRing(of: self)
  }

  func applyFrame(_ rect: CGRect) {
    restoreTranslationMatrix()
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged || lastDecorationSize != bounds.size {
      lastDecorationSize = bounds.size
      updateDecorationGeometry()
    }
  }

  // Before relayout, reparenting or an anchor change, let UIKit see the unshifted
  // model position and the equivalent translation matrix again.
  private func restoreTranslationMatrix() {
    guard let base = translationBase else { return }
    let p = layer.position
    layer.position = base
    layer.transform = CATransform3DMakeTranslation(p.x - base.x, p.y - base.y, 0)
    translationBase = nil
  }

  func applyDirectOpacity(_ opacity: Float) {
    lastVisual?.opacity = opacity
    alpha = BakeDecorationLogic.clampedViewOpacity(opacity)
    syncClipBorder()
    if bakeHasSuperlayerDecorations(self) { bakeLayoutOuterRing(of: self) }
  }

  private func syncClipBorder() {
    if let visual = lastVisual, visual.overflow_clip != 0, bakeClipBorderIsStale(visual) { applyPaint(visual, flat: flatPaint) }
  }

  func applyDirectTransform(_ t: bake_transform2d, ox: CGFloat, oy: CGFloat) {
    let anchor = BakeViewTransformMath.anchorPoint(oxPercent: ox, oyPercent: oy)
    let originChanged = anchor.x != directOriginX || anchor.y != directOriginY
    if !originChanged, let prev = directTransform, BakeViewTransformMath.transformsEqual(prev, t) {
      return
    }
    if originChanged {
      restoreTranslationMatrix()
      let savedTransform = layer.transform
      layer.transform = CATransform3DIdentity
      let savedFrame = frame
      layer.anchorPoint = anchor
      frame = savedFrame
      layer.transform = savedTransform
      directOriginX = anchor.x
      directOriginY = anchor.y
    }
    directTransform = t
    reapplyDirectTransform()
  }

  func reapplyDirectTransform() {
    let mode = BakeViewTransformMath.resolve(transform: directTransform, stickyOffset: inlineStickyOffset)
    if directTransform == nil {
      switch mode {
      case .identity:
        if !CATransform3DIsIdentity(layer.transform) {
          layer.transform = CATransform3DIdentity
        }
      case .pureTranslation(let dx, let dy):
        layer.transform = CATransform3DMakeTranslation(dx, dy, 0)
      case .affine(let affine):
        layer.transform = CATransform3DMakeAffineTransform(affine)
      }
      if bakeHasSuperlayerDecorations(self) {
        bakeLayoutOuterRing(of: self)
      }
      return
    }
    switch mode {
    case .identity:
      if !CATransform3DIsIdentity(layer.transform) {
        layer.transform = CATransform3DIdentity
      }
    case .pureTranslation(let tx, let ty):
      // A pure translation only moves the layer's anchor in the parent. Use an
      // absolute offset from layout, never accumulated deltas. Keep the matrix
      // for externally positioned children such as collection view slots.
      if let base = translationBase {
        layer.position = CGPoint(x: base.x + tx, y: base.y + ty)
      } else if superview is BakeView {
        let base = layer.position
        translationBase = base
        layer.transform = CATransform3DIdentity
        layer.position = CGPoint(x: base.x + tx, y: base.y + ty)
      } else if tx == 0 && ty == 0 {
        if !CATransform3DIsIdentity(layer.transform) {
          layer.transform = CATransform3DIdentity
        }
      } else {
        layer.transform = CATransform3DMakeTranslation(tx, ty, 0)
      }
    case .affine(let affine):
      if let base = translationBase {
        layer.position = base
        translationBase = nil
      }
      layer.transform = CATransform3DMakeAffineTransform(affine)
    }
    if bakeHasSuperlayerDecorations(self) {
      bakeLayoutOuterRing(of: self)
    }
  }

  func applyBackgroundImage(url: String, spec: bake_bg_image_spec, bundleDirectory: URL?) {
    let image = backgroundImage ?? BakeBackgroundImage()
    backgroundImage = image
    image.apply(to: self, url: url, spec: spec, bundleDirectory: bundleDirectory, zPosition: -999) { [weak self] in
      self?.syncClipBorder()
      self?.updateDecorationGeometry()
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    if let prev = lastVisual, bakeVisualGeometryEqual(prev, visual) {
      lastVisual = visual
      if prev.bg_argb != visual.bg_argb {
        // Only suppress native background fast-path updates when an in-view overlay subview
        // covers the layer. Superlayer-hosted shadow bitmaps sit behind `view.layer`, so
        // updating `backgroundColor` directly keeps `background-color` transitions smooth
        // without hiding the outer shadow.
        if effectsOverlay != nil {
          backgroundColor = .clear
        } else {
          let bgAlpha = (visual.bg_argb >> 24) & 0xFF
          if let pb = bakePaddingBoxBackground(of: self) {
            pb.backgroundColor = bgAlpha > 0 && visual.gradient.stop_count < 2 ? bakeColor(visual.bg_argb) : .clear
          } else if let backdrop = bakeClipBackdrop, !hasEffectsOverlay {
            backdrop.layer.backgroundColor = bakeColor(visual.bg_argb).cgColor
          } else {
            backgroundColor = bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
          }
        }
      }
      if prev.opacity != visual.opacity {
        alpha = BakeDecorationLogic.clampedViewOpacity(visual.opacity)
        syncClipBorder()
        bakeLayoutOuterRing(of: self)
      }
      if prev.z_index != visual.z_index {
        self.layer.zPosition = CGFloat(visual.z_index)
        bakeLayoutOuterRing(of: self)
      }
      return
    }
    applyPaint(visual, flat: flatPaint)
  }

  func applyPaint(_ visual: bake_applied_visual, flat: Bool) {
    flatPaint = flat
    lastVisual = visual
    syncPointerInteraction()
    bakeApplyLayers(self, visual, drawsGradient: true)

    gradientLayer = bakeGradientLayer(for: visual, on: self, reusing: gradientLayer, z: -1000)

    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      cornerMaskLayer: &cornerMaskLayer,
      borderOverlayLayer: &borderOverlayLayer
    )

    bakeLayoutClipBackdrop(of: self)
    updateDecorationGeometry()
    if hasEffectsOverlay {
      suppressNativeBoxPaintForEffects()
      bakeLayoutEffectsHostLayer(of: self)
    }
  }

  func applyEffectsBitmap(
    padLeft: CGFloat,
    padTop: CGFloat,
    padRight: CGFloat,
    padBottom: CGFloat,
    widthPx: Int,
    heightPx: Int,
    rgba: UnsafePointer<UInt8>,
    rgbaLen: Int,
    scale: CGFloat
  ) {
    effectsOverlay = BakeEffectsOverlayView.install(
      on: self, replacing: effectsOverlay, clips: (lastVisual?.overflow_clip ?? 0) != 0,
      behind: lastVisual.map { needsBackdrop($0) } ?? false,
      padLeft: padLeft, padTop: padTop, padRight: padRight, padBottom: padBottom,
      widthPx: widthPx, heightPx: heightPx, rgba: rgba, rgbaLen: rgbaLen, scale: scale
    )
    guard hasEffectsOverlay else { return }
    syncClipBorder()
    suppressNativeBoxPaintForEffects()
    bakeLayoutClipBackdrop(of: self)
  }

  func clearEffectsBitmap() {
    let cleared = bakeClearSuperlayerEffectsBitmap(of: self)
    guard cleared || effectsOverlay != nil else { return }
    effectsOverlay?.removeFromSuperview()
    effectsOverlay = nil
    bakeAuxState(for: self, create: false)?.edgeLayers?.forEach { $0.opacity = 1 }
    if let v = lastVisual {
      lastVisual = nil
      applyVisual(v)
    }
  }

  /// Whether a bitmap of this box goes behind the view: its border is see-through.
  private func needsBackdrop(_ visual: bake_applied_visual) -> Bool {
    let colors = bakeAuxState(for: self, create: false)?.edgePaint?.colors
    return BakeClipBorder.resolve(
      visual, clips: visual.overflow_clip != 0, colors: colors, drawsBehind: backgroundImage?.view == nil
    ) == .behind
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.shadowOpacity = 0
    gradientLayer?.isHidden = true
    bakePaddingBoxBackground(of: self)?.isHidden = true
    // The bitmap lies behind the children: an opaque border stays above them.
    if bakeClipBorder != .above {
      layer.borderWidth = 0
      borderOverlayLayer?.isHidden = true
      bakeAuxState(for: self, create: false)?.edgeLayers?.forEach { $0.opacity = 0 }
      for sub in subviews where sub is BakeBorderRing {
        sub.isHidden = true
      }
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
    let suppressCorner = (lastVisual?.overflow_clip ?? 0) == 0 && effectsOverlay?.hasOutsets == true
    if suppressCorner {
      clipsToBounds = false
    }
    if let cornerMaskLayer, bakeClipBackdrop == nil { layer.mask = suppressCorner ? nil : cornerMaskLayer }
  }

  private func updateDecorationGeometry() {
    let visual = lastVisual
    let uniformRadius = cornerMaskLayer == nil && (visual?.hasUniformCornerRadii ?? true)
    let uniformCornerRadius = uniformRadius ? CGFloat(visual?.radius_tl ?? 0) : 0
    let curve: CALayerCornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular

    if let ov = effectsOverlay {
      ov.syncFrame(in: bounds)
      sendSubviewToBack(ov)
    }
    if let bgv = backgroundImage?.view {
      bgv.frame = bounds
      bgv.borderInsets = bakeBgOriginInsets(visual)
      bgv.layer.cornerRadius = uniformCornerRadius
      bgv.layer.cornerCurve = curve
      bgv.setNeedsDisplay()
      sendSubviewToBack(bgv)
    }

    guard let visual else { return }

    if uniformRadius {
      layer.cornerRadius = uniformCornerRadius
      layer.cornerCurve = curve
    }

    if let gl = gradientLayer {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      if let pb = bakePaddingBoxBackground(of: self) {
        // `background-clip: padding-box`: the gradient fills the padding box (its own image box,
        // as background-origin's initial value is padding-box).
        pb.place(in: bounds)
        pb.layoutIfNeeded()
        if gl.superlayer !== pb.layer { pb.layer.insertSublayer(gl, at: 0) }
        gl.frame = pb.bounds
        gl.cornerRadius = 0
      } else {
        (bakeClipBackdrop?.layer ?? layer).insertSublayer(gl, at: 0)
        gl.frame = bounds
        gl.cornerRadius = uniformCornerRadius
        gl.cornerCurve = curve
      }
      CATransaction.commit()
    } else if let pb = bakePaddingBoxBackground(of: self) {
      pb.place(in: bounds)
    }

    bakeLayoutShapeBorder(
      in: bounds,
      visual: visual,
      vertical: bakeAuxState(for: self, create: false)?.verticalRadii,
      border: bakeBorderPaint,
      cornerMaskLayer: cornerMaskLayer,
      borderOverlayLayer: borderOverlayLayer
    )
  }

  func setPressHandler(_ handler: (@MainActor () -> Void)?) {
    if let existing = tapGesture {
      removeGestureRecognizer(existing)
      tapGesture = nil
    }
    if let handler {
      let g = BakeNativeTapGesture { _ in handler() }
      addGestureRecognizer(g)
      tapGesture = g
      isUserInteractionEnabled = true
    }
  }

  override func accessibilityActivate() -> Bool {
    if let g = tapGesture {
      g.invoke()
      return true
    }
    return super.accessibilityActivate()
  }
}
#endif
