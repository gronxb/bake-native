#if canImport(UIKit)
import CBakeNativeRust
import CoreGraphics
import Foundation
import UIKit

@MainActor
internal final class BakeMaskState {
  var url: String = ""
  var svgXml: String?
  var svgNaturalSize: CGSize = .zero
  var spec: BakeMaskLayoutSpec = BakeMaskLayoutSpec()
  var decoded: BakeDecodedImage?
  var gradientImage: CGImage?
  var gradientSize: CGSize = .zero
  var loadTask: URLSessionDataTask?
  var isLoading: Bool = false
  var maskLayer: CALayer?
  var lastBoundsSize: CGSize = .zero
  var lastScale: CGFloat = 0
  var lastHasCornerClip: Bool = false
}

@MainActor
private func bakeEnsureMaskLayer(state: BakeMaskState) -> CALayer {
  if let existing = state.maskLayer {
    return existing
  }
  let l = CALayer()
  l.actions = [
    "bounds": NSNull(),
    "position": NSNull(),
    "frame": NSNull(),
    "contents": NSNull(),
    "contentsScale": NSNull(),
  ]
  state.maskLayer = l
  return l
}

@MainActor
private func bakeApplyEmptyMaskLayer(state: BakeMaskState, on view: UIView) {
  let maskLayer = bakeEnsureMaskLayer(state: state)
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  maskLayer.frame = view.bounds
  maskLayer.contents = nil
  if view.layer.mask !== maskLayer {
    view.layer.mask = maskLayer
  }
  CATransaction.commit()
}

@MainActor
internal func bakeApplyLayerMaskOwner(on view: UIView) {
  let aux = bakeAuxState(for: view, create: false)
  let owner = BakeMaskLogic.resolveLayerMaskOwner(
    hasCssMask: aux?.maskState != nil,
    hasCornerMask: aux?.cornerMaskLayer != nil,
    suppressCornerMaskForEffects: aux?.suppressCornerMaskForEffects ?? false
  )
  switch owner {
  case .cssMask:
    if let state = aux?.maskState {
      let maskLayer = bakeEnsureMaskLayer(state: state)
      if view.layer.mask !== maskLayer {
        view.layer.mask = maskLayer
      }
    }
  case .cornerMask:
    if let corner = aux?.cornerMaskLayer, view.layer.mask !== corner {
      view.layer.mask = corner
    }
  case .none:
    if let mask = view.layer.mask,
       mask === aux?.maskState?.maskLayer || mask === aux?.cornerMaskLayer
    {
      view.layer.mask = nil
    }
  }
}

@MainActor
internal func bakeClearMask(on view: UIView) {
  guard let aux = bakeAuxState(for: view, create: false), let state = aux.maskState else { return }
  state.loadTask?.cancel()
  state.loadTask = nil
  state.isLoading = false
  let oldMaskLayer = state.maskLayer
  aux.maskState = nil
  if view.layer.mask === oldMaskLayer {
    view.layer.mask = nil
  }
  bakeApplyLayerMaskOwner(on: view)
}

