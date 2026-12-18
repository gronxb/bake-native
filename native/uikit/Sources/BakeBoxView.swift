#if canImport(UIKit)
import CBakeNativeRust
import UIKit

// MARK: - BakeView (with Gradient, Per-Corner Radius, Dashed/Dotted Border, Blur)

@MainActor
class BakeView: UIView, BakeFramedView, BakePressableView {
  static let bgImageCache: NSCache<NSString, BakeDecodedImage> = {
    let c = NSCache<NSString, BakeDecodedImage>()
    c.totalCostLimit = 16 * 1024 * 1024
    c.countLimit = 64
    return c
  }()

  private var tapGesture: BakeNativeTapGesture?
  private var gradientLayer: CAGradientLayer?
  private var cornerMaskLayer: CAShapeLayer?
  private var borderOverlayLayer: CAShapeLayer?
  private var blurView: UIVisualEffectView?
  private var effectsOverlay: BakeEffectsOverlayView?
  var hasEffectsOverlay: Bool { effectsOverlay != nil }
  private var bgImageView: BakeBgImageLayerView?
  private var bgImageUrl: String = ""
  private var bgSpec = bake_bg_image_spec()
  private var bgImageTask: URLSessionDataTask?
  private var lastVisual: bake_applied_visual?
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

  // UIKit skips zero-sized containers even when their children paint outside the box.
  override var accessibilityElements: [Any]? {
    get {
      func paintsOutside(_ v: UIView) -> Bool {
        v.bounds.isEmpty && !v.clipsToBounds && !v.isHidden && !v.accessibilityElementsHidden && !v.subviews.isEmpty
      }
      if let elements = super.accessibilityElements { return elements }
      guard subviews.contains(where: paintsOutside) else { return nil }
      // Present a raised popover before the content it covers, even when its
      // empty anchor was attached after that content. Preserve ties in DOM order.
      let frontFirst = subviews.sorted { $0.layer.zPosition > $1.layer.zPosition }
      let children: [UIView] = frontFirst.flatMap { paintsOutside($0) ? $0.subviews : [$0] }
      return children
    }
    set { super.accessibilityElements = newValue }
  }

  /// Bit 3 (`0x08`) of `visual.border_curve` marks `pointer-events: none` / `box-none`.
  var bakePassesPointerThrough: Bool { ((lastVisual?.border_curve ?? 0) & 0x08) != 0 }

  private func syncPointerInteraction(ignoring removed: UIView? = nil) {
    // Preserve `isUserInteractionEnabled = false` on hidden portal roots (`BakeUIKitHost`).
    if isHidden && accessibilityElementsHidden { return }
    let hasContentChildren = subviews.contains { $0 !== removed && !($0 is BakeDecorationView) }
    isUserInteractionEnabled = !(bakePassesPointerThrough && !hasContentChildren)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if isHidden || !isUserInteractionEnabled || alpha <= 0.01 { return nil }
    let inside = self.point(inside: point, with: event)
    if !inside && clipsToBounds { return nil }
    // UIKit normally walks insertion order. Follow the painted order when z-index
    // moves a sibling in front, retaining insertion order for equal layers.
    let children = subviews
    let ordered = children.contains { $0.layer.zPosition != 0 }
      ? children.sorted { $0.layer.zPosition < $1.layer.zPosition }
      : children
    for sub in ordered.reversed() {
      if let hit = sub.hitTest(sub.convert(point, from: self), with: event) {
        // An accessible leaf control (e.g. checkbox/radio with an expanded ::after
        // hit box, or an icon button wrapping non-accessible subviews) owns hits on its
        // non-interactive descendants so UIKit and AX hit-testing resolve the control
        // itself rather than reporting a covering child view.
        if isAccessibilityElement && !Self.hasInteractiveDescendant(from: hit, upTo: self) {
          return self
        }
        return hit
      }
    }
    // Bit 3 (0x08) marks `pointer-events: none` / `box-none`: children with `pointer-events: auto`
    // above still receive hits, while self lets taps pass through to underlying views.
    return (inside && !bakePassesPointerThrough) ? self : nil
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

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if let count = plainSubviewCount {
      plainSubviewCount = subview is BakeDecorationView ? nil : count + 1
    }
    if let ov = effectsOverlay, subview !== ov {
      sendSubviewToBack(ov)
      if ov.suppressChildren, !(subview is BakeDecorationView) {
        subview.isHidden = true
      }
    }
    if let bgv = bgImageView, subview !== bgv {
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
      if (lastVisual.map(bakeIsOuterRing) ?? false) || bakeHasSuperlayerDecorations(self) {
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
    if (lastVisual.map(bakeIsOuterRing) ?? false) || bakeHasSuperlayerDecorations(self) {
      bakeLayoutOuterRing(of: self)
    }
  }

  static func loadBackgroundImage(
    url: String,
    bundleDirectory: URL?,
    scale: CGFloat,
    taskSlot: inout URLSessionDataTask?,
    onReady: @escaping @MainActor (BakeDecodedImage?) -> Void
  ) {
    taskSlot?.cancel()
    taskSlot = nil

    if url.isEmpty {
      onReady(nil)
      return
    }

    let cacheKeyStr = "\(bundleDirectory?.path ?? "")|\(url)"
    if let cached = bgImageCache.object(forKey: cacheKeyStr as NSString) {
      onReady(cached)
      return
    }

    if url.hasPrefix("http://") || url.hasPrefix("https://"), let remoteURL = URL(string: url) {
      let task = URLSession.shared.dataTask(with: remoteURL) { data, _, _ in
        guard let data, let decoded = bakeDecodeNetworkImageOffMain(data, scale: scale, decodeAnimated: false) else { return }
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            bgImageCache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: decoded.memoryCost)
            onReady(decoded)
          }
        }
      }
      taskSlot = task
      task.resume()
      return
    }

