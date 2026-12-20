#if canImport(UIKit)
import CBakeNativeRust
import UIKit

func bakeDrawBackgroundImage(
  _ decoded: BakeDecodedImage,
  spec: bake_bg_image_spec,
  in ctx: CGContext,
  bounds: CGRect,
  borderInsets: UIEdgeInsets = .zero
) {
  guard let layout = BakeViewBackgroundImageLayout.compute(
    spec: spec,
    naturalSize: decoded.naturalSize,
    bounds: bounds,
    borderInsets: BakeViewEdgeInsets(borderInsets)
  ) else { return }

  ctx.saveGState()
  ctx.clip(to: bounds)
  for tileRect in layout.tileRects() {
    decoded.image.draw(in: tileRect)
  }
  ctx.restoreGState()
}

func bakeBgOriginInsets(_ visual: bake_applied_visual?) -> UIEdgeInsets {
  guard let visual, visual.border_curve & 2 == 0 else { return .zero }
  return bakeBorderInsets(visual)
}

@MainActor
final class BakeBgImageLayerView: UIView, BakeDecorationView {
  var decoded: BakeDecodedImage?
  var spec = bake_bg_image_spec()
  var borderInsets: UIEdgeInsets = .zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    clipsToBounds = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func draw(_ rect: CGRect) {
    guard let decoded, let ctx = UIGraphicsGetCurrentContext(), bounds.width > 0, bounds.height > 0 else { return }
    bakeDrawBackgroundImage(decoded, spec: spec, in: ctx, bounds: bounds, borderInsets: borderInsets)
  }
}

/// Shared request lifetime and tiling layer for box and text backgrounds.
@MainActor
final class BakeBackgroundImage {
  private static let cache: NSCache<NSString, BakeDecodedImage> = {
    let c = NSCache<NSString, BakeDecodedImage>()
    c.totalCostLimit = 16 * 1024 * 1024
    c.countLimit = 64
    return c
  }()

  private(set) var view: BakeBgImageLayerView?
  private var source = ""
  private var style = bake_bg_image_spec()
  private var task: URLSessionDataTask?

  func apply(
    to owner: UIView, url: String, spec: bake_bg_image_spec, bundleDirectory: URL?,
    zPosition: CGFloat, onChange: @escaping @MainActor () -> Void
  ) {
    let changed = source != url
    guard changed || !bakeBgSpecsEqual(style, spec) else { return }
    source = url
    style = spec
    if !changed, let view {
      view.spec = spec
      view.setNeedsDisplay()
      return
    }
    let scale = max(1, owner.window?.screen.scale ?? UIScreen.main.scale)
    Self.load(url: url, bundleDirectory: bundleDirectory, scale: scale, taskSlot: &task) { [weak self, weak owner] decoded in
      guard let self, let owner, self.source == url else { return }
      if let decoded {
        let layerView = self.view ?? BakeBgImageLayerView(frame: owner.bounds)
        if self.view == nil {
          layerView.layer.zPosition = zPosition
          owner.insertSubview(layerView, at: 0)
          self.view = layerView
        }
        layerView.decoded = decoded
        layerView.spec = self.style
        layerView.frame = owner.bounds
        layerView.setNeedsDisplay()
      } else {
        self.view?.removeFromSuperview()
        self.view = nil
      }
      onChange()
    }
  }

  private static func load(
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
    if let cached = cache.object(forKey: cacheKeyStr as NSString) {
      onReady(cached)
      return
    }

    if url.hasPrefix("http://") || url.hasPrefix("https://"), let remoteURL = URL(string: url) {
      let task = URLSession.shared.dataTask(with: remoteURL) { data, _, _ in
        guard let data, let decoded = bakeDecodeNetworkImageOffMain(data, scale: scale, decodeAnimated: false) else { return }
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            cache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: decoded.memoryCost)
            onReady(decoded)
          }
        }
      }
      taskSlot = task
      task.resume()
      return
    }

    if let decoded = bakeDecodeLocalOrDataImage(src: url, bundleDirectory: bundleDirectory, scale: scale, decodeAnimated: false) {
      cache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: decoded.memoryCost)
      onReady(decoded)
    } else {
      onReady(nil)
    }
  }
}
#endif