@MainActor
internal func bakeApplyMask(
  spec cSpec: bake_apple_mask_spec,
  bundleDirectory: URL?,
  on view: UIView
) {
  guard let aux = bakeAuxState(for: view, create: true) else { return }
  let state = aux.maskState ?? {
    let s = BakeMaskState()
    aux.maskState = s
    return s
  }()

  let layoutSpec = BakeMaskLayoutSpec(
    sizeMode: cSpec.size_mode,
    repeatMode: cSpec.repeat_mode,
    widthAuto: cSpec.width_auto != 0,
    heightAuto: cSpec.height_auto != 0,
    widthPct: CGFloat(cSpec.width_pct),
    widthPx: CGFloat(cSpec.width_px),
    heightPct: CGFloat(cSpec.height_pct),
    heightPx: CGFloat(cSpec.height_px),
    posXPct: CGFloat(cSpec.pos_x_pct),
    posXPx: CGFloat(cSpec.pos_x_px),
    posYPct: CGFloat(cSpec.pos_y_pct),
    posYPx: CGFloat(cSpec.pos_y_px),
    useLuminance: cSpec.mask_mode != 0
  )
  state.spec = layoutSpec
  state.lastBoundsSize = .zero

  if cSpec.has_gradient != 0,
     cSpec.grad_width > 0,
     cSpec.grad_height > 0,
     let ptr = cSpec.grad_rgba,
     cSpec.grad_rgba_len >= Int(cSpec.grad_width) * Int(cSpec.grad_height) * 4
  {
    state.loadTask?.cancel()
    state.loadTask = nil
    state.isLoading = false
    state.url = ""
    state.svgXml = nil
    state.decoded = nil
    let bytes = Array(UnsafeBufferPointer(start: ptr, count: Int(cSpec.grad_width) * Int(cSpec.grad_height) * 4))
    state.gradientImage = BakeMaskLogic.makeMaskCGImageFromStraightRgba(
      width: Int(cSpec.grad_width),
      height: Int(cSpec.grad_height),
      rgba: bytes,
      useLuminance: layoutSpec.useLuminance
    )
    let scale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
    state.gradientSize = CGSize(
      width: CGFloat(cSpec.grad_width) / scale,
      height: CGFloat(cSpec.grad_height) / scale
    )
    bakeLayoutMaskLayer(of: view, forceRedraw: true)
    return
  }

  let url = BakeCStringWriter.decodeUTF8(cSpec.url, length: cSpec.url_len)
  state.gradientImage = nil
  guard !url.isEmpty else {
    bakeClearMask(on: view)
    return
  }
  if state.url == url && (state.decoded != nil || state.svgXml != nil) {
    bakeLayoutMaskLayer(of: view, forceRedraw: true)
    return
  }
  if state.url == url && state.isLoading {
    // Keep the in-flight HTTP fetch running when only mask-size/position/repeat/mode changed.
    bakeApplyEmptyMaskLayer(state: state, on: view)
    return
  }

  state.loadTask?.cancel()
  state.loadTask = nil
  state.isLoading = false
  state.url = url
  state.decoded = nil
  state.svgXml = nil
  state.svgNaturalSize = .zero

  if let svgXml = BakeMaskLogic.decodeSvgDataUri(url) {
    var nw: Double = 0
    var nh: Double = 0
    let utf8 = Array(svgXml.utf8)
    let parsed = utf8.withUnsafeBufferPointer { buf -> OpaquePointer? in
      guard let base = buf.baseAddress else { return nil }
      return bake_svg_parse_document(base, buf.count, &nw, &nh)
    }
    if let parsed {
      bake_svg_free(parsed)
      state.svgXml = svgXml
      state.svgNaturalSize = CGSize(width: max(1.0, nw), height: max(1.0, nh))
      bakeLayoutMaskLayer(of: view, forceRedraw: true)
      return
    }
  }

  // While a remote/async mask loads, mask evaluates to transparent so the view neither flashes
  // unmasked nor displays a stale previous mask.
  state.isLoading = true
  bakeApplyEmptyMaskLayer(state: state, on: view)

  let scale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
  BakeView.loadBackgroundImage(
    url: url,
    bundleDirectory: bundleDirectory,
    scale: scale,
    taskSlot: &state.loadTask
  ) { [weak view, weak state] decoded in
    guard let view, let state, state.url == url else { return }
    state.isLoading = false
    state.decoded = decoded
    bakeLayoutMaskLayer(of: view, forceRedraw: true)
  }
}

@MainActor
internal func bakeLayoutMaskLayer(of view: UIView, forceRedraw: Bool = false) {
  guard let aux = bakeAuxState(for: view, create: false), let state = aux.maskState else { return }
  let bounds = view.bounds
  guard bounds.width > 0.5, bounds.height > 0.5 else { return }
  let scale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
  let cornerClipPath = aux.cornerMaskLayer?.path
  let hasCornerClip = cornerClipPath != nil
  if !forceRedraw
    && state.lastBoundsSize == bounds.size
    && state.lastScale == scale
    && state.lastHasCornerClip == hasCornerClip
    && state.maskLayer != nil
  {
    return
  }

  guard let dims = BakeMaskLogic.clampedBitmapSize(widthPt: bounds.width, heightPt: bounds.height, scale: scale) else {
    return
  }
  guard let maskCG = bakeRenderMaskCGImage(
    state: state,
    bounds: bounds,
    pw: dims.width,
    ph: dims.height,
    scale: dims.effectiveScale,
    cornerClipPath: cornerClipPath
  ) else {
    bakeApplyEmptyMaskLayer(state: state, on: view)
    state.lastBoundsSize = bounds.size
    state.lastScale = scale
    state.lastHasCornerClip = hasCornerClip
    return
  }

  let maskLayer = bakeEnsureMaskLayer(state: state)
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  maskLayer.frame = bounds
  maskLayer.contentsScale = dims.effectiveScale
  maskLayer.contents = maskCG
  if view.layer.mask !== maskLayer {
    view.layer.mask = maskLayer
  }
  CATransaction.commit()

  state.lastBoundsSize = bounds.size
  state.lastScale = scale
  state.lastHasCornerClip = hasCornerClip
}

