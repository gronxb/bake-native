import CoreGraphics
import Foundation

/// Pure value representation of a CSS `mask-image` layout and mode spec (zero UIKit dependency).
internal struct BakeMaskLayoutSpec: Equatable {
  var sizeMode: UInt8 = 0
  var repeatMode: UInt8 = 3
  var widthAuto: Bool = true
  var heightAuto: Bool = true
  var widthPct: CGFloat = 0
  var widthPx: CGFloat = 0
  var heightPct: CGFloat = 0
  var heightPx: CGFloat = 0
  var posXPct: CGFloat = 0
  var posXPx: CGFloat = 0
  var posYPct: CGFloat = 0
  var posYPx: CGFloat = 0
  var useLuminance: Bool = false
}

/// Pure border-box tile placement for a CSS mask image.
internal struct BakeMaskTileLayout: Equatable {
  let drawSize: CGSize
  let origin: CGPoint
  let colRange: ClosedRange<Int>
  let rowRange: ClosedRange<Int>

  func tileRects() -> [CGRect] {
    var rects: [CGRect] = []
    let count = (rowRange.upperBound - rowRange.lowerBound + 1) * (colRange.upperBound - colRange.lowerBound + 1)
    rects.reserveCapacity(max(0, count))
    for r in rowRange {
      for c in colRange {
        rects.append(
          CGRect(
            x: origin.x + CGFloat(c) * drawSize.width,
            y: origin.y + CGFloat(r) * drawSize.height,
            width: drawSize.width,
            height: drawSize.height
          )
        )
      }
    }
    return rects
  }
}

internal enum BakeMaskLogic {
  /// Computes border-box mask tile geometry matching CSS Masking Level 1 (`mask-size`, `mask-position`,
  /// `mask-repeat`, with default `mask-origin: border-box`).
  static func computeLayout(
    spec: BakeMaskLayoutSpec,
    naturalSize: CGSize,
    bounds: CGRect
  ) -> BakeMaskTileLayout? {
    let boxW = bounds.width
    let boxH = bounds.height
    let natW = naturalSize.width
    let natH = naturalSize.height
    guard boxW > 0, boxH > 0, natW > 0, natH > 0,
          boxW.isFinite, boxH.isFinite, natW.isFinite, natH.isFinite
    else { return nil }

    let drawW: CGFloat
    let drawH: CGFloat
    switch spec.sizeMode {
    case 1: // cover
      let s = max(boxW / natW, boxH / natH)
      drawW = natW * s
      drawH = natH * s
    case 2: // contain
      let s = min(boxW / natW, boxH / natH)
      drawW = natW * s
      drawH = natH * s
    default: // explicit
      let tw: CGFloat? = spec.widthAuto ? nil : (boxW * spec.widthPct + spec.widthPx)
      let th: CGFloat? = spec.heightAuto ? nil : (boxH * spec.heightPct + spec.heightPx)
      switch (tw, th) {
      case let (w?, h?):
        drawW = w
        drawH = h
      case let (w?, nil):
        drawW = w
        drawH = w * (natH / natW)
      case let (nil, h?):
        drawW = h * (natW / natH)
        drawH = h
      case (nil, nil):
        drawW = natW
        drawH = natH
      }
    }
    guard drawW >= 0.5, drawH >= 0.5, drawW.isFinite, drawH.isFinite else { return nil }

    let originX = (boxW - drawW) * spec.posXPct + spec.posXPx
    let originY = (boxH - drawH) * spec.posYPct + spec.posYPx
    guard originX.isFinite, originY.isFinite else { return nil }
    let repX = (spec.repeatMode & 1) != 0
    let repY = (spec.repeatMode & 2) != 0

    let colStartF = repX ? floor((-originX) / drawW) : 0
    let colEndF = repX ? floor((boxW - 0.001 - originX) / drawW) : 0
    let rowStartF = repY ? floor((-originY) / drawH) : 0
    let rowEndF = repY ? floor((boxH - 0.001 - originY) / drawH) : 0
    guard colStartF.isFinite, colEndF.isFinite, rowStartF.isFinite, rowEndF.isFinite else { return nil }
    let minI = CGFloat(Int.min / 2)
    let maxI = CGFloat(Int.max / 2)
    let colStart = Int(max(minI, min(maxI, colStartF)))
    let colEnd = min(Int(max(minI, min(maxI, colEndF))), colStart + 256)
    let rowStart = Int(max(minI, min(maxI, rowStartF)))
    let rowEnd = min(Int(max(minI, min(maxI, rowEndF))), rowStart + 256)
    guard colStart <= colEnd, rowStart <= rowEnd else { return nil }

    return BakeMaskTileLayout(
      drawSize: CGSize(width: drawW, height: drawH),
      origin: CGPoint(x: originX, y: originY),
      colRange: colStart...colEnd,
      rowRange: rowStart...rowEnd
    )
  }

