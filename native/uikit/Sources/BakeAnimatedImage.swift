#if canImport(UIKit)
import Foundation
import ImageIO
import UIKit

/// One decoded frame of an animated raster image (APNG, GIF, or animated WebP).
struct BakeAnimatedImageFrame: @unchecked Sendable {
  let image: UIImage
  let delayMs: Int
  let byteCount: Int
}

/// Decoded frames, timing, loop count, and total memory footprint for an animated image.
final class BakeAnimatedImageData: @unchecked Sendable {
  let frames: [BakeAnimatedImageFrame]
  /// `0` means loop forever (matching APNG `num_plays` / GIF `loopCount` / WebP `loopCount`).
  let loopCount: Int
  let totalByteCount: Int

  init(frames: [BakeAnimatedImageFrame], loopCount: Int, totalByteCount: Int) {
    self.frames = frames
    self.loopCount = loopCount
    self.totalByteCount = totalByteCount
  }
}

private let bakeMaxAnimatedFrames = 240
private let bakeMaxAnimatedDecodedBytes = 24 * 1024 * 1024 // 24 MiB cap matching Android

/// Returns `true` only when `src` is a multi-frame APNG, GIF, or WebP container with animation metadata.
/// Static multi-image containers (`.ico`, `.icns`, multi-page `.tiff`, `.pdf`, `.heic` HDR/burst)
/// return `false` so they render frame 0 as a normal static image.
func bakeIsAnimatedImageSource(_ src: CGImageSource) -> Bool {
  guard CGImageSourceGetCount(src) > 1 else { return false }
  guard let uti = (CGImageSourceGetType(src) as String?)?.lowercased() else { return false }

  let containerProps = CGImageSourceCopyProperties(src, nil) as? [CFString: Any]
  let frameProps = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]

  switch uti {
  case "public.png":
    let pngFrame = frameProps?[kCGImagePropertyPNGDictionary] as? [CFString: Any]
    let pngContainer = containerProps?[kCGImagePropertyPNGDictionary] as? [CFString: Any]
    let hasApngMeta =
      pngFrame?[kCGImagePropertyAPNGDelayTime] != nil
        || pngFrame?[kCGImagePropertyAPNGUnclampedDelayTime] != nil
        || pngContainer?[kCGImagePropertyAPNGLoopCount] != nil
        || pngContainer?[kCGImagePropertyAPNGCanvasPixelWidth] != nil
    return hasApngMeta
  case "com.compuserve.gif":
    return frameProps?[kCGImagePropertyGIFDictionary] != nil
      || containerProps?[kCGImagePropertyGIFDictionary] != nil
  case "org.webmproject.webp":
    return frameProps?[kCGImagePropertyWebPDictionary] != nil
      || containerProps?[kCGImagePropertyWebPDictionary] != nil
  default:
    return false
  }
}

/// Extracts a frame's animation delay (in milliseconds) from ImageIO frame properties (APNG, GIF, WebP).
func bakeImageFrameDelayMs(_ src: CGImageSource, index: Int) -> Int {
  guard let props = CGImageSourceCopyPropertiesAtIndex(src, index, nil) as? [CFString: Any] else {
    return 100
  }
  let dicts: [(CFString, CFString, CFString)] = [
    (kCGImagePropertyPNGDictionary, kCGImagePropertyAPNGUnclampedDelayTime, kCGImagePropertyAPNGDelayTime),
    (kCGImagePropertyGIFDictionary, kCGImagePropertyGIFUnclampedDelayTime, kCGImagePropertyGIFDelayTime),
    (kCGImagePropertyWebPDictionary, kCGImagePropertyWebPUnclampedDelayTime, kCGImagePropertyWebPDelayTime),
  ]
  for (dictKey, unclampedKey, clampedKey) in dicts {
    if let dict = props[dictKey] as? [CFString: Any] {
      if let d = (dict[unclampedKey] as? NSNumber)?.doubleValue, d > 0 {
        return max(10, Int((d * 1000.0).rounded()))
      }
      if let d = (dict[clampedKey] as? NSNumber)?.doubleValue, d > 0 {
        return max(10, Int((d * 1000.0).rounded()))
      }
    }
  }
  return 100
}

/// Extracts the animation repeat count (`0` = infinite) from ImageIO container properties.
func bakeImageLoopCount(_ src: CGImageSource) -> Int {
  guard let props = CGImageSourceCopyProperties(src, nil) as? [CFString: Any] else {
    return 0
  }
  let dicts: [(CFString, CFString)] = [
    (kCGImagePropertyPNGDictionary, kCGImagePropertyAPNGLoopCount),
    (kCGImagePropertyGIFDictionary, kCGImagePropertyGIFLoopCount),
    (kCGImagePropertyWebPDictionary, kCGImagePropertyWebPLoopCount),
  ]
  for (dictKey, loopKey) in dicts {
    if let dict = props[dictKey] as? [CFString: Any],
       let count = (dict[loopKey] as? NSNumber)?.intValue {
      return max(0, count)
    }
  }
  return 0
}

