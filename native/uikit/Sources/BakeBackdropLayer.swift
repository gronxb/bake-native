#if canImport(UIKit)
import UIKit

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
  guard resolved.shouldAttachToSuperlayer, let parent = view.superview else {
    blurLayer.removeFromSuperlayer()
    return
  }
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  // UIKit can reorder a view independently of its sibling paint layers.
  if let effects = state.effectsHostLayer {
    parent.layer.insertSublayer(effects, below: view.layer)
  }
  let backdrop = state.clipBackdrop?.layer
  if let backdrop { parent.layer.insertSublayer(backdrop, below: state.effectsHostLayer ?? view.layer) }
  parent.layer.insertSublayer(blurLayer, below: backdrop ?? state.effectsHostLayer ?? view.layer)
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
  if let path = ((backdrop ?? view.layer).mask as? CAShapeLayer)?.path {
    let mask = (blurLayer.mask as? CAShapeLayer) ?? CAShapeLayer()
    mask.frame = blurLayer.bounds
    mask.path = path
    blurLayer.mask = mask
  } else {
    blurLayer.mask = nil
  }
  CATransaction.commit()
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
  if let l = state.clipBackdrop?.layer, l.superlayer != nil { out.append(l) }
  if let l = state.outerRingLayer, l.superlayer !== view.layer { out.append(l) }
  if let l = state.backdropBlurLayer { out.append(l) }
  return out
}
#endif