  /// Extracts SVG XML from a `data:image/svg+xml` URL (both base64 and percent-encoded forms).
  static func decodeSvgDataUri(_ url: String) -> String? {
    let lower = url.lowercased()
    guard lower.hasPrefix("data:image/svg+xml") else { return nil }
    if let range = url.range(of: ";base64,", options: .caseInsensitive) {
      let b64 = String(url[range.upperBound...])
      guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return nil }
      return String(data: data, encoding: .utf8)
    }
    guard let comma = url.firstIndex(of: ",") else { return nil }
    let raw = String(url[url.index(after: comma)...])
    return raw.removingPercentEncoding ?? raw
  }

  /// Converts straight RGBA8 pixels in-place so their alpha channel encodes CSS Masking Level 1
  /// luminance (`(0.2126*R + 0.7152*G + 0.0722*B) * A / 255`), writing opaque-white RGB with that
  /// alpha so `CALayer.mask` reads the exact mask value.
  static func convertStraightRgbaToLuminanceAlpha(_ rgba: inout [UInt8]) {
    let count = rgba.count / 4
    for i in 0..<count {
      let off = i * 4
      let a = rgba[off + 3]
      if a == 0 {
        rgba[off] = 0
        rgba[off + 1] = 0
        rgba[off + 2] = 0
        continue
      }
      let r = Double(rgba[off])
      let g = Double(rgba[off + 1])
      let b = Double(rgba[off + 2])
      let lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * Double(a) / 255.0
      let outA = UInt8(max(0, min(255, Int(lum.rounded()))))
      rgba[off] = outA
      rgba[off + 1] = outA
      rgba[off + 2] = outA
      rgba[off + 3] = outA
    }
  }

  /// Converts premultiplied RGBA8 pixels in-place so their alpha encodes CSS luminance (`0.2126*pR + 0.7152*pG + 0.0722*pB`).
  static func convertPremulRgbaToLuminanceAlpha(_ rgba: inout [UInt8]) {
    let count = rgba.count / 4
    for i in 0..<count {
      let off = i * 4
      let a = rgba[off + 3]
      if a == 0 {
        rgba[off] = 0
        rgba[off + 1] = 0
        rgba[off + 2] = 0
        continue
      }
      let lum = 0.2126 * Double(rgba[off]) + 0.7152 * Double(rgba[off + 1]) + 0.0722 * Double(rgba[off + 2])
      let outA = UInt8(max(0, min(255, Int(lum.rounded()))))
      rgba[off] = outA
      rgba[off + 1] = outA
      rgba[off + 2] = outA
      rgba[off + 3] = outA
    }
  }

  /// Creates a premultiplied RGBA8 `CGImage` from straight RGBA8 bytes (optionally converting
  /// luminance into the alpha channel for `mask-mode: luminance`).
  static func makeMaskCGImageFromStraightRgba(
    width: Int,
    height: Int,
    rgba: [UInt8],
    useLuminance: Bool
  ) -> CGImage? {
    guard width > 0, height > 0, rgba.count >= width * height * 4 else { return nil }
    var premul = [UInt8](repeating: 0, count: width * height * 4)
    if useLuminance {
      premul = Array(rgba.prefix(width * height * 4))
      convertStraightRgbaToLuminanceAlpha(&premul)
    } else {
      for i in 0..<(width * height) {
        let off = i * 4
        let a = rgba[off + 3]
        premul[off] = a
        premul[off + 1] = a
        premul[off + 2] = a
        premul[off + 3] = a
      }
    }
    let data = Data(premul)
    guard let provider = CGDataProvider(data: data as CFData) else { return nil }
    return CGImage(
      width: width,
      height: height,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    )
  }

  /// Upper bound on any single offscreen mask bitmap dimension (px) to guard against OOM.
  static let maxMaskBitmapDim: Int = 4096

  /// Ownership of `CALayer.mask` when CSS `mask-image`, non-uniform `border-radius`, and
  /// `effectsOverlay` interact on the same view.
  enum LayerMaskOwner: Equatable {
    case none
    case cornerMask
    case cssMask
  }

  /// Decides which mask owns `view.layer.mask`: CSS `mask-image` always wins (and composes any
  /// active non-uniform `cornerClipPath` inside its rendered mask bitmap), while clearing CSS
  /// `mask-image` restores `cornerMask` unless suppressed for effects padding.
  static func resolveLayerMaskOwner(
    hasCssMask: Bool,
    hasCornerMask: Bool,
    suppressCornerMaskForEffects: Bool
  ) -> LayerMaskOwner {
    if hasCssMask {
      return .cssMask
    }
    if hasCornerMask && !suppressCornerMaskForEffects {
      return .cornerMask
    }
    return .none
  }

  /// Computes integer bitmap pixel dimensions clamped to `maxDim` while preserving aspect ratio.
  static func clampedBitmapSize(
    widthPt: CGFloat,
    heightPt: CGFloat,
    scale: CGFloat,
    maxDim: Int = maxMaskBitmapDim
  ) -> (width: Int, height: Int, effectiveScale: CGFloat)? {
    guard widthPt.isFinite, heightPt.isFinite, scale.isFinite,
          widthPt > 0, heightPt > 0, scale > 0, maxDim > 0
    else { return nil }
    let rawW = widthPt * scale
    let rawH = heightPt * scale
    let maxRaw = max(rawW, rawH)
    let limit = CGFloat(maxDim)
    let downscale = maxRaw > limit ? (limit / maxRaw) : 1.0
    let effectiveScale = scale * downscale
    let pw = max(1, min(maxDim, Int((rawW * downscale).rounded())))
    let ph = max(1, min(maxDim, Int((rawH * downscale).rounded())))
    return (pw, ph, effectiveScale)
  }

  /// Composites tiled mask pixels into a premultiplied RGBA8 `CGImage`, optionally intersecting
  /// with `cornerClipPath` (in top-left UIKit point coordinates) for non-uniform `border-radius`.
  static func compositeMaskTiles(
    cgImage: CGImage,
    layout: BakeMaskTileLayout,
    pw: Int,
    ph: Int,
    scale: CGFloat,
    useLuminance: Bool,
    cornerClipPath: CGPath? = nil
  ) -> CGImage? {
    guard pw > 0, ph > 0, scale.isFinite, scale > 0 else { return nil }
    var pixels = [UInt8](repeating: 0, count: pw * ph * 4)
    let rendered = pixels.withUnsafeMutableBufferPointer { buf -> Bool in
      guard let base = buf.baseAddress,
            let ctx = CGContext(
              data: base,
              width: pw,
              height: ph,
              bitsPerComponent: 8,
              bytesPerRow: pw * 4,
              space: CGColorSpaceCreateDeviceRGB(),
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
      else { return false }
      ctx.interpolationQuality = .high
      // Flip into top-left UIKit point coordinates so tile rects and cornerClipPath align with CSS.
      ctx.translateBy(x: 0, y: CGFloat(ph))
      ctx.scaleBy(x: scale, y: -scale)
      if let clipPath = cornerClipPath {
        ctx.addPath(clipPath)
        ctx.clip()
      }
      for rect in layout.tileRects() {
        ctx.saveGState()
        // Un-flip locally when drawing CGImage (bottom-left oriented in CGContext).
        ctx.translateBy(x: rect.origin.x, y: rect.origin.y + rect.height)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: rect.width, height: rect.height))
        ctx.restoreGState()
      }
      return true
    }
    guard rendered else { return nil }
    if useLuminance {
      convertPremulRgbaToLuminanceAlpha(&pixels)
    }
    let data = Data(pixels)
    guard let provider = CGDataProvider(data: data as CFData) else { return nil }
    return CGImage(
      width: pw,
      height: ph,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: pw * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider,
      decode: nil,
      shouldInterpolate: false,
      intent: .defaultIntent
    )
  }
}