@MainActor
private func bakeRenderMaskCGImage(
  state: BakeMaskState,
  bounds: CGRect,
  pw: Int,
  ph: Int,
  scale: CGFloat,
  cornerClipPath: CGPath?
) -> CGImage? {
  let naturalSize: CGSize
  let tileImage: CGImage
  if let grad = state.gradientImage {
    naturalSize = state.gradientSize.width > 0 && state.gradientSize.height > 0 ? state.gradientSize : bounds.size
    tileImage = grad
  } else if let svgXml = state.svgXml {
    naturalSize = state.svgNaturalSize
    guard let layout = BakeMaskLogic.computeLayout(spec: state.spec, naturalSize: naturalSize, bounds: bounds),
          let tileDims = BakeMaskLogic.clampedBitmapSize(
            widthPt: layout.drawSize.width,
            heightPt: layout.drawSize.height,
            scale: scale
          )
    else {
      return nil
    }
    guard let svgUi = bakeRasterizeSvgXml(
      svgXml,
      width: Double(layout.drawSize.width),
      height: Double(layout.drawSize.height),
      scale: tileDims.effectiveScale,
      tintArgb: 0,
      pw: tileDims.width,
      ph: tileDims.height
    ), let cg = svgUi.cgImage else {
      return nil
    }
    return BakeMaskLogic.compositeMaskTiles(
      cgImage: cg,
      layout: layout,
      pw: pw,
      ph: ph,
      scale: scale,
      useLuminance: state.spec.useLuminance,
      cornerClipPath: cornerClipPath
    )
  } else if let decoded = state.decoded, let cg = decoded.image.cgImage {
    naturalSize = decoded.naturalSize
    tileImage = cg
  } else {
    return nil
  }

  guard let layout = BakeMaskLogic.computeLayout(spec: state.spec, naturalSize: naturalSize, bounds: bounds) else {
    return nil
  }
  // Gradient images already encoded luminance when built.
  let applyLum = state.gradientImage == nil && state.spec.useLuminance
  return BakeMaskLogic.compositeMaskTiles(
    cgImage: tileImage,
    layout: layout,
    pw: pw,
    ph: ph,
    scale: scale,
    useLuminance: applyLum,
    cornerClipPath: cornerClipPath
  )
}

@MainActor
internal func bakeSyncHostMasksAndBackdrop(
  host: BakeUIKitHost,
  doc: OpaquePointer,
  ctx: UnsafeMutableRawPointer,
  dpr: Float
) {
  let onBackdropBlur: bake_apple_backdrop_blur_cb = { ctx, viewPtr, radiusPt in
    guard let ctx, let viewPtr else { return }
    MainActor.assumeIsolated {
      let h = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
      let r = CGFloat(radiusPt)
      bakeSetBackdropBlurRadius(r, on: v)
      if r > 0 {
        h.backdropBlurViews.add(v)
      } else {
        h.backdropBlurViews.remove(v)
      }
    }
  }
  let onMask: bake_apple_mask_cb = { ctx, viewPtr, specPtr in
    guard let ctx, let viewPtr else { return }
    MainActor.assumeIsolated {
      let h = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
      if let specPtr {
        bakeApplyMask(spec: specPtr.pointee, bundleDirectory: h.bundleDirectory, on: v)
      } else {
        bakeClearMask(on: v)
      }
    }
  }
  bake_apple_doc_sync_backdrop_blur(doc, ctx, onBackdropBlur)
  bake_apple_doc_sync_masks(doc, ctx, dpr, onMask)
}
#endif
