#if canImport(UIKit)
import CBakeNativeRust
import ImageIO
import UIKit

/// Rasterizes raw SVG XML bytes into a UIImage at the given display scale using `bake_svg`.
/// Thread-safe: calls only pure C/Rust (`bake_svg`) and CoreGraphics/UIImage initializers.
func bakeRasterizeSvgData(_ data: Data, scale: CGFloat) -> UIImage? {
  guard !data.isEmpty else { return nil }
  let safeScale = max(1.0, scale)
  var nw: Double = 0
  var nh: Double = 0
  guard let parsed = data.withUnsafeBytes({ raw -> OpaquePointer? in
    guard let base = raw.baseAddress?.assumingMemoryBound(to: UInt8.self), raw.count > 0 else { return nil }
    return bake_svg_parse_document(base, raw.count, &nw, &nh)
  }) else {
    return nil
  }
  defer { bake_svg_free(parsed) }

  let cssW = nw > 0 ? nw : 24.0
  let cssH = nh > 0 ? nh : 24.0
  let maxDim = 2048.0
  let fitScale = min(Double(safeScale), min(maxDim / max(1.0, cssW), maxDim / max(1.0, cssH)))
  let pw = max(1, Int((cssW * fitScale).rounded()))
  let ph = max(1, Int((cssH * fitScale).rounded()))

  var pixels = [UInt8](repeating: 0, count: pw * ph * 4)
  let ok = pixels.withUnsafeMutableBufferPointer { outBuf -> Bool in
    guard let ptr = outBuf.baseAddress else { return false }
    return bake_svg_rasterize(
      parsed,
      cssW, cssH,
      fitScale, 0, 0, fitScale, 0, 0,
      0, 0, 0, 1,
      UInt32(pw), UInt32(ph),
      ptr
    )
  }
  guard ok else { return nil }
  let outData = Data(pixels)
  guard let provider = CGDataProvider(data: outData as CFData),
        let cgImg = CGImage(
          width: pw,
          height: ph,
          bitsPerComponent: 8,
          bitsPerPixel: 32,
          bytesPerRow: pw * 4,
          space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
          provider: provider,
          decode: nil,
          shouldInterpolate: true,
          intent: .defaultIntent
        ) else {
    return nil
  }
  return UIImage(cgImage: cgImg, scale: CGFloat(fitScale), orientation: .up)
}

/// Rasterizes an inline SVG XML string at explicit CSS bounds + pixel size off the main thread.
func bakeRasterizeSvgXml(
  _ svgXml: String,
  width: Double,
  height: Double,
  scale: CGFloat,
  tintArgb: UInt32,
  pw: Int,
  ph: Int
) -> UIImage? {
  let utf8 = Array(svgXml.utf8)
  var nw: Double = 0
  var nh: Double = 0
  guard let parsed = utf8.withUnsafeBufferPointer({ buf -> OpaquePointer? in
    guard let base = buf.baseAddress else { return nil }
    return bake_svg_parse_document(base, buf.count, &nw, &nh)
  }) else {
    return nil
  }
  defer { bake_svg_free(parsed) }

  let cr: Double
  let cg: Double
  let cb: Double
  let ca: Double
  if tintArgb != 0 {
    let c = BakeViewARGBComponents(argb: tintArgb)
    ca = Double(c.a)
    cr = Double(c.r)
    cg = Double(c.g)
    cb = Double(c.b)
  } else {
    cr = 0
    cg = 0
    cb = 0
    ca = 1
  }

  var pixels = [UInt8](repeating: 0, count: pw * ph * 4)
  let ok = pixels.withUnsafeMutableBufferPointer { outBuf -> Bool in
    guard let ptr = outBuf.baseAddress else { return false }
    return bake_svg_rasterize(
      parsed,
      width, height,
      Double(scale), 0, 0, Double(scale), 0, 0,
      cr, cg, cb, ca,
      UInt32(pw), UInt32(ph),
      ptr
    )
  }
  guard ok else { return nil }
  let data = Data(pixels)
  guard let provider = CGDataProvider(data: data as CFData),
        let cgImg = CGImage(
          width: pw,
          height: ph,
          bitsPerComponent: 8,
          bitsPerPixel: 32,
          bytesPerRow: pw * 4,
          space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
          provider: provider,
          decode: nil,
          shouldInterpolate: true,
          intent: .defaultIntent
        ) else {
    return nil
  }
  return UIImage(cgImage: cgImg, scale: scale, orientation: .up)
}

