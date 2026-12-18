import CoreGraphics
import Foundation
#if canImport(UIKit)
import CoreImage
import UIKit
#endif

/// Parsed CSS `text-shadow` entry forwarded from `bake-abi`.
struct BakeTextShadow: Equatable {
  let dx: CGFloat
  let dy: CGFloat
  let blur: CGFloat
  let argb: UInt32
}

/// Parses semicolon-delimited `dx,dy,blur,argb` text-shadow tuples produced by `apple_extras.rs`.
func parseBakeTextShadows(_ spec: String) -> [BakeTextShadow] {
  guard !spec.isEmpty else { return [] }
  var out: [BakeTextShadow] = []
  for entry in spec.split(separator: ";") {
    let parts = entry.split(separator: ",")
    guard parts.count == 4,
          let dx = Double(parts[0]),
          let dy = Double(parts[1]),
          let blur = Double(parts[2]),
          let argb = UInt32(parts[3])
    else { continue }
    out.append(BakeTextShadow(dx: CGFloat(dx), dy: CGFloat(dy), blur: CGFloat(blur), argb: argb))
  }
  return out
}

#if canImport(UIKit)
/// Decoration image view rendering premultiplied RGBA8 CSS paint effects
/// (`box-shadow`, `outline`, `radial-gradient`, `conic-gradient`, CSS `filter`,
/// `background-clip: padding-box`) rasterized by `bake_core::paint_effects`.
@MainActor
final class BakeEffectsOverlayView: UIImageView, BakeDecorationView {
  var padLeft: CGFloat = 0
  var padTop: CGFloat = 0
  var padRight: CGFloat = 0
  var padBottom: CGFloat = 0
  var bitmapWidthPx: Int = 0
  var bitmapHeightPx: Int = 0
  var bitmapScale: CGFloat = 1
  var suppressChildren: Bool = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    contentMode = .scaleToFill
    backgroundColor = .clear
    clipsToBounds = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not implemented")
  }

  func updateBitmap(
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
  ) -> Bool {
    guard widthPx > 0, heightPx > 0, rgbaLen >= widthPx * heightPx * 4 else { return false }
    let data = Data(bytes: rgba, count: widthPx * heightPx * 4)
    guard let provider = CGDataProvider(data: data as CFData),
          let cgImage = CGImage(
            width: widthPx,
            height: heightPx,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: widthPx * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
          )
    else { return false }
    self.padLeft = padLeft
    self.padTop = padTop
    self.padRight = padRight
    self.padBottom = padBottom
    self.bitmapWidthPx = widthPx
    self.bitmapHeightPx = heightPx
    self.bitmapScale = max(1, scale)
    self.suppressChildren = suppressChildren
    self.image = UIImage(cgImage: cgImage, scale: self.bitmapScale, orientation: .up)
    return true
  }

  func syncFrame(in hostBounds: CGRect) {
    let w = bitmapWidthPx > 0 ? CGFloat(bitmapWidthPx) / bitmapScale : hostBounds.width + padLeft + padRight
    let h = bitmapHeightPx > 0 ? CGFloat(bitmapHeightPx) / bitmapScale : hostBounds.height + padTop + padBottom
    frame = CGRect(x: -padLeft, y: -padTop, width: w, height: h)
  }
}

/// Creates a premultiplied RGBA8 `CGImage` from raw bytes produced by `bake_core::paint_effects`.
func makeBakePremulCGImage(
  widthPx: Int,
  heightPx: Int,
  rgba: UnsafePointer<UInt8>,
  rgbaLen: Int
) -> CGImage? {
  guard widthPx > 0, heightPx > 0, rgbaLen >= widthPx * heightPx * 4 else { return nil }
  let data = Data(bytes: rgba, count: widthPx * heightPx * 4)
  guard let provider = CGDataProvider(data: data as CFData) else { return nil }
  return CGImage(
    width: widthPx,
    height: heightPx,
    bitsPerComponent: 8,
    bitsPerPixel: 32,
    bytesPerRow: widthPx * 4,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
    provider: provider,
    decode: nil,
    shouldInterpolate: false,
    intent: .defaultIntent
  )
}

/// Shared CoreImage context operating directly in sRGB pixel space (`workingColorSpace: NSNull()`)
/// so `CIGaussianBlur` matches Chromium / Skia `SkBlurImageFilter` gamma behavior.
private let bakeBackdropCIContext: CIContext = CIContext(options: [
  .workingColorSpace: NSNull(),
  .outputColorSpace: NSNull(),
])

