#if canImport(UIKit)
import CBakeNativeRust
import Darwin
import UIKit

// MARK: - BakeImageView

@MainActor
final class BakeImageView: UIView, BakeFramedView, BakePressableView {
  private static let cache: NSCache<NSString, BakeDecodedImage> = {
    let c = NSCache<NSString, BakeDecodedImage>()
    c.totalCostLimit = 32 * 1024 * 1024
    c.countLimit = 128
    return c
  }()

  static var activeEagerDecodes: Int = 0
  private static var eagerIdleCallbacks: [@MainActor () -> Void] = []

  static func whenEagerDecodesIdle(_ cb: @escaping @MainActor () -> Void) {
    if activeEagerDecodes <= 0 {
      cb()
    } else {
      eagerIdleCallbacks.append(cb)
    }
  }

  private static func finishEagerDecode() {
    activeEagerDecodes = max(0, activeEagerDecodes - 1)
    if activeEagerDecodes == 0 && !eagerIdleCallbacks.isEmpty {
      let cbs = eagerIdleCallbacks
      eagerIdleCallbacks.removeAll()
      for cb in cbs { cb() }
    }
  }

  private static func imageCost(_ decoded: BakeDecodedImage) -> Int {
    decoded.memoryCost
  }

  private let contentClipView = UIView()
  private let imageView = UIImageView()
  private lazy var animationPlayer = BakeAnimatedImagePlayer(imageView: imageView)
  private var tapGesture: BakeNativeTapGesture?
  private var activeTask: URLSessionDataTask?
  private var decodeGeneration: UInt64 = 0
  private var lastNaturalSize: CGSize = .zero
  private var lastCornerRadius: CGFloat = 0
  private var cornerMaskLayer: CAShapeLayer?
  private var borderOverlayLayer: CAShapeLayer?
  private var lastVisual: bake_applied_visual?
  private var currentDecoded: BakeDecodedImage?
  private var currentSpec = bake_image_spec(
    object_fit: 2,
    pos_x_pct: 0.5,
    pos_x_px: 0,
    pos_y_pct: 0.5,
    pos_y_px: 0,
    inset_top: 0,
    inset_right: 0,
    inset_bottom: 0,
    inset_left: 0
  )
  private var loadState: Int = 0 // 0 = idle, 1 = loaded, 2 = error
  private var lastErrorMessage: String = ""
  private var notifiedSource: String?
  private var onLoadListener: (@MainActor () -> Bool)?
  private var onErrorListener: (@MainActor (String) -> Bool)?
  private var lastImageLayoutSize: CGSize = CGSize(width: -1, height: -1)
  var bundleDirectory: URL?
  var onNaturalSize: (@MainActor (CGFloat, CGFloat) -> Void)?
  private(set) var sourceUri: String = ""

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    isMultipleTouchEnabled = true
    clipsToBounds = true
    contentClipView.clipsToBounds = true
    contentClipView.isUserInteractionEnabled = false
    imageView.contentMode = .scaleToFill
    imageView.clipsToBounds = false
    imageView.isUserInteractionEnabled = false
    contentClipView.addSubview(imageView)
    addSubview(contentClipView)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  /// The payload of `load`: the size of the file in CSS px, whatever the box and the scale are.
  var naturalSizeJson: String {
    let size = currentDecoded?.naturalSize ?? .zero
    return "{\"naturalWidth\":\(size.width),\"naturalHeight\":\(size.height)}"
  }

  /// Each handler says whether JavaScript got the event. Only then the picture counts as told.
  func setLoadHandlers(onLoad: (@MainActor () -> Bool)?, onError: (@MainActor (String) -> Bool)?) {
    onLoadListener = onLoad
    onErrorListener = onError
    if onLoad != nil || onError != nil { tellLoadAgain() }
  }

  /// Tells what became of the picture, if that is known and JavaScript has not heard it.
  func tellLoadAgain() {
    if loadState != 0, notifiedSource != sourceUri { scheduleLoadNotification(expectedSrc: sourceUri) }
  }