final class BakeDecodedImage: @unchecked Sendable {
  let image: UIImage
  let naturalSize: CGSize
  let animation: BakeAnimatedImageData?
  let memoryCost: Int

  init(image: UIImage, naturalSize: CGSize, animation: BakeAnimatedImageData? = nil) {
    self.image = image
    self.naturalSize = naturalSize
    self.animation = animation
    if let animation {
      self.memoryCost = max(1, animation.totalByteCount)
    } else if let cg = image.cgImage {
      self.memoryCost = max(1, cg.bytesPerRow * cg.height)
    } else {
      let s = image.scale > 0 ? image.scale : 1.0
      self.memoryCost = max(1, Int(image.size.width * s) * Int(image.size.height * s) * 4)
    }
  }
}

/// Thread-safe queue of completed off-main media/symbol work ready to apply on MainActor.
/// Drained both on `DispatchQueue.main.async` and synchronously in `BakeNativeRootView.didMoveToWindow()`
/// so pre-warmed off-main decodes apply immediately on window attach with zero blank-frame flash.
final class BakeReadyQueue: @unchecked Sendable {
  static let shared = BakeReadyQueue()
  private let lock = NSLock()
  private var pending: [@MainActor () -> Void] = []

  func enqueue(_ work: @escaping @MainActor () -> Void) {
    lock.lock()
    pending.append(work)
    let needsDispatch = pending.count == 1
    lock.unlock()
    if needsDispatch {
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          BakeReadyQueue.shared.drain()
        }
      }
    }
  }

  @MainActor
  func drain() {
    while true {
      lock.lock()
      if pending.isEmpty {
        lock.unlock()
        return
      }
      let batch = pending
      pending.removeAll(keepingCapacity: true)
      lock.unlock()
      for item in batch {
        item()
      }
    }
  }
}

private func bakeUIImageOrientation(fromExif ori: Int) -> UIImage.Orientation {
  switch ori {
  case 2: .upMirrored
  case 3: .down
  case 4: .downMirrored
  case 5: .leftMirrored
  case 6: .right
  case 7: .rightMirrored
  case 8: .left
  default: .up
  }
}

private func bakeRasterDecodedImage(from img: UIImage) -> BakeDecodedImage {
  let s = img.scale > 0 ? img.scale : 1.0
  return BakeDecodedImage(image: img, naturalSize: CGSize(width: img.size.width * s, height: img.size.height * s))
}

/// ICO entries are alternative resolutions. With no requested size, use the largest.
private func bakeRasterImageIndex(_ src: CGImageSource, maxPixelSize: Int) -> Int {
  guard CGImageSourceGetType(src) as String? == "com.microsoft.ico" else { return 0 }
  let target = maxPixelSize > 0 ? maxPixelSize : Int.max
  var best = 0
  var bestSize = 0
  for index in 0..<CGImageSourceGetCount(src) {
    guard let props = CGImageSourceCopyPropertiesAtIndex(src, index, nil) as? [CFString: Any],
          let width = props[kCGImagePropertyPixelWidth] as? Int,
          let height = props[kCGImagePropertyPixelHeight] as? Int else { continue }
    let size = max(width, height)
    if size == target { return index }
    if bestSize < target ? size > bestSize : (size >= target && size < bestSize) {
      best = index
      bestSize = size
    }
  }
  return best
}