/// Mirror-pads `cgImage` outward by `padPx` on every side using 2-pass separable periodic
/// `SkTileMode::kMirror` tiling (`O(X + Y)` draws instead of `O(X * Y)`), matching Chromium's
/// `SkiaRenderer` backdrop-filter boundary behavior even on thin bars or 1px viewport slivers.
func bakeMirrorPad(_ cgImage: CGImage, padPx: Int) -> (image: CGImage, pad: Int)? {
  let w = cgImage.width
  let h = cgImage.height
  let pad = max(0, padPx)
  guard w > 0, h > 0 else { return nil }
  guard pad > 0 else { return (cgImage, 0) }
  let outW = w + pad * 2
  let outH = h + pad * 2
  let space = cgImage.colorSpace ?? CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue

  // Pass 1: horizontal mirror padding (`w x h` -> `outW x h`).
  guard let horizCtx = CGContext(
    data: nil,
    width: outW,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: outW * 4,
    space: space,
    bitmapInfo: bitmapInfo
  ) else { return nil }
  horizCtx.interpolationQuality = .none
  let srcRect = CGRect(x: 0, y: 0, width: w, height: h)
  for tx in BakeBackdropBlurLogic.mirrorTiles(lengthPx: w, padPx: pad) {
    horizCtx.saveGState()
    horizCtx.clip(to: CGRect(x: tx.clipStart, y: 0, width: tx.clipLength, height: h))
    horizCtx.translateBy(x: tx.translate, y: 0)
    horizCtx.scaleBy(x: tx.scale, y: 1)
    horizCtx.draw(cgImage, in: srcRect)
    horizCtx.restoreGState()
  }
  guard let horizImage = horizCtx.makeImage() else { return nil }

  // Pass 2: vertical mirror padding (`outW x h` -> `outW x outH`).
  guard let vertCtx = CGContext(
    data: nil,
    width: outW,
    height: outH,
    bitsPerComponent: 8,
    bytesPerRow: outW * 4,
    space: space,
    bitmapInfo: bitmapInfo
  ) else { return nil }
  vertCtx.interpolationQuality = .none
  let horizRect = CGRect(x: 0, y: 0, width: outW, height: h)
  for ty in BakeBackdropBlurLogic.mirrorTiles(lengthPx: h, padPx: pad) {
    vertCtx.saveGState()
    vertCtx.clip(to: CGRect(x: 0, y: ty.clipStart, width: outW, height: ty.clipLength))
    vertCtx.translateBy(x: 0, y: ty.translate)
    vertCtx.scaleBy(x: 1, y: ty.scale)
    vertCtx.draw(horizImage, in: horizRect)
    vertCtx.restoreGState()
  }
  guard let padded = vertCtx.makeImage() else { return nil }
  return (padded, pad)
}

/// Applies a Gaussian blur matching CSS `backdrop-filter: blur(radiusPt)` to `cgImage` using
/// periodic mirrored edge reflection (`SkTileMode::kMirror`) and crops the result to `outputRectPx`
/// (in CoreImage bottom-left pixel coordinates of `cgImage`, defaulting to the full extent).
func bakeApplyGaussianBlur(
  to cgImage: CGImage,
  radiusPt: CGFloat,
  scale: CGFloat,
  outputRectPx: CGRect? = nil
) -> CGImage? {
  let sigmaPx = BakeBackdropBlurLogic.effectiveBlurSigmaPx(radiusPt: radiusPt, scale: scale)
  guard sigmaPx > 0, cgImage.width > 0, cgImage.height > 0 else { return nil }
  let padReq = Int(ceil(sigmaPx * 3.0))
  let padded = bakeMirrorPad(cgImage, padPx: padReq)
  let sourceCG = padded?.image ?? cgImage
  let pad = CGFloat(padded?.pad ?? 0)
  let input = CIImage(cgImage: sourceCG)
  let baseCrop = outputRectPx ?? CGRect(x: 0, y: 0, width: cgImage.width, height: cgImage.height)
  guard baseCrop.width >= 1, baseCrop.height >= 1 else { return nil }
  let cropRect = baseCrop.offsetBy(dx: pad, dy: pad)
  guard let filter = CIFilter(name: "CIGaussianBlur") else { return nil }
  filter.setValue(input.clampedToExtent(), forKey: kCIInputImageKey)
  filter.setValue(sigmaPx, forKey: kCIInputRadiusKey)
  guard let output = filter.outputImage?.cropped(to: cropRect) else { return nil }
  return bakeBackdropCIContext.createCGImage(output, from: cropRect)
}

/// Temporarily hides `view`, any siblings painted in front of `view` along the ancestor chain up
/// to `snapshotRoot`, and their superlayer-hosted decoration layers (`effectsHostLayer`,
/// `outerRingLayer`, `backdropBlurLayer`), returning previous `isHidden` states for restoration.
@MainActor
private func bakeHideForegroundViews(
  of view: UIView,
  upTo snapshotRoot: UIView
) -> (views: [(UIView, Bool)], layers: [(CALayer, Bool)]) {
  var savedViews: [(UIView, Bool)] = []
  var savedLayers: [(CALayer, Bool)] = []
  func hideDecorations(of target: UIView) {
    for l in bakeAuxSuperlayerDecorations(of: target) where !l.isHidden {
      savedLayers.append((l, false))
      l.isHidden = true
    }
  }
  var cur: UIView? = view
  while let node = cur, node !== snapshotRoot {
    guard let parent = node.superview else { break }
    let siblings = parent.subviews
    if let idx = siblings.firstIndex(where: { $0 === node }) {
      let nodeZ = node.layer.zPosition
      for (sibIdx, sib) in siblings.enumerated() {
        let sibZ = sib.layer.zPosition
        let isForeground = (sib === view)
          || (sib !== node && ((sibZ > nodeZ) || (sibZ == nodeZ && sibIdx > idx)))
        if isForeground {
          hideDecorations(of: sib)
          if !sib.isHidden {
            savedViews.append((sib, false))
            sib.isHidden = true
          }
        }
      }
    } else if node === view {
      hideDecorations(of: node)
      if !node.isHidden {
        savedViews.append((node, false))
        node.isHidden = true
      }
    }
    cur = parent
  }
  return (savedViews, savedLayers)
}