    if let decoded = bakeDecodeLocalOrDataImage(src: url, bundleDirectory: bundleDirectory, scale: scale, decodeAnimated: false) {
      bgImageCache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: decoded.memoryCost)
      onReady(decoded)
    } else {
      onReady(nil)
    }
  }

  func applyBackgroundImage(url: String, spec: bake_bg_image_spec, bundleDirectory: URL?) {
    let changedUrl = bgImageUrl != url
    let changedSpec = !bakeBgSpecsEqual(bgSpec, spec)
    bgImageUrl = url
    bgSpec = spec
    guard changedUrl || changedSpec else { return }

    if !changedUrl, let bgv = bgImageView {
      bgv.spec = spec
      bgv.setNeedsDisplay()
      return
    }

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    Self.loadBackgroundImage(url: url, bundleDirectory: bundleDirectory, scale: scale, taskSlot: &bgImageTask) { [weak self] decoded in
      guard let self, self.bgImageUrl == url else { return }
      if let decoded {
        self.installBackgroundImage(decoded, spec: self.bgSpec)
      } else {
        self.bgImageView?.removeFromSuperview()
        self.bgImageView = nil
      }
    }
  }

  private func installBackgroundImage(_ decoded: BakeDecodedImage, spec: bake_bg_image_spec) {
    let view = bgImageView ?? {
      let v = BakeBgImageLayerView(frame: bounds)
      v.layer.zPosition = -999
      insertSubview(v, at: 0)
      bgImageView = v
      return v
    }()
    view.decoded = decoded
    view.spec = spec
    view.setNeedsDisplay()
    updateDecorationGeometry()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    if let prev = lastVisual, bakeVisualGeometryEqual(prev, visual) {
      lastVisual = visual
      if prev.bg_argb != visual.bg_argb {
        if effectsOverlay != nil {
          backgroundColor = .clear
        } else {
          let bgAlpha = (visual.bg_argb >> 24) & 0xFF
          if let pb = bakePaddingBoxBackground(of: self) {
            pb.backgroundColor = bgAlpha > 0 && visual.gradient.stop_count < 2 ? bakeColor(visual.bg_argb) : .clear
          } else {
            backgroundColor = bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
          }
        }
      }
      if prev.opacity != visual.opacity {
        alpha = BakeBackdropBlurLogic.clampedViewOpacity(visual.opacity)
        bakeLayoutOuterRing(of: self)
      }
      if prev.z_index != visual.z_index {
        let baseZ = bakePaintLevel(visual)
        layer.zPosition = max(baseZ, bakeHasStickyConstraint ? 10 : baseZ)
        bakeLayoutOuterRing(of: self)
      }
      return
    }
    lastVisual = visual
    syncPointerInteraction()
    applyCommonVisual(self, visual, drawsGradient: true)

    // 1. Gradient layer
    let stopCount = Int(visual.gradient.stop_count)
    if stopCount >= 2 {
      let gl = gradientLayer ?? {
        let g = CAGradientLayer()
        g.actions = bakeDisabledLayerActions
        g.zPosition = -1000
        layer.insertSublayer(g, at: 0)
        gradientLayer = g
        return g
      }()
      let rawColors = [
        visual.gradient.colors.0,
        visual.gradient.colors.1,
        visual.gradient.colors.2,
        visual.gradient.colors.3,
      ]
      let rawStops = [
        visual.gradient.stops.0,
        visual.gradient.stops.1,
        visual.gradient.stops.2,
        visual.gradient.stops.3,
      ]
      let n = min(stopCount, 4)
      gl.colors = (0..<n).map { bakeColor(rawColors[$0]).cgColor }
      gl.locations = (0..<n).map { NSNumber(value: rawStops[$0]) }
      let pts = bakeGradientPoints(angleDeg: visual.gradient.angle_deg)
      gl.startPoint = pts.start
      gl.endPoint = pts.end
      gl.isHidden = false
    } else {
      gradientLayer?.removeFromSuperlayer()
      gradientLayer = nil
    }

    // 2. Per-corner borderRadius & dashed/dotted border_style
    let tl = CGFloat(visual.radius_tl)
    let tr = CGFloat(visual.radius_tr)
    let br = CGFloat(visual.radius_br)
    let bl = CGFloat(visual.radius_bl)
    let uniformRadius = bakeHasUniformCornerRadii(tl: tl, tr: tr, br: br, bl: bl)
    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
      cornerMaskLayer: &cornerMaskLayer,
      borderOverlayLayer: &borderOverlayLayer
    )

    // 3. filter_blur
    if visual.filter_blur > 0.05 {
      let bv = blurView ?? {
        let v = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
        v.isUserInteractionEnabled = false
        v.clipsToBounds = true
        insertSubview(v, at: 0)
        blurView = v
        return v
      }()
      bv.alpha = min(1.0, max(0.15, CGFloat(visual.filter_blur) / 16.0))
      bv.isHidden = false
    } else {
      blurView?.removeFromSuperview()
      blurView = nil
    }

    updateDecorationGeometry()
    if effectsOverlay != nil || bakeAuxState(for: self, create: false)?.effectsHostLayer != nil {
      suppressNativeBoxPaintForEffects()
      bakeLayoutEffectsHostLayer(of: self)
    }
    if bakeAuxState(for: self, create: false)?.backdropBlurLayer != nil {
      bakeLayoutBackdropBlurLayer(of: self)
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
    scale: CGFloat,
    suppressChildren: Bool
  ) {
    let hasOutsets = padLeft > 0 || padTop > 0 || padRight > 0 || padBottom > 0
    let isClippingContainer = (lastVisual?.overflow_clip ?? 0) != 0 && hasOutsets && !suppressChildren
    if isClippingContainer {
      if let ov = effectsOverlay {
        ov.removeFromSuperview()
        effectsOverlay = nil
      }
      guard bakeApplySuperlayerEffectsBitmap(
        to: self,
        padLeft: padLeft,
        padTop: padTop,
        widthPx: widthPx,
        heightPx: heightPx,
        rgba: rgba,
        rgbaLen: rgbaLen,
        scale: scale
      ) else { return }
      suppressNativeBoxPaintForEffects()
      return
    }

    _ = bakeClearSuperlayerEffectsBitmap(of: self)
    let ov = effectsOverlay ?? {
      let v = BakeEffectsOverlayView(frame: .zero)
      v.layer.zPosition = -1001
      insertSubview(v, at: 0)
      effectsOverlay = v
      return v
    }()
    let prevSuppress = ov.suppressChildren
    guard ov.updateBitmap(
      padLeft: padLeft,
      padTop: padTop,
      padRight: padRight,
      padBottom: padBottom,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale,
      suppressChildren: suppressChildren
    ) else { return }
    ov.syncFrame(in: bounds)
    sendSubviewToBack(ov)
    if prevSuppress != suppressChildren || suppressChildren {
      for sub in subviews where !(sub is BakeDecorationView) {
        sub.isHidden = suppressChildren
      }
    }
    suppressNativeBoxPaintForEffects()
  }

  func clearEffectsBitmap() {
    var hadAny = false
    var hadSuppress = false
    if let ov = effectsOverlay {
      hadAny = true
      hadSuppress = ov.suppressChildren
      ov.removeFromSuperview()
      effectsOverlay = nil
    }
    if let state = bakeAuxState(for: self, create: false), state.effectsHostLayer != nil {
      hadAny = true
      state.effectsHostLayer?.removeFromSuperlayer()
      state.effectsHostLayer = nil
      state.effectsImageLayer = nil
    }
    bakeAuxState(for: self, create: false)?.suppressCornerMaskForEffects = false
    guard hadAny else { return }
    if hadSuppress {
      for sub in subviews where !(sub is BakeDecorationView) {
        sub.isHidden = false
      }
    }
    if let v = lastVisual {
      lastVisual = nil
      applyVisual(v)
    }
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.borderWidth = 0
    layer.shadowOpacity = 0
    gradientLayer?.isHidden = true
    borderOverlayLayer?.isHidden = true
    blurView?.isHidden = true
    bakePaddingBoxBackground(of: self)?.isHidden = true
    for sub in subviews where sub is BakeBorderRing {
      sub.isHidden = true
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
    let suppressCorner = if let ov = effectsOverlay,
       (ov.padLeft > 0 || ov.padTop > 0 || ov.padRight > 0 || ov.padBottom > 0),
       ((lastVisual?.overflow_clip ?? 0) == 0 || ov.suppressChildren)
    {
      true
    } else {
      false
    }
    if suppressCorner {
      clipsToBounds = false
    }
    bakeAuxState(for: self, create: suppressCorner)?.suppressCornerMaskForEffects = suppressCorner
    bakeApplyLayerMaskOwner(on: self)
  }

  private func updateDecorationGeometry() {
    let visual = lastVisual
    let tl = CGFloat(visual?.radius_tl ?? 0)
    let tr = CGFloat(visual?.radius_tr ?? 0)
    let br = CGFloat(visual?.radius_br ?? 0)
    let bl = CGFloat(visual?.radius_bl ?? 0)
    let uniformRadius = bakeHasUniformCornerRadii(tl: tl, tr: tr, br: br, bl: bl)
    let clampedUniform = uniformRadius ? bakeClampedRadius(tl, bounds: bounds) : 0
    let curve: CALayerCornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular

    if let ov = effectsOverlay {
      ov.syncFrame(in: bounds)
      sendSubviewToBack(ov)
    }
    if let bgv = bgImageView {
      bgv.frame = bounds
      bgv.borderInsets = bakeBgOriginInsets(visual)
      bgv.layer.cornerRadius = clampedUniform
      bgv.layer.cornerCurve = curve
      bgv.setNeedsDisplay()
      sendSubviewToBack(bgv)
    }

    guard let visual else { return }

    if uniformRadius {
      layer.cornerRadius = clampedUniform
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
        layer.insertSublayer(gl, at: 0)
        gl.frame = bounds
        gl.cornerRadius = clampedUniform
        gl.cornerCurve = curve
      }
      CATransaction.commit()
    } else if let pb = bakePaddingBoxBackground(of: self) {
      pb.place(in: bounds)
    }

    bakeLayoutShapeBorder(
      in: bounds,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
      cornerMaskLayer: cornerMaskLayer,
      borderOverlayLayer: borderOverlayLayer
    )
    if cornerMaskLayer != nil, bakeAuxState(for: self, create: false)?.maskState != nil {
      bakeLayoutMaskLayer(of: self, forceRedraw: true)
    }

    if let bv = blurView {
      bv.frame = bounds
      bv.layer.cornerRadius = clampedUniform
      bv.layer.cornerCurve = curve
    }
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

  func applyVisualZIndexForTesting(_ zIndex: Int32) {
    var v = bake_applied_visual()
    v.opacity = 1.0
    v.z_index = zIndex
    applyVisual(v)
  }
}
#endif