/// Decodes and pre-decompresses a local raster or SVG file off the main thread via ImageIO.
func bakeDecodeFileImageOffMain(url: URL, scale: CGFloat, maxPixelSize: Int, decodeAnimated: Bool = true) -> BakeDecodedImage? {
  if url.pathExtension.lowercased() == "svg" {
    guard let data = try? Data(contentsOf: url, options: .mappedIfSafe),
          let svgImg = bakeRasterizeSvgData(data, scale: scale) else { return nil }
    return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
  }
  if let src = CGImageSourceCreateWithURL(url as CFURL, nil) {
    let index = bakeRasterImageIndex(src, maxPixelSize: maxPixelSize)
    var natW: CGFloat = 0
    var natH: CGFloat = 0
    var exifOri = 1
    if let props = CGImageSourceCopyPropertiesAtIndex(src, index, nil) as? [CFString: Any] {
      let rawW = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue ?? 0
      let rawH = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue ?? 0
      exifOri = (props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
      if exifOri >= 5 && exifOri <= 8 {
        natW = CGFloat(rawH)
        natH = CGFloat(rawW)
      } else {
        natW = CGFloat(rawW)
        natH = CGFloat(rawH)
      }
    }
    if decodeAnimated, bakeIsAnimatedImageSource(src) {
      let uiOri = bakeUIImageOrientation(fromExif: exifOri)
      if let animated = bakeDecodeAnimatedImage(
        from: src,
        uiOrientation: uiOri,
        natSize: CGSize(width: natW, height: natH),
        maxPixelSize: maxPixelSize
      ) {
        return animated
      }
    }
    let capPx = maxPixelSize > 0 ? max(maxPixelSize, 64) : 2048
    if max(natW, natH) > CGFloat(capPx), capPx >= 32 {
      let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: capPx,
      ]
      if let cg = CGImageSourceCreateThumbnailAtIndex(src, index, opts as CFDictionary) {
        let img = UIImage(cgImage: cg, scale: 1.0, orientation: .up)
        let nat = (natW > 0 && natH > 0) ? CGSize(width: natW, height: natH) : CGSize(width: cg.width, height: cg.height)
        return BakeDecodedImage(image: img, naturalSize: nat)
      }
    }
    let opts: [CFString: Any] = [
      kCGImageSourceShouldCache: true,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    if let cg = CGImageSourceCreateImageAtIndex(src, index, opts as CFDictionary) {
      let uiOri = bakeUIImageOrientation(fromExif: exifOri)
      let img = UIImage(cgImage: cg, scale: 1.0, orientation: uiOri)
      let nat = (natW > 0 && natH > 0) ? CGSize(width: natW, height: natH) : CGSize(width: cg.width, height: cg.height)
      return BakeDecodedImage(image: img, naturalSize: nat)
    }
  }
  if let img = UIImage(contentsOfFile: url.path) {
    return bakeRasterDecodedImage(from: img.preparingForDisplay() ?? img)
  }
  if let data = try? Data(contentsOf: url) {
    if let img = UIImage(data: data) {
      return bakeRasterDecodedImage(from: img.preparingForDisplay() ?? img)
    }
    if let svgImg = bakeRasterizeSvgData(data, scale: scale) {
      return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
    }
  }
  return nil
}

/// Decodes an image (raster or SVG) from raw HTTP response bytes off the main thread.
func bakeDecodeNetworkImageOffMain(_ data: Data, scale: CGFloat, maxPixelSize: Int = 0, decodeAnimated: Bool = true) -> BakeDecodedImage? {
  if let src = CGImageSourceCreateWithData(data as CFData, nil) {
    let index = bakeRasterImageIndex(src, maxPixelSize: maxPixelSize)
    var natW: CGFloat = 0
    var natH: CGFloat = 0
    var exifOri = 1
    if let props = CGImageSourceCopyPropertiesAtIndex(src, index, nil) as? [CFString: Any] {
      let rawW = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue ?? 0
      let rawH = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue ?? 0
      exifOri = (props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
      if exifOri >= 5 && exifOri <= 8 {
        natW = CGFloat(rawH)
        natH = CGFloat(rawW)
      } else {
        natW = CGFloat(rawW)
        natH = CGFloat(rawH)
      }
    }
    if decodeAnimated, bakeIsAnimatedImageSource(src) {
      let uiOri = bakeUIImageOrientation(fromExif: exifOri)
      if let animated = bakeDecodeAnimatedImage(
        from: src,
        uiOrientation: uiOri,
        natSize: CGSize(width: natW, height: natH),
        maxPixelSize: maxPixelSize
      ) {
        return animated
      }
    }
    if let cg = CGImageSourceCreateImageAtIndex(src, index, nil) {
      let uiOri = bakeUIImageOrientation(fromExif: exifOri)
      let rawImg = UIImage(cgImage: cg, scale: 1.0, orientation: uiOri)
      let img = rawImg.preparingForDisplay() ?? rawImg
      return BakeDecodedImage(image: img, naturalSize: img.size)
    }
  }
  if let img = UIImage(data: data) {
    return bakeRasterDecodedImage(from: img.preparingForDisplay() ?? img)
  }
  if let svgImg = bakeRasterizeSvgData(data, scale: scale) {
    return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
  }
  return nil
}

/// Decodes an image (raster or SVG) from a data URI or local file URL synchronously.
@MainActor
func bakeDecodeLocalOrDataImage(src: String, bundleDirectory: URL?, scale: CGFloat, decodeAnimated: Bool = true) -> BakeDecodedImage? {
  if src.hasPrefix("data:") {
    let lower = src.lowercased()
    if lower.hasPrefix("data:image/svg+xml") {
      if let range = src.range(of: ";base64,", options: .caseInsensitive) {
        let b64 = String(src[range.upperBound...])
        if let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
           let svgImg = bakeRasterizeSvgData(data, scale: scale) {
          return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
        }
        return nil
      }
      if let comma = src.firstIndex(of: ",") {
        let raw = String(src[src.index(after: comma)...])
        let decoded = raw.removingPercentEncoding ?? raw
        if let svgImg = bakeRasterizeSvgData(Data(decoded.utf8), scale: scale) {
          return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
        }
      }
      return nil
    }
    if let range = src.range(of: ";base64,", options: .caseInsensitive) {
      let b64 = String(src[range.upperBound...])
      if let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) {
        return bakeDecodeNetworkImageOffMain(data, scale: scale, decodeAnimated: decodeAnimated)
      }
      return nil
    }
    return nil
  }

  let fileURL: URL?
  if let resolved = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory), resolved.isFileURL {
    fileURL = resolved
  } else if FileManager.default.fileExists(atPath: src) {
    fileURL = URL(fileURLWithPath: src)
  } else {
    fileURL = nil
  }

  guard let fileURL else { return nil }
  return bakeDecodeFileImageOffMain(url: fileURL, scale: scale, maxPixelSize: 0, decodeAnimated: decodeAnimated)
}