/// Snapshots the layers behind `view`, applies CSS `backdrop-filter: blur(radiusPt)`, and installs
/// the blurred image in a superlayer directly below `view.layer` so `view`'s own translucent
/// `backgroundColor` (e.g. `bg-black/10`) composites cleanly on top.
@MainActor
func bakeRefreshBackdropBlur(for view: UIView, in rootView: UIView, radiusPt: CGFloat) {
  guard BakeBackdropBlurLogic.shouldCaptureBackdrop(
          radiusPt: radiusPt,
          isHidden: view.isHidden,
          alpha: view.alpha,
          boundsSize: view.bounds.size,
          hasSuperlayer: view.superview?.layer != nil
        ),
        let superlayer = view.superview?.layer
  else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }
  let snapshotRoot: UIView = view.isDescendant(of: rootView) ? rootView : (rootView.window ?? rootView)
  guard view.isDescendant(of: snapshotRoot) else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }
  // Rendering the root lays out what it still owes. Do that now, before the element and what
  // covers it are hidden for the snapshot: a layout pass that saw them hidden would act on it (the
  // fixed overlay tore down an open dialog whose scrim it could no longer find).
  snapshotRoot.layoutIfNeeded()

  let rectInRoot = view.convert(view.bounds, to: snapshotRoot)
  guard rectInRoot.width > 0.5, rectInRoot.height > 0.5 else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }

  let scale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
  // Capture strictly inside the element's own border box intersected with `snapshotRoot.bounds`
  // on exact device-pixel boundaries, matching CSS Filter Effects Level 2 / Chromium
  // `SkiaRenderer`. Out-of-bounds blur taps are synthesized by periodic `kMirror` reflection in
  // `bakeApplyGaussianBlur`, preventing surrounding white page pixels from bleeding into edges.
  guard let captureRect = BakeBackdropBlurLogic.computeCaptureRectPt(
    targetInRoot: rectInRoot,
    rootBounds: snapshotRoot.bounds,
    scale: scale
  ) else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }

  CATransaction.begin()
  CATransaction.setDisableActions(true)
  let saved = bakeHideForegroundViews(of: view, upTo: snapshotRoot)

  let format = UIGraphicsImageRendererFormat()
  format.scale = scale
  format.opaque = true
  format.preferredRange = .standard
  let renderer = UIGraphicsImageRenderer(size: captureRect.size, format: format)
  let snapImage = renderer.image { ctx in
    if let bg = snapshotRoot.backgroundColor ?? rootView.backgroundColor {
      bg.setFill()
      ctx.fill(CGRect(origin: .zero, size: captureRect.size))
    }
    ctx.cgContext.translateBy(x: -captureRect.origin.x, y: -captureRect.origin.y)
    snapshotRoot.layer.render(in: ctx.cgContext)
  }

  for (v, wasHidden) in saved.views {
    v.isHidden = wasHidden
  }
  for (l, wasHidden) in saved.layers {
    l.isHidden = wasHidden
  }
  CATransaction.commit()

  guard let snapCG = snapImage.cgImage else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }
  let outputRectPx = BakeBackdropBlurLogic.computeBlurOutputRectPx(
    targetInRoot: rectInRoot,
    captureRect: captureRect,
    snapWidthPx: snapCG.width,
    snapHeightPx: snapCG.height,
    scale: scale
  )

  guard let blurredCG = bakeApplyGaussianBlur(to: snapCG, radiusPt: radiusPt, scale: scale, outputRectPx: outputRectPx),
        let blurLayer = bakeBackdropBlurLayer(of: view, create: true)
  else {
    bakeClearBackdropBlurLayer(of: view)
    return
  }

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
  blurLayer.removeFromSuperlayer()
  superlayer.insertSublayer(blurLayer, below: view.layer)
  blurLayer.anchorPoint = resolved.anchorPoint
  blurLayer.bounds = resolved.bounds
  blurLayer.position = resolved.position
  blurLayer.transform = view.layer.transform
  blurLayer.zPosition = resolved.zPosition
  blurLayer.opacity = resolved.opacity
  blurLayer.cornerRadius = resolved.cornerRadius
  blurLayer.cornerCurve = view.layer.cornerCurve
  blurLayer.masksToBounds = resolved.masksToBounds
  blurLayer.contents = blurredCG
  blurLayer.contentsScale = scale
  blurLayer.contentsGravity = .resize
  blurLayer.isHidden = resolved.isHidden
  CATransaction.commit()
}
#endif
