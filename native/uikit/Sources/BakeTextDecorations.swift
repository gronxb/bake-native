#if canImport(UIKit)
import CBakeNativeRust
import UIKit

@MainActor
extension BakeText {
  func applyVisual(_ visual: bake_applied_visual) {
    if let prev = lastVisual, prev.opacity == visual.opacity, prev.z_index == visual.z_index,
       bakeVisualGeometryEqual(prev, visual) {
      lastVisual = visual
      if prev.bg_argb != visual.bg_argb {
        syncTextLayerBackground()
        setNeedsDisplay()
      }
      return
    }
    lastVisual = visual
    applyCommonVisual(self, visual, paddingBox: false)
    // `background-clip: padding-box`: drawn under the text in `draw(_:)` (a subview would cover
    // the text, which the label draws into its own layer).
    paddingBoxInsets = bakePaddingBoxInsets(visual)
    if paddingBoxInsets != nil { backgroundColor = .clear }
    setNeedsDisplay()
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    let newOverflowClip = visual.overflow_clip != 0
    if newOverflowClip != lastOverflowClip {
      lastOverflowClip = newOverflowClip
      if !lastWasPlainText { lastMeta = nil }
    }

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

    gradientLayer = bakeGradientLayer(for: visual, on: self, reusing: gradientLayer, z: 0)

    updateCornerGeometry()
    updateDecorationLayers()
    syncLineBreakMode()
    if hasEffectsOverlay {
      suppressNativeBoxPaintForEffects()
    } else {
      syncTextLayerBackground()
    }
    updateOverflowTextLayer()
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
      on: self, replacing: effectsOverlay, clips: lastOverflowClip,
      padLeft: padLeft, padTop: padTop, padRight: padRight, padBottom: padBottom,
      widthPx: widthPx, heightPx: heightPx, rgba: rgba, rgbaLen: rgbaLen, scale: scale
    )
    guard hasEffectsOverlay else { return }
    suppressNativeBoxPaintForEffects()
    updateOverflowTextLayer()
  }

  func clearEffectsBitmap() {
    let cleared = bakeClearSuperlayerEffectsBitmap(of: self)
    guard cleared || effectsOverlay != nil else { return }
    effectsOverlay?.removeFromSuperview()
    effectsOverlay = nil
    if let v = lastVisual {
      lastVisual = nil
      applyVisual(v)
    }
    updateOverflowTextLayer()
  }

  func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.backgroundColor = nil
    paddingBoxInsets = nil
    layer.borderWidth = 0
    layer.shadowOpacity = 0
    gradientLayer?.isHidden = true
    borderOverlayLayer?.isHidden = true
    for sub in subviews where sub is BakeBorderRing {
      sub.isHidden = true
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
    let suppressCorner = !lastOverflowClip && effectsOverlay?.hasOutsets == true
    if suppressCorner {
      clipsToBounds = false
    }
    if let cornerMaskLayer { layer.mask = suppressCorner ? nil : cornerMaskLayer }
  }

  func applyBackgroundImage(url: String, spec: bake_bg_image_spec, bundleDirectory: URL?) {
    let image = backgroundImage ?? BakeBackgroundImage()
    backgroundImage = image
    image.apply(to: self, url: url, spec: spec, bundleDirectory: bundleDirectory, zPosition: 0) { [weak self] in
      guard let self else { return }
      self.backgroundImage?.view?.borderInsets = bakeBgOriginInsets(self.lastVisual)
      self.updateCornerGeometry()
    }
  }

  func updateDecorationLayers() {
    if let gl = gradientLayer {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      layoutGradient(gl)
      CATransaction.commit()
    }
    if let ov = effectsOverlay {
      ov.syncFrame(in: bounds)
      sendSubviewToBack(ov)
    }
    if let bgv = backgroundImage?.view {
      bgv.frame = bounds
      bgv.borderInsets = bakeBgOriginInsets(lastVisual)
      bgv.setNeedsDisplay()
    }
    updateOverflowTextLayer()
  }

  func updateOverflowTextLayer() {
    let pad = computeTextOverflowPadding()
    if pad.needsOverlay {
      let ov = overflowTextView ?? {
        let v = BakeOverflowTextView(frame: .zero)
        v.owner = self
        addSubview(v)
        overflowTextView = v
        return v
      }()
      overflowPadLeft = pad.left
      overflowPadTop = pad.top
      overflowPadRight = pad.right
      overflowPadBottom = pad.bottom
      let targetFrame = CGRect(
        x: -pad.left,
        y: -pad.top,
        width: bounds.width + pad.left + pad.right,
        height: bounds.height + pad.top + pad.bottom
      )
      if ov.frame != targetFrame {
        ov.frame = targetFrame
      }
      if let fx = effectsOverlay {
        sendSubviewToBack(fx)
      }
      bringSubviewToFront(ov)
      // Keep `UILabel.text` intact for accessibility/tests while suppressing `_UILabelLayer`
      // drawing so only `BakeOverflowTextView` paints the unclipped CoreText glyphs on top of effects.
      if attributedText != nil { attributedText = nil }
      let accessibleText = clampedPrefix.map { $0 + "…" } ?? rawText
      if text != accessibleText { text = accessibleText }
      textColor = .clear
      ov.setNeedsDisplay()
      setNeedsDisplay()
    } else if let ov = overflowTextView {
      ov.owner = nil
      ov.removeFromSuperview()
      overflowTextView = nil
      overflowPadLeft = 0
      overflowPadTop = 0
      overflowPadRight = 0
      overflowPadBottom = 0
      textColor = resolvedTextColor
      if !lastWasPlainText, let attrs = lastAttributedAttrs {
        let displayText = clampedPrefix.map { $0 + "…" } ?? rawText
        attributedText = NSAttributedString(string: displayText, attributes: attrs)
      }
      setNeedsDisplay()
    }
  }

  func drawOverflowText(in ctx: CGContext) {
    ctx.saveGState()
    ctx.translateBy(x: overflowPadLeft, y: overflowPadTop)
    if clampedPrefix != nil {
      _ = drawClampedWithCmapEllipsis(in: bounds, ctx: ctx)
    } else {
      _ = drawCoreText(in: bounds, ctx: ctx)
    }
    ctx.restoreGState()
  }

  /// The gradient's frame: the border box, or the padding box (its corners masked) with
  /// `background-clip: padding-box`.
  func layoutGradient(_ gl: CAGradientLayer) {
    guard let insets = paddingBoxInsets, let v = lastVisual else {
      gl.frame = bounds
      gl.mask = nil
      return
    }
    gl.frame = bounds.inset(by: insets)
    gradientMask.frame = gl.bounds
    gradientMask.path = bakePaddingBoxPath(v, insets: insets, bounds: bounds)
    gradientMask.setAffineTransform(CGAffineTransform(translationX: -insets.left, y: -insets.top))
    gl.mask = gradientMask
  }

  func updateCornerGeometry() {
    let visual = lastVisual
    let tl = CGFloat(visual?.radius_tl ?? 0)
    let tr = CGFloat(visual?.radius_tr ?? 0)
    let br = CGFloat(visual?.radius_br ?? 0)
    let bl = CGFloat(visual?.radius_bl ?? 0)
    let uniformRadius = bakeHasUniformCornerRadii(tl: tl, tr: tr, br: br, bl: bl)
    let clamped = uniformRadius ? bakeClampedRadius(tl, bounds: bounds) : bakeClampedRadius(lastCornerRadius, bounds: bounds)
    if uniformRadius {
      layer.cornerRadius = clamped
      layer.cornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular
    }
    // Keep `clipsToBounds == false` when a uniform `border-radius` pill has `overflow: visible`:
    // `CALayer.cornerRadius` rounds `layer.backgroundColor` without masking subviews, so
    // `BakeOverflowTextView` can still paint hanging descenders (e.g. 'g' in a 20px pill) unclipped.
    clipsToBounds = lastOverflowClip || cornerMaskLayer != nil || backgroundImage?.view != nil || (visual?.gradient.stop_count ?? 0) >= 2
    syncTextLayerBackground()
    if let visual {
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
    }
  }

  func syncTextLayerBackground() {
    guard !hasEffectsOverlay, paddingBoxInsets == nil,
          let v = lastVisual, ((v.bg_argb >> 24) & 0xFF) > 0
    else {
      backgroundColor = .clear
      layer.backgroundColor = nil
      return
    }
    let color = bakeColor(v.bg_argb)
    if !clipsToBounds && layer.cornerRadius > 0 {
      // `UILabel.backgroundColor` fills `_UILabelLayer`'s backing store as an unclipped rectangle;
      // painting via `layer.backgroundColor` lets `CALayer.cornerRadius` round the pill without
      // `masksToBounds = true`, keeping hanging descenders unclipped in `overflowTextView`.
      backgroundColor = .clear
      layer.backgroundColor = color.cgColor
    } else {
      backgroundColor = color
    }
  }
}

@MainActor
final class BakeOverflowTextView: UIView, BakeDecorationView {
  weak var owner: BakeText?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    clipsToBounds = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func draw(_ rect: CGRect) {
    guard let ctx = UIGraphicsGetCurrentContext() else { return }
    owner?.drawOverflowText(in: ctx)
  }
}
#endif