// MARK: - BakeChartView

@MainActor
final class BakeChartView: UIView, BakeFramedView {
  private static let noActions: [String: CAAction] = [
    "path": NSNull(),
    "strokeColor": NSNull(),
    "fillColor": NSNull(),
    "backgroundColor": NSNull(),
    "bounds": NSNull(),
    "position": NSNull(),
    "hidden": NSNull(),
  ]
  private let lineLayer = CAShapeLayer()
  private let dotLayer = CALayer()
  private var lastColorArgb: UInt32 = 0
  private var hasColor: Bool = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    isOpaque = false
    lineLayer.fillColor = nil
    lineLayer.lineWidth = 1.5
    lineLayer.lineCap = .round
    lineLayer.lineJoin = .round
    lineLayer.contentsScale = UIScreen.main.scale
    lineLayer.actions = Self.noActions
    dotLayer.bounds = CGRect(x: 0, y: 0, width: 6, height: 6)
    dotLayer.cornerRadius = 3
    dotLayer.isHidden = true
    dotLayer.actions = Self.noActions
    layer.addSublayer(lineLayer)
    layer.addSublayer(dotLayer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged {
      lineLayer.frame = bounds
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    bakeApplyLayers(self, visual)
  }

  func applyChart(pointer: UnsafePointer<Float>?, count: Int, colorArgb: UInt32) {
    if !hasColor || lastColorArgb != colorArgb {
      hasColor = true
      lastColorArgb = colorArgb
      let cgColor = bakeColor(colorArgb).cgColor
      lineLayer.strokeColor = cgColor
      dotLayer.backgroundColor = cgColor
    }
    guard let ptr = pointer, count >= 2, (count & 1) == 0 else {
      lineLayer.path = nil
      dotLayer.isHidden = true
      return
    }
    let path = CGMutablePath()
    path.move(to: CGPoint(x: CGFloat(ptr[0]), y: CGFloat(ptr[1])))
    var i = 2
    while i < count {
      path.addLine(to: CGPoint(x: CGFloat(ptr[i]), y: CGFloat(ptr[i + 1])))
      i += 2
    }
    lineLayer.path = path
    let ex = CGFloat(ptr[count - 2])
    let ey = CGFloat(ptr[count - 1])
    dotLayer.position = CGPoint(x: ex, y: ey)
    if dotLayer.isHidden {
      dotLayer.isHidden = false
    }
  }
}

// MARK: - BakeSvgView (Skia-parity bake-svg Rasterizer + Bounded Cache)

@MainActor
final class BakeSvgView: UIView, BakeFramedView, BakePressableView {
  private static let cache: NSCache<NSString, UIImage> = {
    let c = NSCache<NSString, UIImage>()
    c.totalCostLimit = 8 * 1024 * 1024
    c.countLimit = 128
    return c
  }()
  /// SVGs at or below this pixel count (e.g. icons and sparklines up to ~387x387 px) rasterize
  /// synchronously via `bake-svg` (`tiny-skia`) so they render on the first frame with Skia AA.
  private static let syncRasterPixelLimit = 150_000
  private let imageView = UIImageView()
  private var tapGesture: BakeNativeTapGesture?
  private(set) var svgXml: String = ""
  private var tintArgb: UInt32 = 0
  private var renderGeneration: UInt64 = 0

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    isMultipleTouchEnabled = true
    imageView.contentMode = .scaleAspectFit
    imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(imageView)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    // Keep the raster on whole pixels without stretching its fractional SVG viewport.
    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    imageView.frame = CGRect(
      x: 0, y: 0, width: (rect.width * scale).rounded() / scale, height: (rect.height * scale).rounded() / scale
    )
    if sizeChanged && !svgXml.isEmpty {
      rasterizeIfNeeded()
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    bakeApplyLayers(self, visual)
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

  func applySvg(_ xml: String, tintArgb: UInt32 = 0) {
    if svgXml != xml || self.tintArgb != tintArgb {
      svgXml = xml
      self.tintArgb = tintArgb
      rasterizeIfNeeded()
    }
  }

  private func rasterizeIfNeeded() {
    guard !svgXml.isEmpty, bounds.width > 0, bounds.height > 0 else {
      renderGeneration &+= 1
      imageView.image = nil
      return
    }
    imageView.isHidden = false

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    let pw = max(1, Int((bounds.width * scale).rounded()))
    let ph = max(1, Int((bounds.height * scale).rounded()))
    let keyStr = "\(bounds.width)x\(bounds.height)@\(scale):\(tintArgb):\(svgXml)"
    if let cached = Self.cache.object(forKey: keyStr as NSString) {
      renderGeneration &+= 1
      imageView.image = cached
      return
    }
    renderGeneration &+= 1
    let gen = renderGeneration
    let xml = svgXml
    let w = Double(bounds.width)
    let h = Double(bounds.height)
    let tint = tintArgb
    let pixelCost = pw * ph * 4
    if pw * ph <= Self.syncRasterPixelLimit {
      if let img = bakeRasterizeSvgXml(xml, width: w, height: h, scale: scale, tintArgb: tint, pw: pw, ph: ph) {
        Self.cache.setObject(img, forKey: keyStr as NSString, cost: pixelCost)
        imageView.image = img
      }
      return
    }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let img = bakeRasterizeSvgXml(xml, width: w, height: h, scale: scale, tintArgb: tint, pw: pw, ph: ph) else {
        return
      }
      BakeReadyQueue.shared.enqueue {
        Self.cache.setObject(img, forKey: keyStr as NSString, cost: pixelCost)
        guard let self, self.renderGeneration == gen else { return }
        self.imageView.image = img
      }
    }
  }
}
#endif
