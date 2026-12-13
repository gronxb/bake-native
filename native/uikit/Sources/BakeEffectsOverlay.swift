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
#endif