/// Decodes an animated APNG, GIF, or WebP from `src` with downsampling and a decoded byte cap.
/// Returns `nil` for non-animated formats or when fewer than 2 frames fit inside the memory budget.
func bakeDecodeAnimatedImage(
  from src: CGImageSource,
  uiOrientation: UIImage.Orientation,
  natSize: CGSize,
  maxPixelSize: Int
) -> BakeDecodedImage? {
  guard bakeIsAnimatedImageSource(src) else { return nil }
  let count = CGImageSourceGetCount(src)
  let limit = min(count, bakeMaxAnimatedFrames)
  let capPx = maxPixelSize > 0 ? max(maxPixelSize, 64) : 2048
  let shouldDownsample = max(natSize.width, natSize.height) > CGFloat(capPx) && capPx >= 32

  let decodeOpts: CFDictionary = if shouldDownsample {
    [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: capPx,
    ] as CFDictionary
  } else {
    [
      kCGImageSourceShouldCache: true,
      kCGImageSourceShouldCacheImmediately: true,
    ] as CFDictionary
  }

  var frames: [BakeAnimatedImageFrame] = []
  frames.reserveCapacity(limit)
  var totalBytes = 0

  for i in 0..<limit {
    let cg: CGImage? = if shouldDownsample {
      CGImageSourceCreateThumbnailAtIndex(src, i, decodeOpts)
    } else {
      CGImageSourceCreateImageAtIndex(src, i, decodeOpts)
    }
    guard let cg else { continue }
    let frameBytes = max(1, cg.bytesPerRow * cg.height)
    if !frames.isEmpty && totalBytes + frameBytes > bakeMaxAnimatedDecodedBytes {
      break
    }
    let orientation: UIImage.Orientation = shouldDownsample ? .up : uiOrientation
    let uiImg = UIImage(cgImage: cg, scale: 1.0, orientation: orientation)
    let delayMs = bakeImageFrameDelayMs(src, index: i)
    frames.append(BakeAnimatedImageFrame(image: uiImg, delayMs: delayMs, byteCount: frameBytes))
    totalBytes += frameBytes
  }

  guard frames.count > 1 else { return nil }
  let loopCount = bakeImageLoopCount(src)
  let resolvedNat = (natSize.width > 0 && natSize.height > 0) ? natSize : frames[0].image.size
  let animation = BakeAnimatedImageData(frames: frames, loopCount: loopCount, totalByteCount: totalBytes)
  return BakeDecodedImage(image: frames[0].image, naturalSize: resolvedNat, animation: animation)
}

/// Lightweight per-frame scheduler that drives variable frame delays and finite `loopCount`
/// without allocating expanded `UIImage.animatedImage` arrays.
@MainActor
final class BakeAnimatedImagePlayer {
  private weak var imageView: UIImageView?
  private var data: BakeAnimatedImageData?
  nonisolated(unsafe) private var timer: Timer?
  private var frameIndex = 0
  private var completedLoops = 0
  private var isPlaying = false

  init(imageView: UIImageView) {
    self.imageView = imageView
  }

  deinit {
    timer?.invalidate()
  }

  func setAnimation(_ animation: BakeAnimatedImageData?, active: Bool) {
    stop()
    data = animation
    frameIndex = 0
    completedLoops = 0
    if let first = animation?.frames.first {
      imageView?.image = first.image
    }
    if active, let animation, animation.frames.count > 1 {
      start()
    }
  }

  func setActive(_ active: Bool) {
    if active {
      guard !isPlaying, let data, data.frames.count > 1 else { return }
      if data.loopCount > 0 && completedLoops >= data.loopCount { return }
      start()
    } else {
      pause()
    }
  }

  func stop() {
    isPlaying = false
    timer?.invalidate()
    timer = nil
  }

  private func pause() {
    isPlaying = false
    timer?.invalidate()
    timer = nil
  }

  private func start() {
    guard let data, data.frames.count > 1 else { return }
    isPlaying = true
    scheduleNextTick(delayMs: data.frames[frameIndex].delayMs)
  }

  private func scheduleNextTick(delayMs: Int) {
    timer?.invalidate()
    let interval = TimeInterval(max(10, delayMs)) / 1000.0
    let t = Timer(timeInterval: interval, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.advanceFrame()
      }
    }
    RunLoop.main.add(t, forMode: .common)
    timer = t
  }

  private func advanceFrame() {
    timer = nil
    guard isPlaying, let data, data.frames.count > 1 else { return }
    let next = frameIndex + 1
    if next >= data.frames.count {
      completedLoops += 1
      if data.loopCount > 0 && completedLoops >= data.loopCount {
        isPlaying = false
        return
      }
      frameIndex = 0
    } else {
      frameIndex = next
    }
    imageView?.image = data.frames[frameIndex].image
    scheduleNextTick(delayMs: data.frames[frameIndex].delayMs)
  }
}
#endif
