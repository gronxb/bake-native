import CoreGraphics
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Parsed CSS `text-shadow` entry forwarded from `bake-abi`.
struct BakeTextShadow: Equatable {
  let dx: CGFloat
  let dy: CGFloat
  let blur: CGFloat
  let argb: UInt32
}

/// Parses semicolon-delimited `dx,dy,blur,argb` text-shadow tuples from the native host.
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
/// (`box-shadow`, `outline`, `radial-gradient`, `conic-gradient`,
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

  var hasOutsets: Bool { padLeft > 0 || padTop > 0 || padRight > 0 || padBottom > 0 }

  static func install(
    on view: UIView, replacing overlay: BakeEffectsOverlayView?, clips: Bool,
    padLeft: CGFloat, padTop: CGFloat, padRight: CGFloat, padBottom: CGFloat,
    widthPx: Int, heightPx: Int, rgba: UnsafePointer<UInt8>, rgbaLen: Int, scale: CGFloat
  ) -> BakeEffectsOverlayView? {
    if clips && max(padLeft, padTop, padRight, padBottom) > 0 {
      guard bakeApplySuperlayerEffectsBitmap(
        to: view, padLeft: padLeft, padTop: padTop, widthPx: widthPx, heightPx: heightPx,
        rgba: rgba, rgbaLen: rgbaLen, scale: scale
      ) else { return overlay }
      overlay?.removeFromSuperview()
      return nil
    }
    let next = overlay ?? BakeEffectsOverlayView(frame: .zero)
    guard next.updateBitmap(
      padLeft: padLeft, padTop: padTop, padRight: padRight, padBottom: padBottom,
      widthPx: widthPx, heightPx: heightPx, rgba: rgba, rgbaLen: rgbaLen, scale: scale
    ) else { return overlay }
    bakeClearSuperlayerEffectsBitmap(of: view)
    if overlay == nil {
      next.layer.zPosition = -1001
      view.insertSubview(next, at: 0)
    }
    next.syncFrame(in: view.bounds)
    view.sendSubviewToBack(next)
    return next
  }

  private func updateBitmap(
    padLeft: CGFloat,
    padTop: CGFloat,
    padRight: CGFloat,
    padBottom: CGFloat,
    widthPx: Int,
    heightPx: Int,
    rgba: UnsafePointer<UInt8>,
    rgbaLen: Int,
    scale: CGFloat
  ) -> Bool {
    guard let cgImage = makeBakePremulCGImage(
      widthPx: widthPx, heightPx: heightPx, rgba: rgba, rgbaLen: rgbaLen
    ) else { return false }
    self.padLeft = padLeft
    self.padTop = padTop
    self.padRight = padRight
    self.padBottom = padBottom
    self.bitmapWidthPx = widthPx
    self.bitmapHeightPx = heightPx
    self.bitmapScale = max(1, scale)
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

/// Hides the box paint of `view` itself: its superlayer-hosted bitmap already holds the background, border and shadow.
@MainActor
func bakeSuppressNativeBoxPaint(of view: UIView) {
  view.backgroundColor = .clear
  view.layer.borderWidth = 0
  view.layer.shadowOpacity = 0
  bakePaddingBoxBackground(of: view)?.isHidden = true
  for sub in view.subviews where sub is BakeBorderRing {
    sub.isHidden = true
  }
  bakeAuxState(for: view, create: false)?.outerRingLayer?.isHidden = true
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
  // Undo bakeSuppressNativeBoxPaint for the parts that applying the visual again keeps as they are.
  bakePaddingBoxBackground(of: view)?.isHidden = false
  for sub in view.subviews where sub is BakeBorderRing {
    sub.isHidden = false
  }
  return true
}
#endif