  private func scheduleLoadNotification(expectedSrc: String) {
    guard !expectedSrc.isEmpty else { return }
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.sourceUri == expectedSrc, self.notifiedSource != expectedSrc else { return }
        if self.loadState == 1, let cb = self.onLoadListener {
          // Set first: the handler can give the image another source, and that starts anew.
          self.notifiedSource = expectedSrc
          if !cb() { self.notifiedSource = nil }
        } else if self.loadState == 2, let cb = self.onErrorListener {
          self.notifiedSource = expectedSrc
          if !cb(self.lastErrorMessage) { self.notifiedSource = nil }
        }
      }
    }
  }

  override var isHidden: Bool {
    didSet {
      animationPlayer.setActive(window != nil && !isHidden)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    animationPlayer.setActive(window != nil && !isHidden)
  }

  private func applyDecodedImage(_ decoded: BakeDecodedImage?) {
    currentDecoded = decoded
    if let decoded, let animation = decoded.animation {
      animationPlayer.setAnimation(animation, active: window != nil && !isHidden)
    } else {
      animationPlayer.setAnimation(nil, active: false)
      imageView.image = decoded?.image
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if lastImageLayoutSize != bounds.size {
      lastImageLayoutSize = bounds.size
      layoutImageContent()
    }
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged || lastImageLayoutSize != bounds.size {
      lastImageLayoutSize = bounds.size
      layoutImageContent()
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    lastVisual = visual
    bakeApplyLayers(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      cornerMaskLayer: &cornerMaskLayer,
      borderOverlayLayer: &borderOverlayLayer
    )
    clipsToBounds = true
    layoutImageContent()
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

  private func layoutImageContent() {
    let visual = lastVisual
    let uniformRadius = cornerMaskLayer == nil && (visual?.hasUniformCornerRadii ?? true)
    let outerRadius = lastCornerRadius
    let curve: CALayerCornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular
    if uniformRadius {
      layer.cornerRadius = outerRadius
      layer.cornerCurve = curve
    }
    if let visual {
      bakeLayoutShapeBorder(
        in: bounds,
        visual: visual,
        vertical: bakeAuxState(for: self, create: false)?.verticalRadii,
        border: bakeBorderPaint,
        cornerMaskLayer: cornerMaskLayer,
        borderOverlayLayer: borderOverlayLayer
      )
    }

    let layout = BakeViewImageContentLayout.compute(
      spec: currentSpec,
      bounds: bounds,
      naturalSize: currentDecoded?.naturalSize,
      outerCornerRadius: outerRadius
    )
    contentClipView.frame = layout.clipFrame
    contentClipView.layer.cornerRadius = layout.clipCornerRadius
    contentClipView.layer.cornerCurve = curve
    imageView.frame = layout.imageFrame
  }

  private func notifyNaturalSize(of decoded: BakeDecodedImage?) {
    guard let decoded else { return }
    let w = decoded.naturalSize.width
    let h = decoded.naturalSize.height
    guard w > 0, h > 0 else { return }
    if abs(w - lastNaturalSize.width) > 0.5 || abs(h - lastNaturalSize.height) > 0.5 {
      lastNaturalSize = CGSize(width: w, height: h)
      onNaturalSize?(w, h)
    }
  }

  func applySource(_ src: String, spec: bake_image_spec) {
    let changed = sourceUri != src
    sourceUri = src
    currentSpec = spec
    guard changed else {
      layoutImageContent()
      return
    }

    activeTask?.cancel()
    activeTask = nil
    decodeGeneration &+= 1
    loadState = 0
    lastErrorMessage = ""
    notifiedSource = nil

    if src.isEmpty {
      applyDecodedImage(nil)
      lastNaturalSize = .zero
      layoutImageContent()
      return
    }

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    let cacheKeyStr = "\(bundleDirectory?.path ?? "")|\(src)"
    let cacheKey = cacheKeyStr as NSString
    if let cached = Self.cache.object(forKey: cacheKey) {
      applyDecodedImage(cached)
      layoutImageContent()
      if bounds.width <= 1 || bounds.height <= 1 {
        notifyNaturalSize(of: cached)
      }
      loadState = 1
      scheduleLoadNotification(expectedSrc: src)
      return
    }

    // 1. Remote HTTP(S) URL
    if src.hasPrefix("http://") || src.hasPrefix("https://"), let url = URL(string: src) {
      applyDecodedImage(nil)
      let expectedSrc = src
      let gen = decodeGeneration
      let maxPx = bounds.width > 1 && bounds.height > 1
        ? Int((max(bounds.width, bounds.height) * scale).rounded())
        : 0
      let task = URLSession.shared.dataTask(with: url) { [weak self] data, _, error in
        let decoded = data.flatMap { bakeDecodeNetworkImageOffMain($0, scale: scale, maxPixelSize: maxPx) }
        let errMsg = error?.localizedDescription ?? "decode failed: \(expectedSrc)"
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            if let decoded {
              Self.cache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: Self.imageCost(decoded))
            }
            guard let self, self.decodeGeneration == gen, self.sourceUri == expectedSrc else { return }
            if let decoded {
              self.applyDecodedImage(decoded)
              self.layoutImageContent()
              if self.bounds.width <= 1 || self.bounds.height <= 1 {
                self.notifyNaturalSize(of: decoded)
              }
              self.loadState = 1
            } else {
              self.loadState = 2
              self.lastErrorMessage = errMsg
            }
            self.scheduleLoadNotification(expectedSrc: expectedSrc)
          }
        }
      }
      activeTask = task
      task.resume()
      return
    }

    // 2. Local file://, asset://, bundle-relative assets/... — decode & pre-decompress in parallel
    //    on background cores so Frame 0 commits immediately without blocking the main thread.
    let isBelowFold = (spec.object_fit & 0x80) != 0
    if !src.hasPrefix("data:") {
      var fileURL: URL?
      @inline(__always)
      func isRegularFile(_ path: String) -> Bool {
        var st = Darwin.stat()
        return stat(path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFREG
      }
      if let dir = bundleDirectory, !src.hasPrefix("/"), !src.hasPrefix("file://"), !src.hasPrefix("asset://") {
        let rel = src.hasPrefix("./") ? String(src.dropFirst(2)) : src
        let direct = dir.appendingPathComponent(rel)
        if isRegularFile(direct.path) {
          fileURL = direct
        } else if let resolved = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory), resolved.isFileURL {
          fileURL = resolved
        }
      } else if let dir = bundleDirectory, src.hasPrefix("asset://") {
        let name = String(src.dropFirst(8)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let direct = dir.appendingPathComponent("assets").appendingPathComponent(name)
        if isRegularFile(direct.path) {
          fileURL = direct
        } else if let resolved = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory), resolved.isFileURL {
          fileURL = resolved
        }
      } else if let resolved = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory), resolved.isFileURL {
        fileURL = resolved
      } else if src.hasPrefix("file://") {
        fileURL = URL(string: src) ?? URL(fileURLWithPath: String(src.dropFirst(7)))
      } else if isRegularFile(src) {
        fileURL = URL(fileURLWithPath: src)
      }
      if let fileURL {
        let expectedSrc = src
        let gen = decodeGeneration
        let maxPx = bounds.width > 1 && bounds.height > 1
          ? Int((max(bounds.width, bounds.height) * scale).rounded())
          : 0
        let isEager = !isBelowFold
        if isEager {
          Self.activeEagerDecodes += 1
        }
        let decodeWork: @Sendable () -> Void = { [weak self] in
          let decoded = bakeDecodeFileImageOffMain(url: fileURL, scale: scale, maxPixelSize: maxPx)
          BakeReadyQueue.shared.enqueue {
            defer {
              if isEager {
                Self.finishEagerDecode()
              }
            }
            if let decoded {
              Self.cache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: Self.imageCost(decoded))
            }
            guard let self, self.decodeGeneration == gen, self.sourceUri == expectedSrc else { return }
            if let decoded {
              self.applyDecodedImage(decoded)
              self.layoutImageContent()
              if self.bounds.width <= 1 || self.bounds.height <= 1 {
                self.notifyNaturalSize(of: decoded)
              }
              self.loadState = 1
            } else {
              self.applyDecodedImage(nil)
              self.loadState = 2
              self.lastErrorMessage = "decode failed: \(expectedSrc)"
            }
            self.scheduleLoadNotification(expectedSrc: expectedSrc)
          }
        }
        if isBelowFold {
          DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.025, execute: decodeWork)
        } else {
          DispatchQueue.global(qos: .userInteractive).async(execute: decodeWork)
        }
        return
      }
    }

    // 3. Inline Data URI (base64 or URL-encoded SVG) or unresolved local asset
    let decoded = bakeDecodeLocalOrDataImage(src: src, bundleDirectory: bundleDirectory, scale: scale)
    if let decoded {
      Self.cache.setObject(decoded, forKey: cacheKey, cost: Self.imageCost(decoded))
      applyDecodedImage(decoded)
      layoutImageContent()
      if bounds.width <= 1 || bounds.height <= 1 {
        notifyNaturalSize(of: decoded)
      }
      loadState = 1
    } else {
      applyDecodedImage(nil)
      layoutImageContent()
      loadState = 2
      lastErrorMessage = "missing image: \(src)"
    }
    scheduleLoadNotification(expectedSrc: src)
  }
}
#endif
