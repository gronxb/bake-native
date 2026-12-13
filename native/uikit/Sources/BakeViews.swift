#if canImport(UIKit)
import AVFoundation
import CBakeNativeRust
import CoreText
import Darwin
import ImageIO
import UIKit

@MainActor
protocol BakeFramedView: AnyObject {
  func applyFrame(_ rect: CGRect)
  func applyVisual(_ visual: bake_applied_visual)
}

@MainActor
protocol BakePressableView: AnyObject {
  func setPressHandler(_ handler: (@MainActor () -> Void)?)
}

@MainActor
public protocol BakeNativeCustomView: AnyObject {
  func applyCustomPayload(_ payload: String)
  var onCustomEvent: (@MainActor (_ event: String, _ payloadJson: String?) -> Void)? { get set }
}

/// A native container can route each direct child to a separate content view.
/// The returned view uses the container's coordinate space for child frames.
@MainActor
public protocol BakeNativeChildContainer: BakeNativeCustomView {
  func contentView(forChildAt index: Int) -> UIView
}

/// Optional protocol for custom views whose content height (or width) is measured natively
/// and reported back into BakeNative's layout tree (e.g. rich text / markdown views).
@MainActor
public protocol BakeNativeCustomViewMeasuring: BakeNativeCustomView {
  var onIntrinsicSize: (@MainActor (_ width: CGFloat, _ height: CGFloat) -> Void)? { get set }
}

@MainActor
public final class BakeNativeCustomViewRegistry {
  public static let shared = BakeNativeCustomViewRegistry()
  private var factories: [UInt32: (name: String?, make: @MainActor () -> UIView)] = [:]
  private static let builtins = Dictionary(uniqueKeysWithValues: ["CameraView", "WebView"].map { (typeId(for: $0), $0) })

  /// Deterministic CustomView type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
  /// mapped into `[1000, 60999]`). Matches `customViewTypeId(name)` in JS, Kotlin, and Rust.
  public static func typeId(for name: String) -> UInt32 {
    var h: UInt32 = 0x811c_9dc5
    for byte in name.utf8 {
      h ^= UInt32(byte)
      h = h &* 0x0100_0193
    }
    return 1000 + (h % 60_000)
  }

  public func register(typeId: UInt32, factory: @escaping @MainActor () -> UIView) {
    factories[typeId] = (nil, factory)
  }

  public func register(name: String, factory: @escaping @MainActor () -> UIView) {
    let id = Self.typeId(for: name)
    if let previous = factories[id]?.name ?? Self.builtins[id] {
      precondition(previous == name, "Custom views \(previous) and \(name) share type ID \(id)")
    }
    factories[id] = (name, factory)
  }

  public func unregister(typeId: UInt32) {
    factories.removeValue(forKey: typeId)
  }

  public func unregister(name: String) {
    let id = Self.typeId(for: name)
    if let registered = factories[id]?.name, registered != name { return }
    factories.removeValue(forKey: id)
  }

  public func create(typeId: UInt32) -> UIView? {
    factories[typeId]?.make()
  }
}

@inline(__always)
func bakeColor(_ argb: UInt32) -> UIColor {
  let a = CGFloat((argb >> 24) & 0xFF) / 255.0
  let r = CGFloat((argb >> 16) & 0xFF) / 255.0
  let g = CGFloat((argb >> 8) & 0xFF) / 255.0
  let b = CGFloat(argb & 0xFF) / 255.0
  return UIColor(red: r, green: g, blue: b, alpha: a)
}

@MainActor
private var bakeFontCache: [UInt64: UIFont] = [:]

@MainActor
private var bakeFontAttrsCache: [UInt64: [NSAttributedString.Key: Any]] = [:]

@MainActor
private var bakeCTFontAttrsCache: [UInt64: CFDictionary] = [:]

@inline(__always)
private func bakeFontCacheKey(size: CGFloat, weight: UInt16, italic: Bool) -> UInt64 {
  let safeSize = max(1, size)
  let sizeQ = UInt64((safeSize * 4.0).rounded())
  let wBucket: UInt64 = switch weight {
  case 0...150: 0
  case 151...250: 1
  case 251...350: 2
  case 351...450: 3
  case 451...550: 4
  case 551...650: 5
  case 651...750: 6
  case 751...850: 7
  default: 8
  }
  return (sizeQ << 5) | (wBucket << 1) | (italic ? 1 : 0)
}

@MainActor
enum BakeFontRegistry {
  static var defaultFamily: String?
  static var fallbackFamilies: [String] = []

  static func setDefaultFamily(_ family: String?) {
    defaultFamily = family
    invalidateCaches()
  }

  static func setFallbackFamilies(_ families: [String]) {
    if fallbackFamilies == families { return }
    fallbackFamilies = families
    invalidateCaches()
  }

  private static func invalidateCaches() {
    bakeFontCache.removeAll(keepingCapacity: true)
    bakeFontAttrsCache.removeAll(keepingCapacity: true)
    bakeCTFontAttrsCache.removeAll(keepingCapacity: true)
  }
}

@MainActor
@inline(__always)
func bakeFont(size: CGFloat, weight: UInt16, italic: Bool = false) -> UIFont {
  let key = bakeFontCacheKey(size: size, weight: weight, italic: italic)
  if let cached = bakeFontCache[key] {
    return cached
  }
  let safeSize = max(1, size)
  if let fam = BakeFontRegistry.defaultFamily, !fam.isEmpty {
    let customBase = UIFont(name: fam, size: safeSize)
      ?? UIFont(descriptor: UIFontDescriptor(fontAttributes: [.family: fam]), size: safeSize)
    var desc = customBase.fontDescriptor
    if italic, let italicDesc = desc.withSymbolicTraits(.traitItalic) {
      desc = italicDesc
    }
    let fallbacks = BakeFontRegistry.fallbackFamilies.filter { $0.caseInsensitiveCompare(fam) != .orderedSame }
    if !fallbacks.isEmpty {
      let cascade = fallbacks.map { UIFontDescriptor(fontAttributes: [.family: $0]) }
      desc = desc.addingAttributes([.cascadeList: cascade])
    }
    let resolved = UIFont(descriptor: desc, size: safeSize)
    if bakeFontCache.count >= 512 {
      bakeFontCache.removeAll(keepingCapacity: true)
    }
    bakeFontCache[key] = resolved
    return resolved
  }
  let w: UIFont.Weight = switch weight {
  case 0...150: .ultraLight
  case 151...250: .thin
  case 251...350: .light
  case 351...450: .regular
  case 451...550: .medium
  case 551...650: .semibold
  case 651...750: .bold
  case 751...850: .heavy
  default: .black
  }
  let base = UIFont.systemFont(ofSize: safeSize, weight: w)
  let resolved: UIFont
  if italic {
    if let desc = base.fontDescriptor.withSymbolicTraits(.traitItalic) {
      resolved = UIFont(descriptor: desc, size: safeSize)
    } else {
      resolved = UIFont.italicSystemFont(ofSize: safeSize)
    }
  } else {
    resolved = base
  }
  if bakeFontCache.count >= 512 {
    bakeFontCache.removeAll(keepingCapacity: true)
  }
  bakeFontCache[key] = resolved
  return resolved
}

@MainActor
@inline(__always)
func bakeFontAttrs(size: CGFloat, weight: UInt16, italic: Bool = false) -> (UIFont, [NSAttributedString.Key: Any]) {
  let key = bakeFontCacheKey(size: size, weight: weight, italic: italic)
  let font = bakeFont(size: size, weight: weight, italic: italic)
  if let attrs = bakeFontAttrsCache[key] {
    return (font, attrs)
  }
  let attrs: [NSAttributedString.Key: Any] = [.font: font]
  if bakeFontAttrsCache.count >= 512 {
    bakeFontAttrsCache.removeAll(keepingCapacity: true)
  }
  bakeFontAttrsCache[key] = attrs
  return (font, attrs)
}

@MainActor
@inline(__always)
func bakeCTFontAttrs(size: CGFloat, weight: UInt16, italic: Bool = false) -> (UIFont, CFDictionary) {
  let key = bakeFontCacheKey(size: size, weight: weight, italic: italic)
  let font = bakeFont(size: size, weight: weight, italic: italic)
  if let attrs = bakeCTFontAttrsCache[key] {
    return (font, attrs)
  }
  let attrs = [kCTFontAttributeName: font as CTFont] as CFDictionary
  if bakeCTFontAttrsCache.count >= 512 {
    bakeCTFontAttrsCache.removeAll(keepingCapacity: true)
  }
  bakeCTFontAttrsCache[key] = attrs
  return (font, attrs)
}

/// Applies layout frame without fighting an active `transform` or non-center `layer.anchorPoint`.
@MainActor
func bakeApplyFrame(_ view: UIView, _ rect: CGRect) {
  let anchor = view.layer.anchorPoint
  if CATransform3DIsIdentity(view.layer.transform) && anchor == CGPoint(x: 0.5, y: 0.5) {
    if view.frame != rect { view.frame = rect }
  } else {
    let targetBounds = CGRect(origin: .zero, size: rect.size)
    if view.bounds != targetBounds {
      view.bounds = targetBounds
    }
    let targetPos = CGPoint(
      x: rect.origin.x + rect.size.width * anchor.x,
      y: rect.origin.y + rect.size.height * anchor.y
    )
    if view.layer.position != targetPos {
      view.layer.position = targetPos
    }
  }
  bakeLayoutOuterRing(of: view)
}

/// Builds a clockwise rounded-rectangle `CGPath` with independent corner radii.
func bakeRoundedRectPath(in rect: CGRect, tl: CGFloat, tr: CGFloat, br: CGFloat, bl: CGFloat) -> CGPath {
  let w = max(0, rect.width)
  let h = max(0, rect.height)
  let maxR = min(w, h) * 0.5
  let rTL = min(max(0, tl), maxR)
  let rTR = min(max(0, tr), maxR)
  let rBR = min(max(0, br), maxR)
  let rBL = min(max(0, bl), maxR)

  let minX = rect.minX
  let minY = rect.minY
  let maxX = rect.maxX
  let maxY = rect.maxY

  let path = CGMutablePath()
  path.move(to: CGPoint(x: minX + rTL, y: minY))
  path.addLine(to: CGPoint(x: maxX - rTR, y: minY))
  if rTR > 0 {
    path.addArc(center: CGPoint(x: maxX - rTR, y: minY + rTR), radius: rTR, startAngle: -.pi / 2, endAngle: 0, clockwise: false)
  }
  path.addLine(to: CGPoint(x: maxX, y: maxY - rBR))
  if rBR > 0 {
    path.addArc(center: CGPoint(x: maxX - rBR, y: maxY - rBR), radius: rBR, startAngle: 0, endAngle: .pi / 2, clockwise: false)
  }
  path.addLine(to: CGPoint(x: minX + rBL, y: maxY))
  if rBL > 0 {
    path.addArc(center: CGPoint(x: minX + rBL, y: maxY - rBL), radius: rBL, startAngle: .pi / 2, endAngle: .pi, clockwise: false)
  }
  path.addLine(to: CGPoint(x: minX, y: minY + rTL))
  if rTL > 0 {
    path.addArc(center: CGPoint(x: minX + rTL, y: minY + rTL), radius: rTL, startAngle: .pi, endAngle: 1.5 * .pi, clockwise: false)
  }
  path.closeSubpath()
  return path
}

/// A corner's horizontal and vertical radius.
typealias BakeCornerRadii = (x: CGFloat, y: CGFloat)

/// The rect with elliptical corners (tl, tr, br, bl), scaled down together until adjacent radii
/// fit each side (CSS Backgrounds 3 §5.5).
func bakeEllipticalRoundedRectPath(
  in rect: CGRect, _ tl: BakeCornerRadii, _ tr: BakeCornerRadii, _ br: BakeCornerRadii, _ bl: BakeCornerRadii
) -> CGPath {
  let w = max(0, rect.width)
  let h = max(0, rect.height)
  let fit = { (len: CGFloat, sum: CGFloat) in sum > len ? len / sum : 1 }
  let f = min(fit(w, tl.x + tr.x), fit(w, bl.x + br.x), fit(h, tl.y + bl.y), fit(h, tr.y + br.y))
  let s = { (c: BakeCornerRadii) -> BakeCornerRadii in c.x > 0 && c.y > 0 ? (c.x * f, c.y * f) : (0, 0) }
  let (a, b, c, d) = (s(tl), s(tr), s(br), s(bl))
  let path = CGMutablePath()
  // A quarter ellipse: a unit arc scaled by the radii about the corner's center.
  func corner(_ r: BakeCornerRadii, cx: CGFloat, cy: CGFloat, from: CGFloat) {
    guard r.x > 0 else { return }
    path.addArc(
      center: .zero, radius: 1, startAngle: from, endAngle: from + .pi / 2, clockwise: false,
      transform: CGAffineTransform(a: r.x, b: 0, c: 0, d: r.y, tx: cx, ty: cy))
  }
  path.move(to: CGPoint(x: rect.minX + a.x, y: rect.minY))
  path.addLine(to: CGPoint(x: rect.maxX - b.x, y: rect.minY))
  corner(b, cx: rect.maxX - b.x, cy: rect.minY + b.y, from: -.pi / 2)
  path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - c.y))
  corner(c, cx: rect.maxX - c.x, cy: rect.maxY - c.y, from: 0)
  path.addLine(to: CGPoint(x: rect.minX + d.x, y: rect.maxY))
  corner(d, cx: rect.minX + d.x, cy: rect.maxY - d.y, from: .pi / 2)
  path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + a.y))
  corner(a, cx: rect.minX + a.x, cy: rect.minY + a.y, from: .pi)
  path.closeSubpath()
  return path
}

// MARK: - Pointer & Decoration Weak Storage (pure Swift, zero ObjC runtime)

@MainActor
private final class BakeViewAuxState {
  var pointerRecognizer: BakePointerRecognizer?
  var baseTransform: CGAffineTransform = .identity
  var stickyOffset: CGPoint = .zero
  var layoutFrame: CGRect = .zero
  var isHoistedOverlay: Bool = false
  var hoistedOriginOffset: CGPoint?
  var isPinnedChrome: Bool = false
  var isFixedPosition: Bool = false
  var hasStickyConstraint: Bool = false
  var touchActionMask: UInt32 = 0
  var outerRingLayer: CAShapeLayer?
  var outerRingVisual: bake_applied_visual?
  var effectsHostLayer: CALayer?
  var effectsImageLayer: CALayer?
  var effectsHostRect: CGRect = .zero
}

@MainActor
private let bakeAuxTable = NSMapTable<UIView, BakeViewAuxState>.weakToStrongObjects()

@MainActor
private func bakeAuxState(for view: UIView, create: Bool) -> BakeViewAuxState? {
  if let existing = bakeAuxTable.object(forKey: view) {
    return existing
  }
  guard create else { return nil }
  let state = BakeViewAuxState()
  bakeAuxTable.setObject(state, forKey: view)
  return state
}

@MainActor
extension UIView {
  /// Whether the view has pointer handlers (`bakeSetPointerHandler`).
  var bakeHasPointerHandler: Bool {
    bakeAuxState(for: self, create: false)?.pointerRecognizer != nil
  }

  func bakeSetPointerHandler(_ handler: (@MainActor (String, [String: Any]) -> Void)?) {
    if let existing = bakeAuxState(for: self, create: false)?.pointerRecognizer {
      removeGestureRecognizer(existing)
      bakeAuxState(for: self, create: false)?.pointerRecognizer = nil
    }
    if let handler {
      let rec = BakePointerRecognizer(onPointer: handler)
      addGestureRecognizer(rec)
      bakeAuxState(for: self, create: true)?.pointerRecognizer = rec
      isUserInteractionEnabled = true
    }
  }

  var bakeBaseTransform: CGAffineTransform {
    get { bakeAuxState(for: self, create: false)?.baseTransform ?? .identity }
    set {
      bakeAuxState(for: self, create: true)?.baseTransform = newValue
      bakeApplyCombinedTransform()
    }
  }

  var bakeStickyOffset: CGPoint {
    get {
      if let bv = self as? BakeView { return bv.inlineStickyOffset }
      return bakeAuxState(for: self, create: false)?.stickyOffset ?? .zero
    }
    set {
      if let bv = self as? BakeView {
        if bv.inlineStickyOffset != newValue {
          bv.inlineStickyOffset = newValue
          bv.reapplyDirectTransform()
        }
        return
      }
      bakeAuxState(for: self, create: true)?.stickyOffset = newValue
      bakeApplyCombinedTransform()
    }
  }

  var bakeLayoutFrame: CGRect {
    get { bakeAuxState(for: self, create: false)?.layoutFrame ?? frame }
    set { bakeAuxState(for: self, create: true)?.layoutFrame = newValue }
  }

  var bakeIsHoistedOverlay: Bool {
    get { bakeAuxState(for: self, create: false)?.isHoistedOverlay ?? false }
    set { bakeAuxState(for: self, create: true)?.isHoistedOverlay = newValue }
  }

  var bakeHoistedOriginOffset: CGPoint? {
    get { bakeAuxState(for: self, create: false)?.hoistedOriginOffset }
    set { bakeAuxState(for: self, create: true)?.hoistedOriginOffset = newValue }
  }

  var bakeIsPinnedChrome: Bool {
    get { bakeAuxState(for: self, create: false)?.isPinnedChrome ?? false }
    set { bakeAuxState(for: self, create: true)?.isPinnedChrome = newValue }
  }

  var bakeIsFixedPosition: Bool {
    get { bakeAuxState(for: self, create: false)?.isFixedPosition ?? false }
    set { bakeAuxState(for: self, create: true)?.isFixedPosition = newValue }
  }

  var bakeHasStickyConstraint: Bool {
    get { bakeAuxState(for: self, create: false)?.hasStickyConstraint ?? false }
    set { bakeAuxState(for: self, create: true)?.hasStickyConstraint = newValue }
  }

  var bakeTouchActionMask: UInt32 {
    get { bakeAuxState(for: self, create: false)?.touchActionMask ?? 0 }
    set { bakeAuxState(for: self, create: true)?.touchActionMask = newValue }
  }

  func bakeApplyCombinedTransform() {
    let base = bakeBaseTransform
    let sticky = bakeStickyOffset
    if sticky == .zero {
      transform = base
    } else {
      transform = base.concatenating(CGAffineTransform(translationX: sticky.x, y: sticky.y))
    }
    bakeLayoutOuterRing(of: self)
  }
}

@MainActor
func bakeEffectiveTouchActionAxes(from hitView: UIView?, stopAt boundary: UIView) -> (allowX: Bool, allowY: Bool) {
  var allowX = true
  var allowY = true
  var cur = hitView
  while let v = cur {
    let m = v.bakeTouchActionMask
    if (m & UInt32(BAKE_HANDLER_TOUCH_ACTION_NONE)) != 0 {
      return (false, false)
    }
    if (m & (UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_X) | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y))) != 0 {
      if (m & UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_X)) == 0 { allowX = false }
      if (m & UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y)) == 0 { allowY = false }
    }
    if v === boundary { break }
    cur = v.superview
  }
  return (allowX, allowY)
}

@inline(__always)
func bakeClampedRadius(_ raw: CGFloat, bounds: CGRect) -> CGFloat {
  guard raw > 0 else { return 0 }
  if bounds.width > 0 && bounds.height > 0 {
    return min(raw, min(bounds.width, bounds.height) * 0.5)
  }
  return raw
}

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
    ca = Double((tintArgb >> 24) & 0xFF) / 255.0
    cr = Double((tintArgb >> 16) & 0xFF) / 255.0
    cg = Double((tintArgb >> 8) & 0xFF) / 255.0
    cb = Double(tintArgb & 0xFF) / 255.0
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

  init(image: UIImage, naturalSize: CGSize) {
    self.image = image
    self.naturalSize = naturalSize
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

func bakeDrawBackgroundImage(
  _ decoded: BakeDecodedImage,
  spec: bake_bg_image_spec,
  in ctx: CGContext,
  bounds: CGRect
) {
  let bw = bounds.width
  let bh = bounds.height
  let natW = decoded.naturalSize.width
  let natH = decoded.naturalSize.height
  guard bw > 0, bh > 0, natW > 0, natH > 0 else { return }

  let tileSize: CGSize = switch spec.size_mode {
  case UInt8(BAKE_BG_SIZE_COVER):
    {
      let s = max(bw / natW, bh / natH)
      return CGSize(width: natW * s, height: natH * s)
    }()
  case UInt8(BAKE_BG_SIZE_CONTAIN):
    {
      let s = min(bw / natW, bh / natH)
      return CGSize(width: natW * s, height: natH * s)
    }()
  default:
    {
      let wAuto = spec.width_auto != 0
      let hAuto = spec.height_auto != 0
      if !wAuto && !hAuto {
        return CGSize(
          width: max(0, CGFloat(spec.width_pct) * bw + CGFloat(spec.width_px)),
          height: max(0, CGFloat(spec.height_pct) * bh + CGFloat(spec.height_px))
        )
      } else if !wAuto {
        let tw = max(0, CGFloat(spec.width_pct) * bw + CGFloat(spec.width_px))
        return CGSize(width: tw, height: tw * (natH / natW))
      } else if !hAuto {
        let th = max(0, CGFloat(spec.height_pct) * bh + CGFloat(spec.height_px))
        return CGSize(width: th * (natW / natH), height: th)
      } else {
        return CGSize(width: natW, height: natH)
      }
    }()
  }

  let tw = tileSize.width
  let th = tileSize.height
  guard tw > 0.5, th > 0.5 else { return }

  let ox = (bw - tw) * CGFloat(spec.pos_x_pct) + CGFloat(spec.pos_x_px)
  let oy = (bh - th) * CGFloat(spec.pos_y_pct) + CGFloat(spec.pos_y_px)
  let repeatX = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_X)) != 0
  let repeatY = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_Y)) != 0

  let startX = repeatX ? (ox - ceil(ox / tw) * tw) : ox
  let endX = repeatX ? bw : (ox + tw)
  let startY = repeatY ? (oy - ceil(oy / th) * th) : oy
  let endY = repeatY ? bh : (oy + th)

  ctx.saveGState()
  ctx.clip(to: bounds)
  var y = startY
  while y < endY {
    var x = startX
    while x < endX {
      decoded.image.draw(in: CGRect(x: x, y: y, width: tw, height: th))
      x += tw
    }
    y += th
  }
  ctx.restoreGState()
}

private func bakeBgSpecsEqual(_ a: bake_bg_image_spec, _ b: bake_bg_image_spec) -> Bool {
  a.size_mode == b.size_mode
    && a.repeat_mode == b.repeat_mode
    && a.width_auto == b.width_auto
    && a.height_auto == b.height_auto
    && a.width_pct == b.width_pct
    && a.width_px == b.width_px
    && a.height_pct == b.height_pct
    && a.height_px == b.height_px
    && a.pos_x_pct == b.pos_x_pct
    && a.pos_x_px == b.pos_x_px
    && a.pos_y_pct == b.pos_y_pct
    && a.pos_y_px == b.pos_y_px
}

@MainActor
final class BakeBgImageLayerView: UIView, BakeDecorationView {
  var decoded: BakeDecodedImage?
  var spec = bake_bg_image_spec()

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
    bakeDrawBackgroundImage(decoded, spec: spec, in: ctx, bounds: bounds)
  }
}

/// Decodes and pre-decompresses a local raster or SVG file off the main thread via ImageIO.
func bakeDecodeFileImageOffMain(url: URL, scale: CGFloat, maxPixelSize: Int) -> BakeDecodedImage? {
  if url.pathExtension.lowercased() == "svg" {
    guard let data = try? Data(contentsOf: url, options: .mappedIfSafe),
          let svgImg = bakeRasterizeSvgData(data, scale: scale) else { return nil }
    return BakeDecodedImage(image: svgImg, naturalSize: svgImg.size)
  }
  if let src = CGImageSourceCreateWithURL(url as CFURL, nil) {
    var natW: CGFloat = 0
    var natH: CGFloat = 0
    var exifOri = 1
    if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] {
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
    let capPx = maxPixelSize > 0 ? max(maxPixelSize, 64) : 2048
    if max(natW, natH) > CGFloat(capPx), capPx >= 32 {
      let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: capPx,
      ]
      if let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) {
        let img = UIImage(cgImage: cg, scale: 1.0, orientation: .up)
        let nat = (natW > 0 && natH > 0) ? CGSize(width: natW, height: natH) : CGSize(width: cg.width, height: cg.height)
        return BakeDecodedImage(image: img, naturalSize: nat)
      }
    }
    let opts: [CFString: Any] = [
      kCGImageSourceShouldCache: true,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    if let cg = CGImageSourceCreateImageAtIndex(src, 0, opts as CFDictionary) {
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
func bakeDecodeNetworkImageOffMain(_ data: Data, scale: CGFloat) -> BakeDecodedImage? {
  if let src = CGImageSourceCreateWithData(data as CFData, nil) {
    var exifOri = 1
    if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] {
      exifOri = (props[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
    }
    if let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) {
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
func bakeDecodeLocalOrDataImage(src: String, bundleDirectory: URL?, scale: CGFloat) -> BakeDecodedImage? {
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
        return bakeDecodeNetworkImageOffMain(data, scale: scale)
      }
      return nil
    }
    return nil
  }

  let fileURL: URL?
  if let resolved = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory), resolved.isFileURL {
    fileURL = resolved
  } else if src.hasPrefix("file://") {
    fileURL = URL(string: src) ?? URL(fileURLWithPath: String(src.dropFirst(7)))
  } else if FileManager.default.fileExists(atPath: src) {
    fileURL = URL(fileURLWithPath: src)
  } else {
    fileURL = nil
  }

  guard let fileURL else { return nil }
  return bakeDecodeFileImageOffMain(url: fileURL, scale: scale, maxPixelSize: 0)
}

/// The border width of each side (`border_widths`: top, right, bottom, left).
func bakeBorderInsets(_ visual: bake_applied_visual) -> UIEdgeInsets {
  let w = visual.border_widths
  return UIEdgeInsets(top: CGFloat(max(0, w.0)), left: CGFloat(max(0, w.3)), bottom: CGFloat(max(0, w.2)), right: CGFloat(max(0, w.1)))
}

/// `background-clip: padding-box`: the padding box's insets from the border box (each side's
/// border width), or nil when the background fills the border box.
func bakePaddingBoxInsets(_ visual: bake_applied_visual) -> UIEdgeInsets? {
  guard visual.background_clip == 1, visual.border_width > 0 else { return nil }
  let i = bakeBorderInsets(visual)
  return i.top + i.left + i.bottom + i.right > 0 ? i : nil
}

/// A solid border whose sides are not all as wide (`border-width: 2px 8px`): drawn as the ring
/// between the border box and the padding box (`BakeBorderRing`), as a layer border and a stroked
/// path draw one width only.
func bakeHasUnequalSolidBorder(_ visual: bake_applied_visual) -> Bool {
  let w = visual.border_widths
  let present = [w.0, w.1, w.2, w.3].filter { $0 > 0 }
  return (visual.border_style & 0x0F) == 0 && (visual.border_argb >> 24) & 0xFF > 0
    && present.contains { $0 != present[0] }
}

/// The padding box's corner radii (tl, tr, br, bl) for a view of `bounds`: each outer radius,
/// clamped to the view, less the left / right border horizontally and less the top / bottom
/// border vertically, at least 0 (CSS Backgrounds 3 §4.2, as Chromium shapes it).
func bakePaddingBoxInnerRadii(
  _ outer: (CGFloat, CGFloat, CGFloat, CGFloat), insets i: UIEdgeInsets, bounds: CGRect
) -> (BakeCornerRadii, BakeCornerRadii, BakeCornerRadii, BakeCornerRadii) {
  let c = { (r: CGFloat, x: CGFloat, y: CGFloat) -> BakeCornerRadii in
    let r = bakeClampedRadius(r, bounds: bounds)
    return (max(0, r - x), max(0, r - y))
  }
  return (c(outer.0, i.left, i.top), c(outer.1, i.right, i.top), c(outer.2, i.right, i.bottom), c(outer.3, i.left, i.bottom))
}

/// The padding box of a view of `bounds` with `visual`, as a path in the view's coordinates.
func bakePaddingBoxPath(_ visual: bake_applied_visual, insets: UIEdgeInsets, bounds: CGRect) -> CGPath {
  let outer = (CGFloat(visual.radius_tl), CGFloat(visual.radius_tr), CGFloat(visual.radius_br), CGFloat(visual.radius_bl))
  let (tl, tr, br, bl) = bakePaddingBoxInnerRadii(outer, insets: insets, bounds: bounds)
  return bakeEllipticalRoundedRectPath(in: bounds.inset(by: insets), tl, tr, br, bl)
}

/// The border of `bakeHasUnequalSolidBorder`: the border box less the padding box (even-odd),
/// filled with the border color, behind the view's content and over its background.
final class BakeBorderRing: UIView, BakeDecorationView {
  override class var layerClass: AnyClass { CAShapeLayer.self }
  var visual = bake_applied_visual()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    layer.zPosition = -1000
    (layer as! CAShapeLayer).fillRule = .evenOdd
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func place(in bounds: CGRect) {
    frame = bounds
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let b = bounds
    let r = { (v: Float) in bakeClampedRadius(CGFloat(v), bounds: b) }
    let ring = CGMutablePath()
    ring.addPath(bakeRoundedRectPath(in: b, tl: r(visual.radius_tl), tr: r(visual.radius_tr), br: r(visual.radius_br), bl: r(visual.radius_bl)))
    ring.addPath(bakePaddingBoxPath(visual, insets: bakeBorderInsets(visual), bounds: b))
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let shape = layer as! CAShapeLayer
    shape.path = ring
    shape.fillColor = bakeColor(visual.border_argb).cgColor
    CATransaction.commit()
  }
}

/// Bit 1 (`0x02`) of `visual.border_curve` marks a spread-only `box-shadow` ring (Tailwind `ring-*`),
/// which paints OUTSIDE the element's border box and is not clipped by the element's own `overflow: hidden`.
@inline(__always)
func bakeIsOuterRing(_ visual: bake_applied_visual) -> Bool {
  (visual.border_curve & 0x02) != 0
}

/// Syncs or removes `view`'s outside ring layer (`border_is_ring`). Returns `true` when an outside
/// ring is active (so callers do not also draw an inset `CALayer` border).
@MainActor
@discardableResult
func bakeSyncOuterRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  guard bakeIsOuterRing(visual), visual.border_width > 0, borderAlpha > 0 else {
    if let state = bakeAuxState(for: view, create: false) {
      state.outerRingLayer?.removeFromSuperlayer()
      state.outerRingLayer = nil
      state.outerRingVisual = nil
    }
    return false
  }
  guard let state = bakeAuxState(for: view, create: true) else { return false }
  let shape = state.outerRingLayer ?? {
    let s = CAShapeLayer()
    s.fillRule = .evenOdd
    s.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
    state.outerRingLayer = s
    return s
  }()
  shape.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
  state.outerRingVisual = visual
  shape.fillColor = bakeColor(visual.border_argb).cgColor
  bakeLayoutOuterRing(of: view)
  return true
}

/// Updates the geometry, transform, opacity and host superlayer of `view`'s outside ring (if any).
@MainActor
func bakeLayoutOuterRing(of view: UIView) {
  bakeLayoutEffectsHostLayer(of: view)
  guard let state = bakeAuxState(for: view, create: false),
        let shape = state.outerRingLayer,
        let visual = state.outerRingVisual
  else { return }
  if state.effectsHostLayer != nil
      || (view as? BakeView)?.hasEffectsOverlay == true
      || (view as? BakeText)?.hasEffectsOverlay == true
  {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    shape.isHidden = true
    CATransaction.commit()
    return
  }
  let w = CGFloat(visual.border_width)
  let b = view.bounds
  let clampR = { (v: Float) in bakeClampedRadius(CGFloat(v), bounds: b) }
  let tl = clampR(visual.radius_tl)
  let tr = clampR(visual.radius_tr)
  let br = clampR(visual.radius_br)
  let bl = clampR(visual.radius_bl)
  let spread = { (r: CGFloat) in r > 0 ? r + w : 0 }
  let ringPath = CGMutablePath()
  ringPath.addPath(
    bakeRoundedRectPath(
      in: b.insetBy(dx: -w, dy: -w),
      tl: spread(tl),
      tr: spread(tr),
      br: spread(br),
      bl: spread(bl)
    )
  )
  ringPath.addPath(bakeRoundedRectPath(in: b, tl: tl, tr: tr, br: br, bl: bl))

  CATransaction.begin()
  CATransaction.setDisableActions(true)
  shape.path = ringPath
  if view.clipsToBounds, let parent = view.superview {
    if shape.superlayer !== parent.layer {
      shape.removeFromSuperlayer()
      parent.layer.insertSublayer(shape, below: view.layer)
    }
    shape.anchorPoint = view.layer.anchorPoint
    shape.bounds = view.layer.bounds
    shape.position = view.layer.position
    shape.transform = view.layer.transform
    shape.zPosition = view.layer.zPosition
    shape.opacity = view.layer.opacity
    shape.isHidden = view.isHidden
  } else {
    if shape.superlayer !== view.layer {
      shape.removeFromSuperlayer()
      view.layer.insertSublayer(shape, at: 0)
    }
    shape.anchorPoint = CGPoint(x: 0.5, y: 0.5)
    shape.bounds = b
    shape.position = CGPoint(x: b.midX, y: b.midY)
    shape.transform = CATransform3DIdentity
    shape.zPosition = -1000
    shape.opacity = 1
    shape.isHidden = false
  }
  CATransaction.commit()
}

/// Detaches `view`'s outside ring layer from any parent superlayer when `view` leaves its superview.
@MainActor
func bakeDetachOuterRing(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false) else { return }
  if let shape = state.outerRingLayer, shape.superlayer !== view.layer {
    shape.removeFromSuperlayer()
  }
  state.effectsHostLayer?.removeFromSuperlayer()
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
    l.masksToBounds = false
    state.effectsHostLayer = l
    return l
  }()
  let imgLayer = state.effectsImageLayer ?? {
    let l = CALayer()
    l.contentsGravity = .resize
    l.magnificationFilter = .nearest
    l.minificationFilter = .nearest
    hostLayer.addSublayer(l)
    state.effectsImageLayer = l
    return l
  }()
  let s = max(1, scale)
  imgLayer.contents = cgImage
  imgLayer.contentsScale = s
  state.effectsHostRect = CGRect(
    x: -padLeft,
    y: -padTop,
    width: CGFloat(widthPx) / s,
    height: CGFloat(heightPx) / s
  )
  bakeLayoutEffectsHostLayer(of: view)
  return true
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
  return true
}

/// Shows or removes `view`'s `BakeBorderRing` and returns whether it shows one.
@MainActor
@discardableResult
func bakeSyncBorderRing(_ view: UIView, _ visual: bake_applied_visual) -> Bool {
  let existing = view.subviews.lazy.compactMap { $0 as? BakeBorderRing }.first
  guard visual.border_width > 0, bakeHasUnequalSolidBorder(visual) else {
    existing?.removeFromSuperview()
    return false
  }
  let ring = existing ?? {
    let v = BakeBorderRing(frame: .zero)
    view.insertSubview(v, at: 0)
    return v
  }()
  ring.visual = visual
  ring.place(in: view.bounds)
  return true
}

/// Keeps the box decorations (padding-box background, border ring) on the visible box of a
/// scrolled view: call from its `layoutSubviews`.
@MainActor
func bakePlaceBoxDecorations(of view: UIView) {
  for sub in view.subviews {
    if let bg = sub as? BakePaddingBoxBackground { bg.place(in: view.bounds) }
    if let ring = sub as? BakeBorderRing { ring.place(in: view.bounds) }
  }
}

/// The background of a `background-clip: padding-box` view: its color in the padding box, each
/// corner `bakePaddingBoxInnerRadii`. It follows the
/// view's size (autoresizing) and stays behind everything the view draws.
/// A subview that draws part of its superview's own background: not one of the core's children.
protocol BakeDecorationView: UIView {}

final class BakePaddingBoxBackground: UIView, BakeDecorationView {
  var insets: UIEdgeInsets = .zero
  /// The view's own corner radii (tl, tr, br, bl), unclamped.
  var outerRadii: (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
  private let cornerMask = CAShapeLayer()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    layer.zPosition = -1001
    layer.masksToBounds = true  // clips a gradient sublayer to the inner corners
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  /// The inner radii (tl, tr, br, bl) for a view of `bounds`.
  func innerRadii(for bounds: CGRect) -> (BakeCornerRadii, BakeCornerRadii, BakeCornerRadii, BakeCornerRadii) {
    bakePaddingBoxInnerRadii(outerRadii, insets: insets, bounds: bounds)
  }

  func place(in bounds: CGRect) {
    frame = bounds.inset(by: insets)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let (tl, tr, br, bl) = innerRadii(for: superview?.bounds ?? bounds)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if [tl, tr, br, bl].allSatisfy({ $0.x == tl.x && $0.y == tl.x }) {
      layer.mask = nil
      layer.cornerRadius = tl.x
    } else {
      layer.cornerRadius = 0
      cornerMask.frame = bounds
      cornerMask.path = bakeEllipticalRoundedRectPath(in: bounds, tl, tr, br, bl)
      layer.mask = cornerMask
    }
    CATransaction.commit()
  }
}

/// Shows `visual`'s background color in the padding box of `view` (`background-clip:
/// padding-box` with a border) and returns true, or removes it and returns false: the caller
/// then paints the background on the whole view. `color` false keeps the subview clear (a
/// gradient draws the background).
@MainActor
@discardableResult
func bakeSyncPaddingBoxBackground(_ view: UIView, _ visual: bake_applied_visual, color: Bool = true) -> Bool {
  let existing = bakePaddingBoxBackground(of: view)
  guard let insets = bakePaddingBoxInsets(visual) else {
    existing?.removeFromSuperview()
    return false
  }
  let bg = existing ?? {
    let b = BakePaddingBoxBackground(frame: .zero)
    view.insertSubview(b, at: 0)
    return b
  }()
  bg.insets = insets
  bg.outerRadii = (CGFloat(visual.radius_tl), CGFloat(visual.radius_tr), CGFloat(visual.radius_br), CGFloat(visual.radius_bl))
  let bgAlpha = (visual.bg_argb >> 24) & 0xFF
  bg.backgroundColor = color && bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
  bg.place(in: view.bounds)
  return true
}

/// The padding-box background `bakeSyncPaddingBoxBackground` keeps for `view`, if any.
@MainActor
func bakePaddingBoxBackground(of view: UIView) -> BakePaddingBoxBackground? {
  // Inserted at index 0; another view inserted at 0 later (a background image) can sit before it.
  view.subviews.lazy.compactMap { $0 as? BakePaddingBoxBackground }.first
}

/// Positioned siblings share the sticky level at z-index zero, so ties follow tree order.
private func bakePaintLevel(_ visual: bake_applied_visual) -> CGFloat {
  let aboveFlow = visual.border_curve & 0x04 != 0 && visual.z_index >= 0
  return CGFloat(visual.z_index) + (aboveFlow ? 10 : 0)
}

/// `background-clip: padding-box` is painted in a subview behind the view's content (its
/// subviews and sublayers), on every view but a label: a label draws its text into its own layer,
/// under every subview, so `BakeText` paints the padding box itself (`paddingBox` false).
/// `drawsGradient`: the view draws a gradient background in the padding-box subview's layer.
@MainActor
func applyCommonVisual(_ view: UIView, _ visual: bake_applied_visual, paddingBox: Bool = true, drawsGradient: Bool = false) {
  let bgAlpha = (visual.bg_argb >> 24) & 0xFF
  view.backgroundColor = bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
  if paddingBox && bakeSyncPaddingBoxBackground(view, visual, color: !drawsGradient || visual.gradient.stop_count < 2) {
    view.backgroundColor = .clear
  }
  view.alpha = CGFloat(visual.opacity)
  let r = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
  view.layer.cornerRadius = bakeClampedRadius(r, bounds: view.bounds)
  view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
  view.clipsToBounds = visual.overflow_clip != 0
  let baseZ = bakePaintLevel(visual)
  view.layer.zPosition = max(baseZ, view.bakeHasStickyConstraint ? 10 : baseZ)
  let borderStyleKind = visual.border_style & 0x0F
  let borderSides = (visual.border_style >> 4) & 0x0F
  let isAllSides = borderSides == 0 || borderSides == 0x0F
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  if bakeSyncOuterRing(view, visual) {
    view.layer.borderWidth = 0
    if let existing = view.subviews.lazy.compactMap({ $0 as? BakeBorderRing }).first {
      existing.removeFromSuperview()
    }
  } else if bakeSyncBorderRing(view, visual) {
    view.layer.borderWidth = 0
  } else if visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && isAllSides {
    view.layer.borderWidth = CGFloat(visual.border_width)
    view.layer.borderColor = bakeColor(visual.border_argb).cgColor
  } else {
    view.layer.borderWidth = 0
  }
  let shadowAlphaByte = (visual.shadow.color_argb >> 24) & 0xFF
  let hasShadow = (visual.shadow.opacity > 0 && shadowAlphaByte > 0
    && (visual.shadow.radius > 0 || visual.shadow.offset_x != 0 || visual.shadow.offset_y != 0))
    || visual.shadow.elevation > 0
  if hasShadow {
    // Strip alpha from shadowColor so CoreAnimation does not double-multiply with shadowOpacity.
    let opaqueRgb = visual.shadow.color_argb | 0xFF00_0000
    view.layer.shadowColor = bakeColor(opaqueRgb).cgColor
    let resolvedOpacity: Float = visual.shadow.opacity > 0
      ? visual.shadow.opacity
      : (shadowAlphaByte > 0 ? Float(shadowAlphaByte) / 255.0 : 0.25)
    view.layer.shadowOpacity = resolvedOpacity
    // CSS box-shadow blur radius is 2 * Gaussian sigma; CALayer.shadowRadius is sigma.
    let blur = visual.shadow.radius > 0 ? visual.shadow.radius : visual.shadow.elevation
    view.layer.shadowRadius = CGFloat(blur) * 0.5
    view.layer.shadowOffset = CGSize(width: CGFloat(visual.shadow.offset_x), height: CGFloat(visual.shadow.offset_y))
  } else {
    view.layer.shadowOpacity = 0
  }
}

@MainActor
private func bakeSyncShapeBorder(
  on view: UIView,
  visual: bake_applied_visual,
  uniformRadius: Bool,
  tl: CGFloat,
  tr: CGFloat,
  br: CGFloat,
  bl: CGFloat,
  cornerMaskLayer: inout CAShapeLayer?,
  borderOverlayLayer: inout CAShapeLayer?
) {
  if !uniformRadius && (tl > 0 || tr > 0 || br > 0 || bl > 0) {
    view.layer.cornerRadius = 0
    if cornerMaskLayer == nil {
      cornerMaskLayer = CAShapeLayer()
    }
    view.layer.mask = cornerMaskLayer
  } else {
    if view.layer.mask === cornerMaskLayer {
      view.layer.mask = nil
    }
    cornerMaskLayer = nil
    view.layer.cornerRadius = bakeClampedRadius(tl, bounds: view.bounds)
    view.layer.cornerCurve = (visual.border_curve & 0x01) == 1 ? .continuous : .circular
  }

  let borderStyleKind = visual.border_style & 0x0F
  let borderSides = (visual.border_style >> 4) & 0x0F
  let isAllSides = borderSides == 0 || borderSides == 0x0F
  let borderAlpha = (visual.border_argb >> 24) & 0xFF
  let hasBorder = visual.border_width > 0 && borderAlpha > 0 && borderStyleKind != 3 && !bakeIsOuterRing(visual)
  // An unequal solid border is the ring applyCommonVisual keeps (`BakeBorderRing`).
  let needsShapeBorder = hasBorder && !bakeHasUnequalSolidBorder(visual)
    && (borderStyleKind == 1 || borderStyleKind == 2 || !uniformRadius || !isAllSides)
  if needsShapeBorder {
    view.layer.borderWidth = 0
    let blayer = borderOverlayLayer ?? {
      let s = CAShapeLayer()
      s.fillColor = nil
      s.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
      view.layer.addSublayer(s)
      borderOverlayLayer = s
      return s
    }()
    blayer.contentsScale = max(1.0, view.window?.screen.scale ?? UIScreen.main.scale)
    let bw = CGFloat(visual.border_width)
    blayer.strokeColor = bakeColor(visual.border_argb).cgColor
    blayer.lineWidth = bw
    switch borderStyleKind {
    case 1:
      blayer.lineCap = .butt
      blayer.lineDashPattern = [NSNumber(value: Double(max(4, bw * 3))), NSNumber(value: Double(max(3, bw * 2)))]
    case 2:
      blayer.lineCap = .round
      blayer.lineDashPattern = [NSNumber(value: Double(bw)), NSNumber(value: Double(max(2, bw * 2)))]
    default:
      blayer.lineCap = .butt
      blayer.lineDashPattern = nil
    }
  } else {
    borderOverlayLayer?.removeFromSuperlayer()
    borderOverlayLayer = nil
  }
}

@MainActor
private func bakeLayoutShapeBorder(
  in bounds: CGRect,
  visual: bake_applied_visual,
  uniformRadius: Bool,
  tl: CGFloat,
  tr: CGFloat,
  br: CGFloat,
  bl: CGFloat,
  cornerMaskLayer: CAShapeLayer?,
  borderOverlayLayer: CAShapeLayer?
) {
  if let mask = cornerMaskLayer {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = bounds
    mask.path = bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl)
    CATransaction.commit()
  }

  if let blayer = borderOverlayLayer {
    let inset = CGFloat(visual.border_width) * 0.5
    let borderSides = (visual.border_style >> 4) & 0x0F
    let isAllSides = borderSides == 0 || borderSides == 0x0F
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    blayer.frame = bounds
    if isAllSides {
      let insetRect = bounds.insetBy(dx: inset, dy: inset)
      blayer.path = bakeRoundedRectPath(
        in: insetRect,
        tl: max(0, tl - inset),
        tr: max(0, tr - inset),
        br: max(0, br - inset),
        bl: max(0, bl - inset)
      )
    } else {
      let p = CGMutablePath()
      let w = bounds.width
      let h = bounds.height
      if (borderSides & 1) != 0 {
        p.move(to: CGPoint(x: 0, y: inset))
        p.addLine(to: CGPoint(x: w, y: inset))
      }
      if (borderSides & 2) != 0 {
        p.move(to: CGPoint(x: w - inset, y: 0))
        p.addLine(to: CGPoint(x: w - inset, y: h))
      }
      if (borderSides & 4) != 0 {
        p.move(to: CGPoint(x: 0, y: h - inset))
        p.addLine(to: CGPoint(x: w, y: h - inset))
      }
      if (borderSides & 8) != 0 {
        p.move(to: CGPoint(x: inset, y: 0))
        p.addLine(to: CGPoint(x: inset, y: h))
      }
      blayer.path = p
    }
    CATransaction.commit()
  }
}

// MARK: - BakeView (with Gradient, Per-Corner Radius, Dashed/Dotted Border, Blur)

private func bakeVisualGeometryEqual(_ a: bake_applied_visual, _ b: bake_applied_visual) -> Bool {
  a.radius_tl == b.radius_tl
    && a.radius_tr == b.radius_tr
    && a.radius_br == b.radius_br
    && a.radius_bl == b.radius_bl
    && a.border_curve == b.border_curve
    && a.border_width == b.border_width
    && a.border_argb == b.border_argb
    && a.border_style == b.border_style
    && a.overflow_clip == b.overflow_clip
    && a.filter_blur == b.filter_blur
    && a.background_clip == b.background_clip
    && a.border_widths == b.border_widths
    && a.shadow.color_argb == b.shadow.color_argb
    && a.shadow.offset_x == b.shadow.offset_x
    && a.shadow.offset_y == b.shadow.offset_y
    && a.shadow.radius == b.shadow.radius
    && a.shadow.opacity == b.shadow.opacity
    && a.shadow.elevation == b.shadow.elevation
    && a.gradient.stop_count == b.gradient.stop_count
    && a.gradient.angle_deg == b.gradient.angle_deg
    && a.gradient.colors.0 == b.gradient.colors.0
    && a.gradient.colors.1 == b.gradient.colors.1
    && a.gradient.colors.2 == b.gradient.colors.2
    && a.gradient.colors.3 == b.gradient.colors.3
    && a.gradient.stops.0 == b.gradient.stops.0
    && a.gradient.stops.1 == b.gradient.stops.1
    && a.gradient.stops.2 == b.gradient.stops.2
    && a.gradient.stops.3 == b.gradient.stops.3
}

private func bakeTextMetaEqual(_ a: bake_text_meta, _ b: bake_text_meta) -> Bool {
  a.argb == b.argb
    && a.font_size == b.font_size
    && a.weight == b.weight
    && a.italic == b.italic
    && a.max_lines == b.max_lines
    && a.text_align == b.text_align
    && a.text_decoration == b.text_decoration
    && a.text_overflow == b.text_overflow
    && a.direction == b.direction
    && a.text_transform == b.text_transform
    && a.line_height == b.line_height
    && a.letter_spacing == b.letter_spacing
    && a.inset_top == b.inset_top
    && a.inset_right == b.inset_right
    && a.inset_bottom == b.inset_bottom
    && a.inset_left == b.inset_left
}

@MainActor
class BakeView: UIView, BakeFramedView, BakePressableView {
  static let bgImageCache: NSCache<NSString, BakeDecodedImage> = {
    let c = NSCache<NSString, BakeDecodedImage>()
    c.totalCostLimit = 16 * 1024 * 1024
    c.countLimit = 64
    return c
  }()

  private var tapGesture: BakeNativeTapGesture?
  private var gradientLayer: CAGradientLayer?
  private var cornerMaskLayer: CAShapeLayer?
  private var borderOverlayLayer: CAShapeLayer?
  private var blurView: UIVisualEffectView?
  private var effectsOverlay: BakeEffectsOverlayView?
  var hasEffectsOverlay: Bool { effectsOverlay != nil }
  private var bgImageView: BakeBgImageLayerView?
  private var bgImageUrl: String = ""
  private var bgSpec = bake_bg_image_spec()
  private var bgImageTask: URLSessionDataTask?
  private var lastVisual: bake_applied_visual?
  private var directTransform: bake_transform2d?
  private var translationBase: CGPoint?
  private var directOriginX: CGFloat = 0.5
  private var directOriginY: CGFloat = 0.5
  private var lastDecorationSize: CGSize = CGSize(width: -1, height: -1)
  var inlineStickyOffset: CGPoint = .zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  // UIKit skips zero-sized containers even when their children paint outside the box.
  override var accessibilityElements: [Any]? {
    get {
      func paintsOutside(_ v: UIView) -> Bool {
        v.bounds.isEmpty && !v.clipsToBounds && !v.isHidden && !v.accessibilityElementsHidden && !v.subviews.isEmpty
      }
      if let elements = super.accessibilityElements { return elements }
      guard subviews.contains(where: paintsOutside) else { return nil }
      // Present a raised popover before the content it covers, even when its
      // empty anchor was attached after that content. Preserve ties in DOM order.
      let frontFirst = subviews.sorted { $0.layer.zPosition > $1.layer.zPosition }
      let children: [UIView] = frontFirst.flatMap { paintsOutside($0) ? $0.subviews : [$0] }
      return children
    }
    set { super.accessibilityElements = newValue }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if isHidden || !isUserInteractionEnabled || alpha <= 0.01 { return nil }
    let inside = self.point(inside: point, with: event)
    if !inside && clipsToBounds { return nil }
    // UIKit normally walks insertion order. Follow the painted order when z-index
    // moves a sibling in front, retaining insertion order for equal layers.
    let children = subviews
    let ordered = children.contains { $0.layer.zPosition != 0 }
      ? children.sorted { $0.layer.zPosition < $1.layer.zPosition }
      : children
    for sub in ordered.reversed() {
      if let hit = sub.hitTest(sub.convert(point, from: self), with: event) { return hit }
    }
    return inside ? self : nil
  }

  // Reading UIView.subviews builds a snapshot. Track its length until a decoration
  // makes UIKit positions differ from core indices, then use the filtered fallback.
  private(set) var plainSubviewCount: Int? = 0

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if let count = plainSubviewCount {
      plainSubviewCount = subview is BakeDecorationView ? nil : count + 1
    }
    if let ov = effectsOverlay, subview !== ov {
      sendSubviewToBack(ov)
      if ov.suppressChildren, !(subview is BakeDecorationView) {
        subview.isHidden = true
      }
    }
    if let bgv = bgImageView, subview !== bgv {
      sendSubviewToBack(bgv)
    }
    if let gl = gradientLayer, gl.superlayer === layer {
      layer.insertSublayer(gl, at: 0)
    }
    if let bl = borderOverlayLayer {
      layer.addSublayer(bl)
    }
  }

  override func willRemoveSubview(_ subview: UIView) {
    if let count = plainSubviewCount { plainSubviewCount = count - 1 }
    super.willRemoveSubview(subview)
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    restoreTranslationMatrix()
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      bakeDetachOuterRing(of: self)
    }
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if superview != nil {
      bakeLayoutOuterRing(of: self)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if lastDecorationSize != bounds.size {
      lastDecorationSize = bounds.size
      updateDecorationGeometry()
    }
    bakeLayoutOuterRing(of: self)
  }

  func applyFrame(_ rect: CGRect) {
    restoreTranslationMatrix()
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged || lastDecorationSize != bounds.size {
      lastDecorationSize = bounds.size
      updateDecorationGeometry()
    }
  }

  // Before relayout, reparenting or an anchor change, let UIKit see the unshifted
  // model position and the equivalent translation matrix again.
  private func restoreTranslationMatrix() {
    guard let base = translationBase else { return }
    let p = layer.position
    layer.position = base
    layer.transform = CATransform3DMakeTranslation(p.x - base.x, p.y - base.y, 0)
    translationBase = nil
  }

  func applyDirectTransform(_ t: bake_transform2d, ox: CGFloat, oy: CGFloat) {
    let ax = ox / 100.0
    let ay = oy / 100.0
    let originChanged = ax != directOriginX || ay != directOriginY
    if !originChanged, let prev = directTransform,
       prev.a == t.a && prev.b == t.b && prev.c == t.c && prev.d == t.d && prev.tx == t.tx && prev.ty == t.ty
    {
      return
    }
    if originChanged {
      restoreTranslationMatrix()
      let savedTransform = layer.transform
      layer.transform = CATransform3DIdentity
      let savedFrame = frame
      layer.anchorPoint = CGPoint(x: ax, y: ay)
      frame = savedFrame
      layer.transform = savedTransform
      directOriginX = ax
      directOriginY = ay
    }
    directTransform = t
    reapplyDirectTransform()
  }

  func reapplyDirectTransform() {
    let sticky = inlineStickyOffset
    guard let t = directTransform else {
      if sticky == .zero {
        if !CATransform3DIsIdentity(layer.transform) {
          layer.transform = CATransform3DIdentity
        }
      } else {
        layer.transform = CATransform3DMakeTranslation(sticky.x, sticky.y, 0)
      }
      return
    }
    if t.a == 1 && t.b == 0 && t.c == 0 && t.d == 1 {
      let tx = CGFloat(t.tx) + sticky.x
      let ty = CGFloat(t.ty) + sticky.y
      // A pure translation only moves the layer's anchor in the parent. Use an
      // absolute offset from layout, never accumulated deltas. Keep the matrix
      // for externally positioned children such as collection view slots.
      if let base = translationBase {
        layer.position = CGPoint(x: base.x + tx, y: base.y + ty)
      } else if superview is BakeView {
        let base = layer.position
        translationBase = base
        layer.transform = CATransform3DIdentity
        layer.position = CGPoint(x: base.x + tx, y: base.y + ty)
      } else if tx == 0 && ty == 0 {
        if !CATransform3DIsIdentity(layer.transform) {
          layer.transform = CATransform3DIdentity
        }
      } else {
        layer.transform = CATransform3DMakeTranslation(tx, ty, 0)
      }
    } else {
      if let base = translationBase {
        layer.position = base
        translationBase = nil
      }
      var affine = CGAffineTransform(
        a: CGFloat(t.a),
        b: CGFloat(t.b),
        c: CGFloat(t.c),
        d: CGFloat(t.d),
        tx: CGFloat(t.tx),
        ty: CGFloat(t.ty)
      )
      if sticky != .zero {
        affine = affine.concatenating(CGAffineTransform(translationX: sticky.x, y: sticky.y))
      }
      layer.transform = CATransform3DMakeAffineTransform(affine)
    }
    if let visual = lastVisual, bakeIsOuterRing(visual) {
      bakeLayoutOuterRing(of: self)
    }
  }

  static func loadBackgroundImage(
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
    if let cached = bgImageCache.object(forKey: cacheKeyStr as NSString) {
      onReady(cached)
      return
    }

    if url.hasPrefix("http://") || url.hasPrefix("https://"), let remoteURL = URL(string: url) {
      let task = URLSession.shared.dataTask(with: remoteURL) { data, _, _ in
        guard let data, let decoded = bakeDecodeNetworkImageOffMain(data, scale: scale) else { return }
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            bgImageCache.setObject(decoded, forKey: cacheKeyStr as NSString)
            onReady(decoded)
          }
        }
      }
      taskSlot = task
      task.resume()
      return
    }

    if let decoded = bakeDecodeLocalOrDataImage(src: url, bundleDirectory: bundleDirectory, scale: scale) {
      bgImageCache.setObject(decoded, forKey: cacheKeyStr as NSString)
      onReady(decoded)
    } else {
      onReady(nil)
    }
  }

  func applyBackgroundImage(url: String, spec: bake_bg_image_spec, bundleDirectory: URL?) {
    let changedUrl = bgImageUrl != url
    let changedSpec = !bakeBgSpecsEqual(bgSpec, spec)
    bgImageUrl = url
    bgSpec = spec
    guard changedUrl || changedSpec else { return }

    if !changedUrl, let bgv = bgImageView {
      bgv.spec = spec
      bgv.setNeedsDisplay()
      return
    }

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    Self.loadBackgroundImage(url: url, bundleDirectory: bundleDirectory, scale: scale, taskSlot: &bgImageTask) { [weak self] decoded in
      guard let self, self.bgImageUrl == url else { return }
      if let decoded {
        self.installBackgroundImage(decoded, spec: self.bgSpec)
      } else {
        self.bgImageView?.removeFromSuperview()
        self.bgImageView = nil
      }
    }
  }

  private func installBackgroundImage(_ decoded: BakeDecodedImage, spec: bake_bg_image_spec) {
    let view = bgImageView ?? {
      let v = BakeBgImageLayerView(frame: bounds)
      v.layer.zPosition = -999
      insertSubview(v, at: 0)
      bgImageView = v
      return v
    }()
    view.decoded = decoded
    view.spec = spec
    view.setNeedsDisplay()
    updateDecorationGeometry()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    if let prev = lastVisual, bakeVisualGeometryEqual(prev, visual) {
      lastVisual = visual
      if prev.bg_argb != visual.bg_argb {
        if effectsOverlay != nil {
          backgroundColor = .clear
        } else {
          let bgAlpha = (visual.bg_argb >> 24) & 0xFF
          if let pb = bakePaddingBoxBackground(of: self) {
            pb.backgroundColor = bgAlpha > 0 && visual.gradient.stop_count < 2 ? bakeColor(visual.bg_argb) : .clear
          } else {
            backgroundColor = bgAlpha > 0 ? bakeColor(visual.bg_argb) : .clear
          }
        }
      }
      if prev.opacity != visual.opacity {
        alpha = CGFloat(visual.opacity)
        bakeLayoutOuterRing(of: self)
      }
      if prev.z_index != visual.z_index {
        let baseZ = bakePaintLevel(visual)
        layer.zPosition = max(baseZ, bakeHasStickyConstraint ? 10 : baseZ)
        bakeLayoutOuterRing(of: self)
      }
      return
    }
    lastVisual = visual
    applyCommonVisual(self, visual, drawsGradient: true)

    // 1. Gradient layer
    let stopCount = Int(visual.gradient.stop_count)
    if stopCount >= 2 {
      let gl = gradientLayer ?? {
        let g = CAGradientLayer()
        g.zPosition = -1000
        layer.insertSublayer(g, at: 0)
        gradientLayer = g
        return g
      }()
      let rawColors = [
        visual.gradient.colors.0,
        visual.gradient.colors.1,
        visual.gradient.colors.2,
        visual.gradient.colors.3,
      ]
      let rawStops = [
        visual.gradient.stops.0,
        visual.gradient.stops.1,
        visual.gradient.stops.2,
        visual.gradient.stops.3,
      ]
      let n = min(stopCount, 4)
      gl.colors = (0..<n).map { bakeColor(rawColors[$0]).cgColor }
      gl.locations = (0..<n).map { NSNumber(value: rawStops[$0]) }
      let rad = Double(visual.gradient.angle_deg) * .pi / 180.0
      let dx = sin(rad)
      let dy = -cos(rad)
      gl.startPoint = CGPoint(x: 0.5 - 0.5 * dx, y: 0.5 - 0.5 * dy)
      gl.endPoint = CGPoint(x: 0.5 + 0.5 * dx, y: 0.5 + 0.5 * dy)
      gl.isHidden = false
    } else {
      gradientLayer?.removeFromSuperlayer()
      gradientLayer = nil
    }

    // 2. Per-corner borderRadius & dashed/dotted border_style
    let tl = CGFloat(visual.radius_tl)
    let tr = CGFloat(visual.radius_tr)
    let br = CGFloat(visual.radius_br)
    let bl = CGFloat(visual.radius_bl)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
      cornerMaskLayer: &cornerMaskLayer,
      borderOverlayLayer: &borderOverlayLayer
    )

    // 3. filter_blur
    if visual.filter_blur > 0.05 {
      let bv = blurView ?? {
        let v = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
        v.isUserInteractionEnabled = false
        v.clipsToBounds = true
        insertSubview(v, at: 0)
        blurView = v
        return v
      }()
      bv.alpha = min(1.0, max(0.15, CGFloat(visual.filter_blur) / 16.0))
      bv.isHidden = false
    } else {
      blurView?.removeFromSuperview()
      blurView = nil
    }

    updateDecorationGeometry()
    if effectsOverlay != nil || bakeAuxState(for: self, create: false)?.effectsHostLayer != nil {
      suppressNativeBoxPaintForEffects()
      bakeLayoutEffectsHostLayer(of: self)
    }
  }

  func applyEffectsBitmap(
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
  ) {
    let hasOutsets = padLeft > 0 || padTop > 0 || padRight > 0 || padBottom > 0
    let isClippingContainer = (lastVisual?.overflow_clip ?? 0) != 0 && hasOutsets && !suppressChildren
    if isClippingContainer {
      if let ov = effectsOverlay {
        ov.removeFromSuperview()
        effectsOverlay = nil
      }
      guard bakeApplySuperlayerEffectsBitmap(
        to: self,
        padLeft: padLeft,
        padTop: padTop,
        widthPx: widthPx,
        heightPx: heightPx,
        rgba: rgba,
        rgbaLen: rgbaLen,
        scale: scale
      ) else { return }
      suppressNativeBoxPaintForEffects()
      return
    }

    _ = bakeClearSuperlayerEffectsBitmap(of: self)
    let ov = effectsOverlay ?? {
      let v = BakeEffectsOverlayView(frame: .zero)
      v.layer.zPosition = -1001
      insertSubview(v, at: 0)
      effectsOverlay = v
      return v
    }()
    let prevSuppress = ov.suppressChildren
    guard ov.updateBitmap(
      padLeft: padLeft,
      padTop: padTop,
      padRight: padRight,
      padBottom: padBottom,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale,
      suppressChildren: suppressChildren
    ) else { return }
    ov.syncFrame(in: bounds)
    sendSubviewToBack(ov)
    if prevSuppress != suppressChildren || suppressChildren {
      for sub in subviews where !(sub is BakeDecorationView) {
        sub.isHidden = suppressChildren
      }
    }
    suppressNativeBoxPaintForEffects()
  }

  func clearEffectsBitmap() {
    var hadAny = false
    var hadSuppress = false
    if let ov = effectsOverlay {
      hadAny = true
      hadSuppress = ov.suppressChildren
      ov.removeFromSuperview()
      effectsOverlay = nil
    }
    if let state = bakeAuxState(for: self, create: false), state.effectsHostLayer != nil {
      hadAny = true
      state.effectsHostLayer?.removeFromSuperlayer()
      state.effectsHostLayer = nil
      state.effectsImageLayer = nil
    }
    guard hadAny else { return }
    if hadSuppress {
      for sub in subviews where !(sub is BakeDecorationView) {
        sub.isHidden = false
      }
    }
    if let v = lastVisual {
      lastVisual = nil
      applyVisual(v)
    }
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.borderWidth = 0
    layer.shadowOpacity = 0
    gradientLayer?.isHidden = true
    borderOverlayLayer?.isHidden = true
    blurView?.isHidden = true
    bakePaddingBoxBackground(of: self)?.isHidden = true
    for sub in subviews where sub is BakeBorderRing {
      sub.isHidden = true
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
    if let ov = effectsOverlay, (ov.padLeft > 0 || ov.padTop > 0 || ov.padRight > 0 || ov.padBottom > 0) {
      if (lastVisual?.overflow_clip ?? 0) == 0 || ov.suppressChildren {
        clipsToBounds = false
        layer.mask = nil
      }
    }
  }

  private func updateDecorationGeometry() {
    let visual = lastVisual
    let tl = CGFloat(visual?.radius_tl ?? 0)
    let tr = CGFloat(visual?.radius_tr ?? 0)
    let br = CGFloat(visual?.radius_br ?? 0)
    let bl = CGFloat(visual?.radius_bl ?? 0)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    let clampedUniform = uniformRadius ? bakeClampedRadius(tl, bounds: bounds) : 0
    let curve: CALayerCornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular

    if let ov = effectsOverlay {
      ov.syncFrame(in: bounds)
      sendSubviewToBack(ov)
    }
    if let bgv = bgImageView {
      bgv.frame = bounds
      bgv.layer.cornerRadius = clampedUniform
      bgv.layer.cornerCurve = curve
      bgv.setNeedsDisplay()
      sendSubviewToBack(bgv)
    }

    guard let visual else { return }

    if uniformRadius {
      layer.cornerRadius = clampedUniform
      layer.cornerCurve = curve
    }

    if let gl = gradientLayer {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      if let pb = bakePaddingBoxBackground(of: self) {
        // `background-clip: padding-box`: the gradient fills the padding box (its own image box,
        // as background-origin's initial value is padding-box).
        pb.place(in: bounds)
        pb.layoutIfNeeded()
        if gl.superlayer !== pb.layer { pb.layer.insertSublayer(gl, at: 0) }
        gl.frame = pb.bounds
        gl.cornerRadius = 0
      } else {
        layer.insertSublayer(gl, at: 0)
        gl.frame = bounds
        gl.cornerRadius = clampedUniform
        gl.cornerCurve = curve
      }
      CATransaction.commit()
    } else if let pb = bakePaddingBoxBackground(of: self) {
      pb.place(in: bounds)
    }

    bakeLayoutShapeBorder(
      in: bounds,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
      cornerMaskLayer: cornerMaskLayer,
      borderOverlayLayer: borderOverlayLayer
    )

    if let bv = blurView {
      bv.frame = bounds
      bv.layer.cornerRadius = clampedUniform
      bv.layer.cornerCurve = curve
    }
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
  func applyVisualZIndexForTesting(_ zIndex: Int32) {
    var v = bake_applied_visual()
    v.opacity = 1.0
    v.z_index = zIndex
    applyVisual(v)
  }
}

// MARK: - BakeText

@MainActor
final class BakeText: UILabel, BakeFramedView, BakePressableView {
  private var tapGesture: BakeNativeTapGesture?
  private var cornerMaskLayer: CAShapeLayer?
  private var borderOverlayLayer: CAShapeLayer?
  private var lastVisual: bake_applied_visual?
  private var lastMeta: bake_text_meta?
  private var rawText: String = ""
  private var clampedPrefix: String?
  private var lastClampedWidth: CGFloat = -1
  private var lastAttributedAttrs: [NSAttributedString.Key: Any]?
  private var lastWasPlainText: Bool = true
  private var lastCornerRadius: CGFloat = 0
  private var lastOverflowClip: Bool = false
  private var lastMaxLines: UInt8 = 0
  private var lastEllipsis: Bool = false
  private var contentInsets = UIEdgeInsets.zero
  private var isDrawingText: Bool = false
  private var hasAppliedLineHeight: Bool = false
  private var gradientLayer: CAGradientLayer?
  private var bgImageView: BakeBgImageLayerView?
  private var bgDecoded: BakeDecodedImage?
  private var bgImageUrl: String = ""
  private var bgSpec = bake_bg_image_spec()
  private var bgImageTask: URLSessionDataTask?
  private var lastLayoutSize: CGSize = CGSize(width: -1, height: -1)
  /// `background-clip: padding-box` with a border: the padding box's insets.
  private var paddingBoxInsets: UIEdgeInsets?
  private let gradientMask = CAShapeLayer()
  private var overflowTextView: BakeOverflowTextView?
  private var overflowPadLeft: CGFloat = 0
  private var overflowPadTop: CGFloat = 0
  private var overflowPadRight: CGFloat = 0
  private var overflowPadBottom: CGFloat = 0
  private var resolvedTextColor: UIColor = .label
  private var effectsOverlay: BakeEffectsOverlayView?
  var hasEffectsOverlay: Bool { effectsOverlay != nil }
  private var customFontFamilyCSV: String = ""
  private var fontSynthesis: UInt8 = bakeFontSynthesisAll
  private var textShadows: [BakeTextShadow] = []
  private(set) var resolvedFontFamily: String?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    lineBreakMode = .byWordWrapping
    lineBreakStrategy = []
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    if lastLayoutSize != bounds.size {
      lastLayoutSize = bounds.size
      updateCornerGeometry()
      updateDecorationLayers()
      refreshLineHeightModeIfNeeded()
      refreshClampedTextIfNeeded()
    }
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged || lastLayoutSize != bounds.size {
      lastLayoutSize = bounds.size
      updateCornerGeometry()
      updateDecorationLayers()
      refreshLineHeightModeIfNeeded()
      refreshClampedTextIfNeeded()
    }
  }

  private func shouldApplyLineHeight(meta: bake_text_meta, font: UIFont, str: String) -> Bool {
    guard meta.line_height > 0.5 else { return false }
    let contentH = bounds.height - contentInsets.top - contentInsets.bottom
    let isSingleLineBox = meta.max_lines == 1
      || (contentH > 0 && contentH <= ceil(font.lineHeight) * 1.55 && !str.utf8.contains(0x0A))
    return !isSingleLineBox
  }

  private func refreshLineHeightModeIfNeeded() {
    guard let meta = lastMeta, let f = font else { return }
    let want = shouldApplyLineHeight(meta: meta, font: f, str: rawText)
    guard want != hasAppliedLineHeight else { return }
    lastMeta = nil
    applyText(rawText, meta: meta)
  }

  func applyVisual(_ visual: bake_applied_visual) {
    if let prev = lastVisual, prev.opacity == visual.opacity, prev.z_index == visual.z_index,
       bakeVisualGeometryEqual(prev, visual) {
      lastVisual = visual
      if prev.bg_argb != visual.bg_argb {
        if paddingBoxInsets != nil {
          setNeedsDisplay()
        } else {
          backgroundColor = visual.bg_argb >> 24 > 0 ? bakeColor(visual.bg_argb) : .clear
        }
      }
      return
    }
    lastVisual = visual
    applyCommonVisual(self, visual, paddingBox: false)
    // `background-clip: padding-box`: drawn under the text in `draw(_:)` (a subview would cover
    // the text, which the label draws into its own layer).
    paddingBoxInsets = bakePaddingBoxInsets(visual)
    if paddingBoxInsets != nil { backgroundColor = .clear }
    setNeedsDisplay()
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    let newOverflowClip = visual.overflow_clip != 0
    if newOverflowClip != lastOverflowClip {
      lastOverflowClip = newOverflowClip
      if !lastWasPlainText { lastMeta = nil }
    }

    let tl = CGFloat(visual.radius_tl)
    let tr = CGFloat(visual.radius_tr)
    let br = CGFloat(visual.radius_br)
    let bl = CGFloat(visual.radius_bl)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
      cornerMaskLayer: &cornerMaskLayer,
      borderOverlayLayer: &borderOverlayLayer
    )

    if visual.gradient.stop_count >= 2 {
      let stopCount = min(Int(visual.gradient.stop_count), 4)
      let rawColors = [
        visual.gradient.colors.0,
        visual.gradient.colors.1,
        visual.gradient.colors.2,
        visual.gradient.colors.3,
      ]
      let rawStops = [
        visual.gradient.stops.0,
        visual.gradient.stops.1,
        visual.gradient.stops.2,
        visual.gradient.stops.3,
      ]
      let gl = gradientLayer ?? {
        let g = CAGradientLayer()
        layer.insertSublayer(g, at: 0)
        gradientLayer = g
        return g
      }()
      gl.colors = (0..<stopCount).map { bakeColor(rawColors[$0]).cgColor }
      gl.locations = (0..<stopCount).map { NSNumber(value: rawStops[$0]) }
      let rad = Double(visual.gradient.angle_deg) * .pi / 180.0
      let dx = sin(rad) * 0.5
      let dy = -cos(rad) * 0.5
      gl.startPoint = CGPoint(x: 0.5 - dx, y: 0.5 - dy)
      gl.endPoint = CGPoint(x: 0.5 + dx, y: 0.5 + dy)
      layoutGradient(gl)
    } else if let gl = gradientLayer {
      gl.removeFromSuperlayer()
      gradientLayer = nil
    }

    updateCornerGeometry()
    updateDecorationLayers()
    syncLineBreakMode()
    if effectsOverlay != nil {
      suppressNativeBoxPaintForEffects()
    }
  }

  func applyEffectsBitmap(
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
  ) {
    let ov = effectsOverlay ?? {
      let v = BakeEffectsOverlayView(frame: .zero)
      v.layer.zPosition = -1001
      insertSubview(v, at: 0)
      effectsOverlay = v
      return v
    }()
    guard ov.updateBitmap(
      padLeft: padLeft,
      padTop: padTop,
      padRight: padRight,
      padBottom: padBottom,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale,
      suppressChildren: suppressChildren
    ) else { return }
    ov.syncFrame(in: bounds)
    sendSubviewToBack(ov)
    suppressNativeBoxPaintForEffects()
    updateOverflowTextLayer()
  }

  func clearEffectsBitmap() {
    guard let ov = effectsOverlay else { return }
    ov.removeFromSuperview()
    effectsOverlay = nil
    if let v = lastVisual {
      lastVisual = nil
      applyVisual(v)
    }
    updateOverflowTextLayer()
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    paddingBoxInsets = nil
    layer.borderWidth = 0
    layer.shadowOpacity = 0
    gradientLayer?.isHidden = true
    borderOverlayLayer?.isHidden = true
    for sub in subviews where sub is BakeBorderRing {
      sub.isHidden = true
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
    if let ov = effectsOverlay, (ov.padLeft > 0 || ov.padTop > 0 || ov.padRight > 0 || ov.padBottom > 0) {
      clipsToBounds = false
      layer.mask = nil
    }
  }

  func applyTextExtras(fontFamilyCSV: String, fontSynthesis: UInt8, textShadowSpec: String) {
    let newShadows = parseBakeTextShadows(textShadowSpec)
    if customFontFamilyCSV == fontFamilyCSV && self.fontSynthesis == fontSynthesis && textShadows == newShadows {
      return
    }
    customFontFamilyCSV = fontFamilyCSV
    self.fontSynthesis = fontSynthesis
    textShadows = newShadows
    if !customFontFamilyCSV.isEmpty,
       let meta = lastMeta,
       let f = font,
       BakeFontFaceRegistry.shared.hasCustomMatch(
         familiesCSV: customFontFamilyCSV,
         defaultFamily: BakeFontRegistry.defaultFamily,
         text: rawText.isEmpty ? nil : rawText
       ),
       let first = BakeFontFaceRegistry.shared.firstAvailableFont(
         familiesCSV: customFontFamilyCSV,
         size: CGFloat(meta.font_size),
         weight: meta.weight,
         italic: meta.italic != 0,
         synthesis: fontSynthesis,
         fallbackFont: f as CTFont
       )
    {
      resolvedFontFamily = first.familyName
    } else {
      resolvedFontFamily = nil
    }
    updateOverflowTextLayer()
    setNeedsDisplay()
  }

  func applyBackgroundImage(url: String, spec: bake_bg_image_spec, bundleDirectory: URL?) {
    let changedUrl = bgImageUrl != url
    let changedSpec = !bakeBgSpecsEqual(bgSpec, spec)
    bgImageUrl = url
    bgSpec = spec
    guard changedUrl || changedSpec else { return }

    if !changedUrl, let bgv = bgImageView {
      bgv.spec = spec
      bgv.setNeedsDisplay()
      return
    }

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    BakeView.loadBackgroundImage(url: url, bundleDirectory: bundleDirectory, scale: scale, taskSlot: &bgImageTask) { [weak self] decoded in
      guard let self, self.bgImageUrl == url else { return }
      self.bgDecoded = decoded
      if let decoded {
        let bgv = self.bgImageView ?? {
          let v = BakeBgImageLayerView(frame: self.bounds)
          self.insertSubview(v, at: 0)
          self.bgImageView = v
          return v
        }()
        bgv.decoded = decoded
        bgv.spec = self.bgSpec
        bgv.frame = self.bounds
        bgv.setNeedsDisplay()
      } else {
        self.bgImageView?.removeFromSuperview()
        self.bgImageView = nil
      }
      self.updateCornerGeometry()
    }
  }

  private func updateDecorationLayers() {
    if let gl = gradientLayer {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      layoutGradient(gl)
      CATransaction.commit()
    }
    if let ov = effectsOverlay {
      ov.syncFrame(in: bounds)
      sendSubviewToBack(ov)
    }
    if let bgv = bgImageView {
      bgv.frame = bounds
      bgv.setNeedsDisplay()
    }
    updateOverflowTextLayer()
  }

  /// Vertical overflow padding `[top, bottom]` (pt) needed when an unclipped CoreText label's
  /// ascender/descender extends beyond `bounds` (e.g. `28px` heading in a `34px` `line-height`
  /// box whose `'g'` descender paints below `bounds.height`).
  private func computeTextOverflowPadding() -> (left: CGFloat, top: CGFloat, right: CGFloat, bottom: CGFloat, forceOverlay: Bool) {
    guard clampedPrefix == nil,
          !rawText.isEmpty,
          bounds.width > 0.5,
          bounds.height > 0.5,
          let f = font,
          let meta = lastMeta,
          meta.direction == 0,
          textAlignment != .justified
    else { return (0, 0, 0, 0, false) }

    let hasCustomFace = !customFontFamilyCSV.isEmpty
      && BakeFontFaceRegistry.shared.hasCustomMatch(
        familiesCSV: customFontFamilyCSV,
        defaultFamily: BakeFontRegistry.defaultFamily,
        text: rawText
      )
    let hasShadows = !textShadows.isEmpty
    let hasEffects = effectsOverlay != nil

    var padLeft: CGFloat = 0
    var padTop: CGFloat = 0
    var padRight: CGFloat = 0
    var padBottom: CGFloat = 0

    for s in textShadows {
      let reach = ceil(s.blur * 1.5) + 2
      padLeft = max(padLeft, max(0, reach - s.dx))
      padTop = max(padTop, max(0, reach - s.dy))
      padRight = max(padRight, max(0, reach + s.dx))
      padBottom = max(padBottom, max(0, reach + s.dy))
    }

    if !clipsToBounds {
      let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
      let activeCTFont: CTFont = hasCustomFace
        ? (BakeFontFaceRegistry.shared.firstAvailableFont(
            familiesCSV: customFontFamilyCSV,
            size: CGFloat(meta.font_size),
            weight: meta.weight,
            italic: meta.italic != 0,
            synthesis: fontSynthesis,
            fallbackFont: f as CTFont
          )?.font ?? (f as CTFont))
        : (f as CTFont)
      let m = BakeTextMeasure.metrics(activeCTFont, scale: scale)
      let (firstBaselineY, lineH) = blinkFirstLineBaselineY(ctFont: activeCTFont, meta: meta, scale: scale)
      let availW = max(0, bounds.width - contentInsets.left - contentInsets.right)
      let isSingle: Bool
      if rawText.utf8.contains(0x0A) {
        isSingle = false
      } else if lastMaxLines == 1 {
        isSingle = true
      } else {
        let probeLine = CTLineCreateWithAttributedString(NSAttributedString(string: rawText, attributes: [.font: activeCTFont]))
        let rawW = CGFloat(CTLineGetTypographicBounds(probeLine, nil, nil, nil))
        let hasTracking = abs(meta.letter_spacing) > 0.01
        let probeW = hasTracking ? max(0, rawW + CGFloat(CTLineGetGlyphCount(probeLine)) * CGFloat(meta.letter_spacing)) : rawW
        isSingle = probeW <= availW + 0.05 || (bounds.height < CGFloat(lineH) * 1.5 && probeW <= availW + 2.5)
      }
      if isSingle {
        let topEdge = firstBaselineY - CGFloat(m.ascent) - 1.0
        var bottomEdge = firstBaselineY + CGFloat(m.descent) + 2.0
        if (meta.text_decoration & 1) != 0 {
          let ulThick = max(1.0, CGFloat(CTFontGetUnderlineThickness(activeCTFont)))
          let ulGap = max(1.0, ceil(ulThick * 0.5))
          bottomEdge = max(bottomEdge, firstBaselineY + ulGap + ulThick + 1.0)
        }
        if topEdge < 0 { padTop = max(padTop, ceil(-topEdge)) }
        if bottomEdge > bounds.height { padBottom = max(padBottom, ceil(bottomEdge - bounds.height)) }
      }
    }

    return (padLeft, padTop, padRight, padBottom, hasEffects || hasShadows || hasCustomFace)
  }

  private func updateOverflowTextLayer() {
    let pad = computeTextOverflowPadding()
    let needsOverlay = pad.left > 0 || pad.top > 0 || pad.right > 0 || pad.bottom > 0 || pad.forceOverlay
    if needsOverlay {
      let ov = overflowTextView ?? {
        let v = BakeOverflowTextView(frame: .zero)
        v.owner = self
        addSubview(v)
        overflowTextView = v
        return v
      }()
      overflowPadLeft = pad.left
      overflowPadTop = pad.top
      overflowPadRight = pad.right
      overflowPadBottom = pad.bottom
      let targetFrame = CGRect(
        x: -pad.left,
        y: -pad.top,
        width: bounds.width + pad.left + pad.right,
        height: bounds.height + pad.top + pad.bottom
      )
      if ov.frame != targetFrame {
        ov.frame = targetFrame
      }
      if let fx = effectsOverlay {
        sendSubviewToBack(fx)
      }
      bringSubviewToFront(ov)
      // Keep `UILabel.text` intact for accessibility/tests while suppressing `_UILabelLayer`
      // drawing so only `BakeOverflowTextView` paints the unclipped CoreText glyphs on top of effects.
      if attributedText != nil { attributedText = nil }
      if text != rawText { text = rawText }
      super.textColor = .clear
      ov.setNeedsDisplay()
      setNeedsDisplay()
    } else if let ov = overflowTextView {
      ov.owner = nil
      ov.removeFromSuperview()
      overflowTextView = nil
      overflowPadLeft = 0
      overflowPadTop = 0
      overflowPadRight = 0
      overflowPadBottom = 0
      super.textColor = resolvedTextColor
      setNeedsDisplay()
    }
  }

  fileprivate func drawOverflowText(in ctx: CGContext) {
    ctx.saveGState()
    ctx.translateBy(x: overflowPadLeft, y: overflowPadTop)
    _ = drawCoreText(in: bounds, ctx: ctx)
    ctx.restoreGState()
  }

  private func singleLineToleranceWidth(for availWidth: CGFloat) -> CGFloat {
    guard availWidth > 0, let txt = text, !txt.isEmpty else { return 0 }
    if lastMaxLines == 1 { return 3.0 }
    if lastMaxLines == 0, let f = font {
      // Fast upper-bound reject: skip CoreText measurement when text cannot possibly exceed availWidth.
      if CGFloat(txt.utf8.count) * f.pointSize * 0.72 <= availWidth {
        return 0
      }
      if !txt.contains("\n") {
        let cfAttr = CFAttributedStringCreate(nil, txt as CFString, [kCTFontAttributeName: f as CTFont] as CFDictionary)!
        let lineW = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(cfAttr), nil, nil, nil))
        if lineW > availWidth && lineW <= availWidth + 2.5 {
          return 3.0
        }
      }
    }
    return 0
  }

  override func textRect(forBounds bounds: CGRect, limitedToNumberOfLines numberOfLines: Int) -> CGRect {
    if isDrawingText {
      return super.textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines)
    }
    let insetBounds = bounds.inset(by: contentInsets)
    guard insetBounds.width > 0, insetBounds.height > 0 else {
      return super.textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines)
    }
    let widen = singleLineToleranceWidth(for: insetBounds.width)
    let workRect = CGRect(
      x: insetBounds.minX,
      y: insetBounds.minY,
      width: insetBounds.width + widen,
      height: insetBounds.height
    )
    let tr = super.textRect(forBounds: workRect, limitedToNumberOfLines: numberOfLines)
    return CGRect(
      x: tr.minX - contentInsets.left,
      y: tr.minY - contentInsets.top,
      width: tr.width + contentInsets.left + contentInsets.right,
      height: tr.height + contentInsets.top + contentInsets.bottom
    )
  }

  /// Effective rect passed to `UILabel.drawText(in:)` after applying `contentInsets`,
  /// single-line tolerance widening, and CSS half-leading vertical alignment.
  func effectiveDrawTextRect(for rect: CGRect) -> CGRect {
    var box = rect.inset(by: contentInsets)
    let widen = singleLineToleranceWidth(for: box.width)
    if widen > 0 {
      switch textAlignment {
      case .center:
        box.origin.x -= widen * 0.5
        box.size.width += widen
      case .right:
        box.origin.x -= widen
        box.size.width += widen
      default:
        box.size.width += widen
      }
    }
    if hasAppliedLineHeight, let meta = lastMeta, meta.line_height > 0.5, let f = font {
      // UIKit's NSParagraphStyle minimum/maximumLineHeight places 100% of extra leading
      // above the glyphs instead of CSS's 50/50 split; shift up by half-leading.
      let halfLeading = (CGFloat(meta.line_height) - f.lineHeight) * 0.5
      box.origin.y -= halfLeading
      // A snapped CSS box can be a fraction of a pixel shorter than its lines. UILabel
      // drops the entire last line unless its full paragraph height fits.
      let lineHeight = CGFloat(meta.line_height)
      let lines = (box.height / lineHeight).rounded()
      if lines > 1 && abs(lines * lineHeight - box.height) < 1 {
        box.size.height = ceil(lines * lineHeight * contentScaleFactor) / contentScaleFactor
      }
    } else if !hasAppliedLineHeight,
              let meta = lastMeta,
              meta.line_height > 0.5,
              let f = font,
              box.height <= ceil(f.lineHeight) * 1.55,
              !rawText.utf8.contains(0x0A)
    {
      // Single-line UILabel vertically centers its glyphs with round-half-up half-leading,
      // which lands 1 device pixel below Blink's floored half_leading_above whenever
      // (line_height - content_area) * scale is odd (e.g. 14px/20px or 20px/24px at 3x).
      let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
      let m = BakeTextMeasure.metrics(f as CTFont, scale: scale)
      let leading = Double(meta.line_height) - (m.ascent + m.descent)
      let deviceLeading = (leading * scale * 64.0).rounded() / 64.0
      let blinkAbove = floor(deviceLeading / 2.0) / scale
      let blinkBaseline = ((blinkAbove + m.ascent) * scale).rounded() / scale
      let uiLineHDev = ceil(Double(f.lineHeight) * scale)
      let boxHDev = (Double(box.height) * scale * 64.0).rounded() / 64.0
      let uiTop = floor((boxHDev - uiLineHDev) * 0.5 + 0.5 + 1e-6) / scale
      let uiBaseline = ((uiTop + m.ascent) * scale).rounded() / scale
      let delta = blinkBaseline - uiBaseline
      if abs(delta) > 0.001 {
        box.origin.y += CGFloat(delta)
      }
    }
    return box
  }

  override func draw(_ rect: CGRect) {
    if let insets = paddingBoxInsets, let v = lastVisual, v.gradient.stop_count < 2, (v.bg_argb >> 24) & 0xFF > 0,
      let ctx = UIGraphicsGetCurrentContext()
    {
      ctx.setFillColor(bakeColor(v.bg_argb).cgColor)
      ctx.addPath(bakePaddingBoxPath(v, insets: insets, bounds: bounds))
      ctx.fillPath()
    }
    // When `overflowTextView` owns rendering (so descenders/ascenders paint unclipped outside
    // `bounds`), skip drawing text into the clipped `UILabel` backing store.
    if overflowTextView != nil {
      return
    }
    // A plain label (or LTR undecorated label handled by CoreText) already shapes and positions
    // its own lines. Avoid asking UILabel to lay out the same text first. Use the full bounds even
    // when only part of the layer is dirty.
    let usesCoreTextDirect = clampedPrefix == nil && (
      lastWasPlainText || (
        !rawText.isEmpty && font != nil && lastMeta.map {
          $0.direction == 0 && textAlignment != .justified
        } == true
      )
    )
    if usesCoreTextDirect {
      drawText(in: bounds)
    } else {
      super.draw(rect)
    }
  }

  /// The gradient's frame: the border box, or the padding box (its corners masked) with
  /// `background-clip: padding-box`.
  private func layoutGradient(_ gl: CAGradientLayer) {
    guard let insets = paddingBoxInsets, let v = lastVisual else {
      gl.frame = bounds
      gl.mask = nil
      return
    }
    gl.frame = bounds.inset(by: insets)
    gradientMask.frame = gl.bounds
    gradientMask.path = bakePaddingBoxPath(v, insets: insets, bounds: bounds)
    gradientMask.setAffineTransform(CGAffineTransform(translationX: -insets.left, y: -insets.top))
    gl.mask = gradientMask
  }

  override func drawText(in rect: CGRect) {
    if drawClampedWithCmapEllipsis(in: rect) || drawSingleLineWithCoreText(in: rect) {
      return
    }
    let box = effectiveDrawTextRect(for: rect)
    isDrawingText = true
    defer { isDrawingText = false }
    super.drawText(in: box)
  }

  /// Resolves the font's cmap glyph for `U+2026` (Horizontal Ellipsis) without CoreText's Latin
  /// `locl` substitution, matching Blink's `LineTruncator::SetupEllipsis` (script Common / DFLT).
  private static func cmapEllipsisGlyph(for font: CTFont) -> (CTFont, CGGlyph, CGFloat)? {
    var ch: UniChar = 0x2026
    var glyph: CGGlyph = 0
    var resolvedFont = font
    if !CTFontGetGlyphsForCharacters(font, &ch, &glyph, 1) || glyph == 0 {
      let fallback = CTFontCreateForString(font, "…" as CFString, CFRange(location: 0, length: 1))
      guard CTFontGetGlyphsForCharacters(fallback, &ch, &glyph, 1), glyph != 0 else { return nil }
      resolvedFont = fallback
    }
    var adv = CGSize.zero
    CTFontGetAdvancesForGlyphs(resolvedFont, .horizontal, &glyph, &adv, 1)
    return (resolvedFont, glyph, adv.width)
  }

  /// Blink's floored device-pixel baseline below the top of a line box of height `lineH` at `scale`.
  private func blinkFirstLineBaselineY(font f: UIFont, meta: bake_text_meta, scale: Double) -> (baselineY: CGFloat, lineH: Double) {
    blinkFirstLineBaselineY(ctFont: f as CTFont, meta: meta, scale: scale)
  }

  private func blinkFirstLineBaselineY(ctFont f: CTFont, meta: bake_text_meta, scale: Double) -> (baselineY: CGFloat, lineH: Double) {
    let m = BakeTextMeasure.metrics(f, scale: scale)
    let lineH = meta.line_height > 0.5 ? Double(meta.line_height) : m.normalLineHeight
    let leading = lineH - (m.ascent + m.descent)
    let deviceLeading = (leading * scale * 64.0).rounded() / 64.0
    let blinkAbove = floor(deviceLeading / 2.0) / scale
    let baselineY = contentInsets.top + CGFloat(((blinkAbove + m.ascent) * scale).rounded() / scale)
    return (baselineY, lineH)
  }

  // iOS caches glyph masks at whole device pixels and rounds origins down. On high-density
  // screens, try rounding to nearest and nearby phases within an eighth of a pixel.
  // Keep fractional rasterization if the advance-weighted line would move by more
  // than a tenth of a pixel. Smaller fonts use a different quantization grid.
  private func cachedGlyphOffset(_ line: CTLine, x: CGFloat, width: CGFloat, meta: bake_text_meta, matrix: CGAffineTransform) -> CGFloat? {
    #if targetEnvironment(macCatalyst)
    return nil
    #else
    guard BakeFontRegistry.defaultFamily == nil, meta.italic == 0, meta.letter_spacing == 0,
          matrix.a == 3, CGFloat(meta.font_size) * matrix.a >= 36, matrix.d == -matrix.a, matrix.b == 0, matrix.c == 0,
          width > 0, rawText.utf8.allSatisfy({ $0 > 32 && $0 < 127 }),
          let run = (CTLineGetGlyphRuns(line) as? [CTRun])?.first,
          CTRunGetGlyphCount(run) == CTLineGetGlyphCount(line),
          let positions = CTRunGetPositionsPtr(run) else { return nil }

    let count = CTRunGetGlyphCount(run)
    let start = x * matrix.a + matrix.tx
    phases: for phase: CGFloat in [0.5, 0.4375, 0.5625, 0.375, 0.625] {
      var drift: CGFloat = 0
      for i in 0..<count {
        let origin = start + positions[i].x * matrix.a
        let shifted = origin + phase
        // Rounding near a pixel boundary is sensitive to Core Graphics' fixed-point conversion.
        if abs(shifted - shifted.rounded()) < 1.0 / 128 { continue phases }
        let advance = (i + 1 == count ? width : positions[i + 1].x) - positions[i].x
        drift += (floor(shifted) - origin) * advance
      }
      if abs(drift) <= width / 10 { return phase / matrix.a }
    }
    return nil
    #endif
  }

  /// Draws a `CTLine` shaped without `.kern`/`.tracking` (preserving GPOS kerning tables) while
  /// adding CSS `letter-spacing` after each glyph and painting CSS `text-shadow` layers underneath.
  private func drawCTLine(_ line: CTLine, at origin: CGPoint, letterSpacing: Float, color: UIColor, in ctx: CGContext) {
    func strokeOrDraw(_ drawBlock: () -> Void) {
      if !textShadows.isEmpty {
        for s in textShadows.reversed() {
          ctx.saveGState()
          // CoreGraphics shadow offsets live in default user space (y-down in UIKit).
          ctx.setShadow(offset: CGSize(width: s.dx, height: s.dy), blur: s.blur, color: bakeColor(s.argb).cgColor)
          drawBlock()
          ctx.restoreGState()
        }
      }
      drawBlock()
    }
    if abs(letterSpacing) <= 0.01 {
      strokeOrDraw {
        ctx.textPosition = origin
        CTLineDraw(line, ctx)
      }
      return
    }
    let ls = CGFloat(letterSpacing)
    let runs = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
    strokeOrDraw {
      ctx.setFillColor(color.cgColor)
      var glyphIndex = 0
      for run in runs {
        let count = CTRunGetGlyphCount(run)
        guard count > 0 else { continue }
        let runAttrs = CTRunGetAttributes(run) as NSDictionary
        guard let runFontObj = runAttrs[kCTFontAttributeName as String] else {
          glyphIndex += count
          continue
        }
        let runFont = runFontObj as! CTFont
        var glyphs = [CGGlyph](repeating: 0, count: count)
        var positions = [CGPoint](repeating: .zero, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
        for i in 0..<count {
          positions[i].x += origin.x + CGFloat(glyphIndex + i) * ls
          positions[i].y += origin.y
        }
        CTFontDrawGlyphs(runFont, &glyphs, &positions, count, ctx)
        glyphIndex += count
      }
    }
  }

  /// Builds an attributed string for `str` using custom `@font-face` runs when matched, else `baseAttrs`.
  private func makeCoreTextAttributedString(
    _ str: String,
    meta: bake_text_meta,
    fallbackFont: UIFont,
    baseAttrs: [NSAttributedString.Key: Any]
  ) -> (attr: NSAttributedString, primaryFont: CTFont, isCustom: Bool) {
    if !customFontFamilyCSV.isEmpty,
       BakeFontFaceRegistry.shared.hasCustomMatch(
         familiesCSV: customFontFamilyCSV,
         defaultFamily: BakeFontRegistry.defaultFamily,
         text: str
       ),
       let built = BakeFontFaceRegistry.shared.buildAttributedString(
         text: str,
         familiesCSV: customFontFamilyCSV,
         size: CGFloat(meta.font_size),
         weight: meta.weight,
         italic: meta.italic != 0,
         synthesis: fontSynthesis,
         fallbackFont: fallbackFont as CTFont,
         extraAttrs: [.foregroundColor: baseAttrs[.foregroundColor] ?? resolvedTextColor]
       )
    {
      resolvedFontFamily = built.primaryFamily
      return (built.attributed, built.primaryFont, true)
    }
    return (NSAttributedString(string: str, attributes: baseAttrs), fallbackFont as CTFont, false)
  }

  /// Draws single-line or wrapped LTR undecorated text with CoreText and Blink's device-pixel
  /// baseline and line step, preventing UILabel from dropping the last line when a snapped box
  /// height is a subpixel shorter than `UIFont.lineHeight * lineCount`.
  private func drawSingleLineWithCoreText(in rect: CGRect) -> Bool {
    guard let ctx = UIGraphicsGetCurrentContext() else { return false }
    return drawCoreText(in: rect, ctx: ctx)
  }

  private func drawCoreTextDecorations(
    textDecoration: UInt8,
    font: CTFont,
    fontSize: Float,
    color: UIColor,
    lineX: CGFloat,
    lineWidth: CGFloat,
    baselineY: CGFloat,
    scale: Double,
    in ctx: CGContext
  ) {
    guard (textDecoration & 3) != 0, lineWidth > 0.5 else { return }
    let s = CGFloat(max(1.0, scale))
    let rawThick = max(1.0, CGFloat(CTFontGetUnderlineThickness(font)))
    let thick = max(1.0, round(rawThick * s)) / s
    ctx.setFillColor(color.cgColor)
    if (textDecoration & 1) != 0 {
      // Blink `TextDecorationOffset::ComputeUnderlineOffsetForRoman`:
      // gap = max(1, ceil(thickness / 2)) below the alphabetic baseline.
      let ulGap = max(1.0, ceil(thick * 0.5))
      let ulTop = round((baselineY + ulGap) * s) / s
      ctx.fill(CGRect(x: lineX, y: bounds.height - ulTop - thick, width: lineWidth, height: thick))
    }
    if (textDecoration & 2) != 0 {
      let xH = CGFloat(CTFontGetXHeight(font))
      let stMid = baselineY - (xH > 0 ? xH * 0.5 : CGFloat(fontSize) * 0.3)
      let stTop = round((stMid - thick * 0.5) * s) / s
      ctx.fill(CGRect(x: lineX, y: bounds.height - stTop - thick, width: lineWidth, height: thick))
    }
  }

  private func drawCoreText(in rect: CGRect, ctx: CGContext) -> Bool {
    guard clampedPrefix == nil,
          !rawText.isEmpty,
          let f = font,
          let meta = lastMeta,
          meta.direction == 0,
          textAlignment != .justified
    else { return false }

    let color = resolvedTextColor
    let baseAttrs: [NSAttributedString.Key: Any] = [
      .font: f,
      .foregroundColor: color,
    ]
    let hasTracking = abs(meta.letter_spacing) > 0.01

    let availW = max(0, rect.width - contentInsets.left - contentInsets.right)
    let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
    let fullBuilt = makeCoreTextAttributedString(rawText, meta: meta, fallbackFont: f, baseAttrs: baseAttrs)
    if !fullBuilt.isCustom {
      resolvedFontFamily = nil
    }
    let (firstBaselineY, lineH) = blinkFirstLineBaselineY(ctFont: fullBuilt.primaryFont, meta: meta, scale: scale)

    let hasNewline = rawText.utf8.contains(0x0A)
    if !hasNewline {
      let line = CTLineCreateWithAttributedString(fullBuilt.attr)
      let baseW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let glyphCount = CTLineGetGlyphCount(line)
      let lineW = hasTracking ? max(0, baseW + CGFloat(glyphCount) * CGFloat(meta.letter_spacing)) : baseW
      let fitsSingleLine = lastMaxLines == 1
        || lineW <= availW + 0.05
        || (bounds.height < CGFloat(lineH) * 1.5 && lineW <= availW + 2.5)
      if fitsSingleLine {
        let lineX: CGFloat = switch textAlignment {
        case .center: contentInsets.left + (availW - lineW) * 0.5
        case .right: contentInsets.left + (availW - lineW)
        default: contentInsets.left
        }

        ctx.saveGState()
        ctx.setShouldSubpixelPositionFonts(true)
        let offset = !fullBuilt.isCustom && !hasTracking && lineW <= availW && f.lineHeight <= rect.height
          ? cachedGlyphOffset(line, x: lineX, width: lineW, meta: meta, matrix: ctx.ctm)
          : nil
        ctx.setShouldSubpixelQuantizeFonts(offset != nil)
        ctx.textMatrix = .identity
        ctx.translateBy(x: 0, y: bounds.height)
        ctx.scaleBy(x: 1, y: -1)
        let drawX = lineX + (offset ?? 0)
        drawCTLine(
          line,
          at: CGPoint(x: drawX, y: bounds.height - firstBaselineY),
          letterSpacing: meta.letter_spacing,
          color: color,
          in: ctx
        )
        if (meta.text_decoration & 3) != 0 {
          let trailingW = CGFloat(CTLineGetTrailingWhitespaceWidth(line))
          drawCoreTextDecorations(
            textDecoration: meta.text_decoration,
            font: fullBuilt.primaryFont,
            fontSize: meta.font_size,
            color: color,
            lineX: drawX,
            lineWidth: max(0, lineW - trailingW),
            baselineY: firstBaselineY,
            scale: scale,
            in: ctx
          )
        }
        ctx.restoreGState()
        return true
      }
    }

    guard availW > 0.5 else { return false }
    var wrapAttrs = baseAttrs
    if hasTracking { wrapAttrs[.tracking] = CGFloat(meta.letter_spacing) }
    let maxLinesLimit = lastMaxLines > 0 ? Int(lastMaxLines) : Int.max
    var lines: [CTLine] = []
    let paragraphs = rawText.split(separator: "\n", omittingEmptySubsequences: false)
    outer: for para in paragraphs {
      if lines.count >= maxLinesLimit { break }
      let paraStr = String(para)
      if paraStr.isEmpty {
        lines.append(CTLineCreateWithAttributedString(NSAttributedString(string: "", attributes: baseAttrs)))
        continue
      }
      let attrStr: NSAttributedString
      if fullBuilt.isCustom {
        let mut = NSMutableAttributedString(attributedString: makeCoreTextAttributedString(paraStr, meta: meta, fallbackFont: f, baseAttrs: baseAttrs).attr)
        if hasTracking {
          mut.addAttribute(.tracking, value: CGFloat(meta.letter_spacing), range: NSRange(location: 0, length: mut.length))
        }
        attrStr = mut
      } else {
        attrStr = NSAttributedString(string: paraStr, attributes: wrapAttrs)
      }
      let typesetter = CTTypesetterCreateWithAttributedString(attrStr)
      let totalLen = (paraStr as NSString).length
      var start = 0
      while start < totalLen {
        if lines.count >= maxLinesLimit { break outer }
        let count = CTTypesetterSuggestLineBreak(typesetter, start, Double(availW) + 0.05)
        if count <= 0 { break }
        if hasTracking {
          let sub = (paraStr as NSString).substring(with: NSRange(location: start, length: count))
          let subAttr = makeCoreTextAttributedString(sub, meta: meta, fallbackFont: f, baseAttrs: baseAttrs).attr
          lines.append(CTLineCreateWithAttributedString(subAttr))
        } else {
          lines.append(CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count)))
        }
        start += count
      }
    }
    guard !lines.isEmpty else { return false }

    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for (idx, line) in lines.enumerated() {
      let fullW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let trailingW = CGFloat(CTLineGetTrailingWhitespaceWidth(line))
      let extraTracking = hasTracking ? CGFloat(CTLineGetGlyphCount(line)) * CGFloat(meta.letter_spacing) : 0
      let visibleW = max(0, fullW - trailingW + extraTracking)
      let lineX: CGFloat = switch textAlignment {
      case .center: contentInsets.left + (availW - visibleW) * 0.5
      case .right: contentInsets.left + (availW - visibleW)
      default: contentInsets.left
      }
      let baselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
      drawCTLine(
        line,
        at: CGPoint(x: lineX, y: bounds.height - baselineY),
        letterSpacing: meta.letter_spacing,
        color: color,
        in: ctx
      )
      if (meta.text_decoration & 3) != 0 {
        drawCoreTextDecorations(
          textDecoration: meta.text_decoration,
          font: fullBuilt.primaryFont,
          fontSize: meta.font_size,
          color: color,
          lineX: lineX,
          lineWidth: visibleW,
          baselineY: baselineY,
          scale: scale,
          in: ctx
        )
      }
    }
    ctx.restoreGState()
    return true
  }

  /// Draws clamped text whose trailing ellipsis was inserted by truncation (`clampedPrefix != nil`)
  /// using CoreText + the cmap `U+2026` glyph so CoreText does not substitute a baseline `locl` glyph.
  private func drawClampedWithCmapEllipsis(in rect: CGRect) -> Bool {
    guard let prefixStr = clampedPrefix,
          let f = font,
          let meta = lastMeta,
          let ctx = UIGraphicsGetCurrentContext(),
          let (ellFont, ellGlyph, ellAdv) = Self.cmapEllipsisGlyph(for: f as CTFont)
    else { return false }

    let color = resolvedTextColor
    var attrs: [NSAttributedString.Key: Any] = [
      .font: f,
      .foregroundColor: color,
    ]
    if (meta.text_decoration & 1) != 0 { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
    if (meta.text_decoration & 2) != 0 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
    if abs(meta.letter_spacing) > 0.01 { attrs[.tracking] = CGFloat(meta.letter_spacing) }

    let availW = max(0, rect.width - contentInsets.left - contentInsets.right)
    let scale = max(1.0, Double(window?.screen.scale ?? (contentScaleFactor > 0 ? contentScaleFactor : UIScreen.main.scale)))
    let (firstBaselineY, lineH) = blinkFirstLineBaselineY(font: f, meta: meta, scale: scale)

    let maxLines = max(1, Int(lastMaxLines))
    let attrStr = NSAttributedString(string: prefixStr, attributes: attrs)
    var lines: [CTLine] = []
    if maxLines == 1 || !prefixStr.contains("\n") && CTLineGetTypographicBounds(CTLineCreateWithAttributedString(attrStr), nil, nil, nil) <= Double(availW) + 0.5 {
      lines = [CTLineCreateWithAttributedString(attrStr)]
    } else {
      let typesetter = CTTypesetterCreateWithAttributedString(attrStr)
      let totalLen = (prefixStr as NSString).length
      var start = 0
      while start < totalLen && lines.count < maxLines {
        let count = lines.count + 1 == maxLines
          ? (totalLen - start)
          : CTTypesetterSuggestLineBreak(typesetter, start, Double(availW))
        if count <= 0 { break }
        lines.append(CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count)))
        start += count
      }
      if lines.isEmpty {
        lines = [CTLineCreateWithAttributedString(attrStr)]
      }
    }

    ctx.saveGState()
    ctx.setShouldSubpixelPositionFonts(true)
    ctx.setShouldSubpixelQuantizeFonts(false)
    ctx.textMatrix = .identity
    ctx.translateBy(x: 0, y: bounds.height)
    ctx.scaleBy(x: 1, y: -1)

    for (idx, line) in lines.enumerated() {
      let isLast = idx == lines.count - 1
      let lineW = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      let totalW = lineW + (isLast ? ellAdv : 0)
      let lineX: CGFloat = switch textAlignment {
      case .center: contentInsets.left + (availW - totalW) * 0.5
      case .right: contentInsets.left + (availW - totalW)
      default: contentInsets.left
      }
      let baselineY = firstBaselineY + CGFloat(Double(idx) * lineH)
      let yUp = bounds.height - baselineY
      ctx.textPosition = CGPoint(x: lineX, y: yUp)
      CTLineDraw(line, ctx)
      if isLast {
        ctx.setFillColor(color.cgColor)
        ctx.textPosition = CGPoint(x: lineX + lineW, y: yUp)
        var g = ellGlyph
        var pos = CGPoint.zero
        CTFontDrawGlyphs(ellFont, &g, &pos, 1, ctx)
      }
    }
    ctx.restoreGState()
    return true
  }

  func applyTextForTesting(
    _ str: String,
    fontSize: Float,
    lineHeight: Float,
    insets: UIEdgeInsets = .zero
  ) {
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = fontSize
    meta.weight = 400
    meta.line_height = lineHeight
    meta.inset_top = Float(insets.top)
    meta.inset_right = Float(insets.right)
    meta.inset_bottom = Float(insets.bottom)
    meta.inset_left = Float(insets.left)
    applyText(str, meta: meta)
  }
  private func updateCornerGeometry() {
    let visual = lastVisual
    let tl = CGFloat(visual?.radius_tl ?? 0)
    let tr = CGFloat(visual?.radius_tr ?? 0)
    let br = CGFloat(visual?.radius_br ?? 0)
    let bl = CGFloat(visual?.radius_bl ?? 0)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    let clamped = uniformRadius ? bakeClampedRadius(tl, bounds: bounds) : bakeClampedRadius(lastCornerRadius, bounds: bounds)
    if uniformRadius {
      layer.cornerRadius = clamped
      layer.cornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular
    }
    clipsToBounds = lastOverflowClip || clamped > 0 || cornerMaskLayer != nil || bgDecoded != nil || (visual?.gradient.stop_count ?? 0) >= 2
    if let visual {
      bakeLayoutShapeBorder(
        in: bounds,
        visual: visual,
        uniformRadius: uniformRadius,
        tl: tl,
        tr: tr,
        br: br,
        bl: bl,
        cornerMaskLayer: cornerMaskLayer,
        borderOverlayLayer: borderOverlayLayer
      )
    }
  }

  private func syncLineBreakMode() {
    if lastEllipsis {
      lineBreakMode = .byTruncatingTail
    } else if lastMaxLines != 1 {
      lineBreakMode = .byWordWrapping
    } else {
      lineBreakMode = .byClipping
    }
  }

  /// Word-boundary line clamp matching Chromium `-webkit-line-clamp` (and Android/GPUI):
  /// wraps at word boundaries first via CoreText, then appends `…` to the final clamped line
  /// instead of UILabel's mid-word tail truncation.
  /// Returns `(displayedText, clampedPrefixWithoutEllipsis)`. `clampedPrefix` is non-nil only when
  /// truncation occurred and an ellipsis was inserted.
  private func displayStringForCurrentWidth(_ str: String, font: UIFont, letterSpacing: Float) -> (String, String?) {
    guard lastMaxLines > 0, lastEllipsis, !str.isEmpty else { return (str, nil) }
    let availWidth = bounds.width - contentInsets.left - contentInsets.right
    guard availWidth > 1 else { return (str, nil) }
    let maxLines = Int(lastMaxLines)
    var measureAttrs: [NSAttributedString.Key: Any] = [.font: font]
    if abs(letterSpacing) > 0.01 {
      measureAttrs[.tracking] = CGFloat(letterSpacing)
    }
    let nsStr = str as NSString
    let totalLen = nsStr.length
    let attr = NSAttributedString(string: str, attributes: measureAttrs)
    // Layout rounds box edges to the device pixel grid (`round(x + w) - round(x)`), which can
    // narrow a content-sized label's `bounds.width` by up to ~0.5 pt relative to the unrounded
    // CoreText advance measured during layout. Check whether the full text fits within `maxLines`
    // with a small pixel-snap tolerance before deciding that truncation is required.
    let snapTolerance: Double = 0.55
    if maxLines == 1 && !str.contains("\n") {
      let fullLine = CTLineCreateWithAttributedString(attr)
      if CTLineGetTypographicBounds(fullLine, nil, nil, nil) <= Double(availWidth) + snapTolerance {
        return (str, nil)
      }
    }
    let typesetter = CTTypesetterCreateWithAttributedString(attr)
    var lineStart = 0
    var lastStart = 0
    var lastEnd = 0
    var lineCount = 0
    while lineStart < totalLen && lineCount < maxLines {
      if lineCount + 1 == maxLines && maxLines > 1 {
        let remLen = totalLen - lineStart
        let remStr = nsStr.substring(with: NSRange(location: lineStart, length: remLen))
        if !remStr.contains("\n") {
          let remLine = CTLineCreateWithAttributedString(NSAttributedString(string: remStr, attributes: measureAttrs))
          if CTLineGetTypographicBounds(remLine, nil, nil, nil) <= Double(availWidth) + snapTolerance {
            return (str, nil)
          }
        }
      }
      let count = CTTypesetterSuggestLineBreak(typesetter, lineStart, Double(availWidth))
      if count <= 0 { break }
      lastStart = lineStart
      lastEnd = min(totalLen, lineStart + count)
      lineStart = lastEnd
      lineCount += 1
    }
    if lineStart >= totalLen {
      return (str, nil)
    }
    let prefix = nsStr.substring(to: lastStart)
    var last = nsStr.substring(with: NSRange(location: lastStart, length: lastEnd - lastStart))
    while last.hasSuffix("\n") || last.hasSuffix("\r") {
      last.removeLast()
    }
    let ellAdv: Double = Self.cmapEllipsisGlyph(for: font as CTFont).map { Double($0.2) }
      ?? CTLineGetTypographicBounds(
        CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: [.font: font])),
        nil, nil, nil
      )
    let limit = Double(availWidth) + 0.01
    while !last.isEmpty {
      let line = CTLineCreateWithAttributedString(NSAttributedString(string: last, attributes: measureAttrs))
      let w = CTLineGetTypographicBounds(line, nil, nil, nil) + ellAdv
      if w <= limit { break }
      last.removeLast()
    }
    let clamped = prefix + last
    return (clamped + "…", clamped)
  }

  private func refreshClampedTextIfNeeded() {
    guard lastMaxLines > 0, lastEllipsis, let meta = lastMeta, let f = font else { return }
    let availWidth = bounds.width - contentInsets.left - contentInsets.right
    guard availWidth > 1, abs(availWidth - lastClampedWidth) > 0.25 else { return }
    lastClampedWidth = availWidth
    let (displayed, prefix) = displayStringForCurrentWidth(rawText, font: f, letterSpacing: meta.letter_spacing)
    if clampedPrefix != prefix {
      clampedPrefix = prefix
      setNeedsDisplay()
    }
    if lastWasPlainText {
      if text != displayed { text = displayed }
    } else if let attrs = lastAttributedAttrs {
      if attributedText?.string != displayed {
        attributedText = NSAttributedString(string: displayed, attributes: attrs)
      }
    }
  }

  func applyText(_ str: String, meta: bake_text_meta) {
    let rawChanged = rawText != str
    rawText = str
    if let prev = lastMeta {
      if bakeTextMetaEqual(prev, meta) {
        if lastWasPlainText && !(lastMaxLines > 0 && lastEllipsis) {
          if rawChanged { text = str }
          return
        }
        if rawChanged || (lastMaxLines > 0 && lastEllipsis && abs((bounds.width - contentInsets.left - contentInsets.right) - lastClampedWidth) > 0.25) {
          let f = font ?? bakeFont(size: CGFloat(meta.font_size), weight: meta.weight, italic: meta.italic != 0)
          lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
          let (displayed, prefix) = displayStringForCurrentWidth(str, font: f, letterSpacing: meta.letter_spacing)
          if clampedPrefix != prefix {
            clampedPrefix = prefix
            setNeedsDisplay()
          }
          if lastWasPlainText {
            if text != displayed { text = displayed }
          } else if let attrs = lastAttributedAttrs {
            if attributedText?.string != displayed {
              attributedText = NSAttributedString(string: displayed, attributes: attrs)
            }
          }
        }
        return
      }
      // Plain-text color-only fast path (20 Hz price flash without rebuilding font/layout properties)
      if lastWasPlainText
        && prev.font_size == meta.font_size
        && prev.weight == meta.weight
        && prev.italic == meta.italic
        && prev.max_lines == meta.max_lines
        && prev.text_align == meta.text_align
        && prev.text_overflow == meta.text_overflow
        && prev.line_height == meta.line_height
        && prev.letter_spacing == meta.letter_spacing
        && prev.text_decoration == meta.text_decoration
        && prev.direction == meta.direction
        && prev.inset_top == meta.inset_top
        && prev.inset_right == meta.inset_right
        && prev.inset_bottom == meta.inset_bottom
        && prev.inset_left == meta.inset_left
      {
        let f = font ?? bakeFont(size: CGFloat(meta.font_size), weight: meta.weight, italic: meta.italic != 0)
        if shouldApplyLineHeight(meta: meta, font: f, str: str) == hasAppliedLineHeight {
          lastMeta = meta
          resolvedTextColor = bakeColor(meta.argb)
          textColor = overflowTextView != nil ? .clear : resolvedTextColor
          if !(lastMaxLines > 0 && lastEllipsis) {
            if rawChanged { text = str }
            updateOverflowTextLayer()
            return
          }
          lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
          let (displayed, prefix) = displayStringForCurrentWidth(str, font: f, letterSpacing: meta.letter_spacing)
          if clampedPrefix != prefix {
            clampedPrefix = prefix
            setNeedsDisplay()
          }
          if text != displayed { text = displayed }
          return
        }
      }
    }
    lastMeta = meta

    let newInsets = UIEdgeInsets(
      top: CGFloat(meta.inset_top),
      left: CGFloat(meta.inset_left),
      bottom: CGFloat(meta.inset_bottom),
      right: CGFloat(meta.inset_right)
    )
    if contentInsets != newInsets {
      contentInsets = newInsets
      setNeedsDisplay()
    }
    let resolvedFont = bakeFont(size: CGFloat(meta.font_size), weight: meta.weight, italic: meta.italic != 0)
    let resolvedColor = bakeColor(meta.argb)
    font = resolvedFont
    resolvedTextColor = resolvedColor
    textColor = resolvedColor
    lastMaxLines = meta.max_lines
    lastEllipsis = meta.text_overflow == 1
    numberOfLines = Int(meta.max_lines)
    syncLineBreakMode()

    let align: NSTextAlignment = switch meta.text_align {
    case 1: .center
    case 2: meta.direction == 1 ? .left : .right
    case 3: .justified
    default: meta.direction == 1 ? .right : .left
    }
    textAlignment = align
    semanticContentAttribute = meta.direction == 1 ? .forceRightToLeft : .unspecified

    let hasUnderline = (meta.text_decoration & 1) != 0
    let hasStrike = (meta.text_decoration & 2) != 0
    let hasLetterSpacing = abs(meta.letter_spacing) > 0.01
    let hasLineHeight = shouldApplyLineHeight(meta: meta, font: resolvedFont, str: str)
    hasAppliedLineHeight = hasLineHeight
    lastClampedWidth = bounds.width - contentInsets.left - contentInsets.right
    let (displayed, prefix) = displayStringForCurrentWidth(str, font: resolvedFont, letterSpacing: meta.letter_spacing)
    clampedPrefix = prefix

    let isRtl = meta.direction == 1
    if hasUnderline || hasStrike || hasLineHeight || hasLetterSpacing || isRtl {
      var attrs: [NSAttributedString.Key: Any] = [
        .font: resolvedFont,
        .foregroundColor: resolvedColor,
      ]
      if hasUnderline { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if hasStrike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      if hasLetterSpacing { attrs[.tracking] = CGFloat(meta.letter_spacing) }
      if hasLineHeight || isRtl {
        let p = NSMutableParagraphStyle()
        p.alignment = align
        p.lineBreakMode = lineBreakMode
        p.lineBreakStrategy = []
        if hasLineHeight {
          p.minimumLineHeight = CGFloat(meta.line_height)
          p.maximumLineHeight = CGFloat(meta.line_height)
        }
        if isRtl { p.baseWritingDirection = .rightToLeft }
        attrs[.paragraphStyle] = p
      }
      lastWasPlainText = false
      lastAttributedAttrs = attrs
      attributedText = NSAttributedString(string: displayed, attributes: attrs)
    } else {
      lastWasPlainText = true
      lastAttributedAttrs = nil
      if attributedText != nil { attributedText = nil }
      if text != displayed { text = displayed }
    }
    updateOverflowTextLayer()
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
}

@MainActor
private final class BakeOverflowTextView: UIView, BakeDecorationView {
  weak var owner: BakeText?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    clipsToBounds = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func draw(_ rect: CGRect) {
    guard let ctx = UIGraphicsGetCurrentContext() else { return }
    owner?.drawOverflowText(in: ctx)
  }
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
    applyCommonVisual(self, visual)
  }

  func applyChart(points: [Float], colorArgb: UInt32) {
    points.withUnsafeBufferPointer { buf in
      applyChart(pointer: buf.baseAddress, count: buf.count, colorArgb: colorArgb)
    }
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

// MARK: - BakeSvgView (Zero-Alloc UTF-8 Fast-Path Polyline/Polygon + Bounded resvg Cache)

private enum BakeSvgFastColor {
  case clear
  case color(CGColor)
}

@inline(__always)
private func bakeIsAsciiSpace(_ b: UInt8) -> Bool {
  b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D
}

@inline(__always)
private func bakeAsciiLower(_ b: UInt8) -> UInt8 {
  (b >= 0x41 && b <= 0x5A) ? (b + 32) : b
}

@inline(__always)
private func bakeHexNibble(_ b: UInt8) -> UInt8? {
  if b >= 0x30 && b <= 0x39 { return b - 0x30 }
  if b >= 0x61 && b <= 0x66 { return b - 0x61 + 10 }
  if b >= 0x41 && b <= 0x46 { return b - 0x41 + 10 }
  return nil
}

private func bakeBytesEqual(
  _ buf: UnsafeBufferPointer<UInt8>,
  _ range: Range<Int>,
  _ lit: StaticString,
  caseInsensitive: Bool = false
) -> Bool {
  let litLen = lit.utf8CodeUnitCount
  guard range.count == litLen else { return false }
  return lit.withUTF8Buffer { lbuf in
    for i in 0..<litLen {
      let a = buf[range.lowerBound + i]
      let b = lbuf[i]
      if caseInsensitive {
        if bakeAsciiLower(a) != bakeAsciiLower(b) { return false }
      } else {
        if a != b { return false }
      }
    }
    return true
  }
}

private func bakeBytesMatchAt(
  _ buf: UnsafeBufferPointer<UInt8>,
  at pos: Int,
  end: Int,
  _ lit: StaticString,
  caseInsensitive: Bool = false
) -> Bool {
  let litLen = lit.utf8CodeUnitCount
  guard pos >= 0, pos + litLen <= end else { return false }
  return lit.withUTF8Buffer { lbuf in
    for i in 0..<litLen {
      let a = buf[pos + i]
      let b = lbuf[i]
      if caseInsensitive {
        if bakeAsciiLower(a) != bakeAsciiLower(b) { return false }
      } else {
        if a != b { return false }
      }
    }
    return true
  }
}

private func bakeBytesContain(
  _ buf: UnsafeBufferPointer<UInt8>,
  _ range: Range<Int>,
  _ needle: StaticString
) -> Bool {
  let nLen = needle.utf8CodeUnitCount
  guard nLen > 0, range.count >= nLen else { return false }
  return needle.withUTF8Buffer { nbuf in
    let lastStart = range.upperBound - nLen
    var i = range.lowerBound
    while i <= lastStart {
      var match = true
      for j in 0..<nLen {
        if bakeAsciiLower(buf[i + j]) != bakeAsciiLower(nbuf[j]) {
          match = false
          break
        }
      }
      if match { return true }
      i += 1
    }
    return false
  }
}

/// Zero-alloc UTF-8 XML attribute extractor within a single tag slice.
private func bakeExtractXmlAttr(
  _ buf: UnsafeBufferPointer<UInt8>,
  in tagRange: Range<Int>,
  name: StaticString
) -> Range<Int>? {
  let nLen = name.utf8CodeUnitCount
  guard nLen > 0, tagRange.count > nLen + 3 else { return nil }
  return name.withUTF8Buffer { nbuf in
    var i = tagRange.lowerBound
    let end = tagRange.upperBound
    while i < end {
      while i < end && !bakeIsAsciiSpace(buf[i]) { i += 1 }
      while i < end && bakeIsAsciiSpace(buf[i]) { i += 1 }
      if i >= end || buf[i] == 0x3E || buf[i] == 0x2F { break }
      let keyStart = i
      while i < end && buf[i] != 0x3D && !bakeIsAsciiSpace(buf[i]) && buf[i] != 0x3E && buf[i] != 0x2F {
        i += 1
      }
      let keyEnd = i
      while i < end && bakeIsAsciiSpace(buf[i]) { i += 1 }
      guard i < end, buf[i] == 0x3D else { continue }
      i += 1
      while i < end && bakeIsAsciiSpace(buf[i]) { i += 1 }
      guard i < end else { break }
      let quote = buf[i]
      guard quote == 0x22 || quote == 0x27 else { continue }
      i += 1
      let valStart = i
      while i < end && buf[i] != quote { i += 1 }
      guard i < end else { break }
      let valEnd = i
      i += 1
      if keyEnd - keyStart == nLen {
        var match = true
        for j in 0..<nLen {
          if buf[keyStart + j] != nbuf[j] {
            match = false
            break
          }
        }
        if match {
          return valStart..<valEnd
        }
      }
    }
    return nil
  }
}

private func bakeParseNextFloat(
  _ buf: UnsafeBufferPointer<UInt8>,
  idx: inout Int,
  end: Int
) -> Double? {
  while idx < end && (bakeIsAsciiSpace(buf[idx]) || buf[idx] == 0x2C) { idx += 1 }
  guard idx < end else { return nil }
  var sign = 1.0
  if buf[idx] == 0x2D {
    sign = -1.0
    idx += 1
  } else if buf[idx] == 0x2B {
    idx += 1
  }
  var hasDigits = false
  var val = 0.0
  while idx < end && buf[idx] >= 0x30 && buf[idx] <= 0x39 {
    hasDigits = true
    val = val * 10.0 + Double(buf[idx] - 0x30)
    idx += 1
  }
  if idx < end && buf[idx] == 0x2E {
    idx += 1
    var frac = 0.1
    while idx < end && buf[idx] >= 0x30 && buf[idx] <= 0x39 {
      hasDigits = true
      val += Double(buf[idx] - 0x30) * frac
      frac *= 0.1
      idx += 1
    }
  }
  guard hasDigits else { return nil }
  if idx < end && (buf[idx] == 0x65 || buf[idx] == 0x45) {
    let saved = idx
    idx += 1
    var expSign = 1
    if idx < end && buf[idx] == 0x2D { expSign = -1; idx += 1 }
    else if idx < end && buf[idx] == 0x2B { idx += 1 }
    var expVal = 0
    var hasExp = false
    while idx < end && buf[idx] >= 0x30 && buf[idx] <= 0x39 {
      hasExp = true
      expVal = min(expVal * 10 + Int(buf[idx] - 0x30), 300)
      idx += 1
    }
    if hasExp {
      val *= pow(10.0, Double(expSign * expVal))
    } else {
      idx = saved
    }
  }
  return sign * val
}

private func bakeParseSvgFastColor(
  _ buf: UnsafeBufferPointer<UInt8>,
  range: Range<Int>,
  tintArgb: UInt32
) -> BakeSvgFastColor? {
  var s = range.lowerBound
  var e = range.upperBound
  while s < e && bakeIsAsciiSpace(buf[s]) { s += 1 }
  while e > s && bakeIsAsciiSpace(buf[e - 1]) { e -= 1 }
  let trimmed = s..<e
  guard !trimmed.isEmpty else { return nil }

  if bakeBytesEqual(buf, trimmed, "none", caseInsensitive: true)
    || bakeBytesEqual(buf, trimmed, "transparent", caseInsensitive: true)
  {
    return .clear
  }
  if bakeBytesEqual(buf, trimmed, "currentColor", caseInsensitive: true) {
    return .color(tintArgb != 0 ? bakeColor(tintArgb).cgColor : UIColor.black.cgColor)
  }
  if bakeBytesEqual(buf, trimmed, "black", caseInsensitive: true) { return .color(UIColor.black.cgColor) }
  if bakeBytesEqual(buf, trimmed, "white", caseInsensitive: true) { return .color(UIColor.white.cgColor) }
  if bakeBytesEqual(buf, trimmed, "red", caseInsensitive: true) { return .color(UIColor(red: 1, green: 0, blue: 0, alpha: 1).cgColor) }
  if bakeBytesEqual(buf, trimmed, "green", caseInsensitive: true) { return .color(UIColor(red: 0, green: 128.0 / 255.0, blue: 0, alpha: 1).cgColor) }
  if bakeBytesEqual(buf, trimmed, "blue", caseInsensitive: true) { return .color(UIColor(red: 0, green: 0, blue: 1, alpha: 1).cgColor) }

  if buf[s] == 0x23 { // '#'
    let hexLen = e - (s + 1)
    if hexLen == 3 {
      guard let r = bakeHexNibble(buf[s + 1]),
            let g = bakeHexNibble(buf[s + 2]),
            let b = bakeHexNibble(buf[s + 3]) else { return nil }
      return .color(UIColor(red: CGFloat(r) / 15.0, green: CGFloat(g) / 15.0, blue: CGFloat(b) / 15.0, alpha: 1).cgColor)
    } else if hexLen == 6 || hexLen == 8 {
      guard let r1 = bakeHexNibble(buf[s + 1]), let r2 = bakeHexNibble(buf[s + 2]),
            let g1 = bakeHexNibble(buf[s + 3]), let g2 = bakeHexNibble(buf[s + 4]),
            let b1 = bakeHexNibble(buf[s + 5]), let b2 = bakeHexNibble(buf[s + 6]) else { return nil }
      let r = CGFloat((r1 << 4) | r2) / 255.0
      let g = CGFloat((g1 << 4) | g2) / 255.0
      let b = CGFloat((b1 << 4) | b2) / 255.0
      var a: CGFloat = 1.0
      if hexLen == 8 {
        guard let a1 = bakeHexNibble(buf[s + 7]), let a2 = bakeHexNibble(buf[s + 8]) else { return nil }
        a = CGFloat((a1 << 4) | a2) / 255.0
      }
      return .color(UIColor(red: r, green: g, blue: b, alpha: a).cgColor)
    }
    return nil
  }

  let isRgba = trimmed.count >= 10
    && bakeAsciiLower(buf[s]) == 0x72 && bakeAsciiLower(buf[s + 1]) == 0x67
    && bakeAsciiLower(buf[s + 2]) == 0x62 && bakeAsciiLower(buf[s + 3]) == 0x61
    && buf[s + 4] == 0x28 && buf[e - 1] == 0x29
  let isRgb = !isRgba && trimmed.count >= 9
    && bakeAsciiLower(buf[s]) == 0x72 && bakeAsciiLower(buf[s + 1]) == 0x67
    && bakeAsciiLower(buf[s + 2]) == 0x62 && buf[s + 3] == 0x28 && buf[e - 1] == 0x29
  if isRgb || isRgba {
    var idx = s + (isRgba ? 5 : 4)
    let innerEnd = e - 1
    guard let r = bakeParseNextFloat(buf, idx: &idx, end: innerEnd),
          let g = bakeParseNextFloat(buf, idx: &idx, end: innerEnd),
          let b = bakeParseNextFloat(buf, idx: &idx, end: innerEnd) else { return nil }
    var a = 1.0
    if idx < innerEnd {
      while idx < innerEnd && (bakeIsAsciiSpace(buf[idx]) || buf[idx] == 0x2C || buf[idx] == 0x2F) { idx += 1 }
      if idx < innerEnd, let parsedA = bakeParseNextFloat(buf, idx: &idx, end: innerEnd) {
        a = parsedA
      }
    }
    return .color(UIColor(red: CGFloat(r / 255.0), green: CGFloat(g / 255.0), blue: CGFloat(b / 255.0), alpha: CGFloat(a)).cgColor)
  }

  return nil
}

private func bakeBuildPolylinePath(
  _ buf: UnsafeBufferPointer<UInt8>,
  range: Range<Int>,
  sx: CGFloat,
  sy: CGFloat,
  ox: CGFloat,
  oy: CGFloat,
  closed: Bool
) -> CGPath? {
  var idx = range.lowerBound
  let end = range.upperBound
  guard let x0 = bakeParseNextFloat(buf, idx: &idx, end: end),
        let y0 = bakeParseNextFloat(buf, idx: &idx, end: end) else {
    return nil
  }
  let path = CGMutablePath()
  path.move(to: CGPoint(x: CGFloat(x0) * sx + ox, y: CGFloat(y0) * sy + oy))
  var count = 1
  while let x = bakeParseNextFloat(buf, idx: &idx, end: end),
        let y = bakeParseNextFloat(buf, idx: &idx, end: end)
  {
    path.addLine(to: CGPoint(x: CGFloat(x) * sx + ox, y: CGFloat(y) * sy + oy))
    count += 1
  }
  guard count >= 2 else { return nil }
  if closed {
    path.closeSubpath()
  }
  return path
}

@MainActor
final class BakeSvgView: UIView, BakeFramedView, BakePressableView {
  private static let cache: NSCache<NSString, UIImage> = {
    let c = NSCache<NSString, UIImage>()
    c.totalCostLimit = 8 * 1024 * 1024
    c.countLimit = 128
    return c
  }()
  private static let noActions: [String: CAAction] = [
    "path": NSNull(),
    "strokeColor": NSNull(),
    "fillColor": NSNull(),
    "lineWidth": NSNull(),
    "bounds": NSNull(),
    "position": NSNull(),
    "hidden": NSNull(),
  ]
  private let imageView = UIImageView()
  private var vectorLayer: CAShapeLayer?
  private var tapGesture: BakeNativeTapGesture?
  private(set) var svgXml: String = ""
  private var tintArgb: UInt32 = 0
  private var renderGeneration: UInt64 = 0

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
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
    if let vl = vectorLayer {
      vl.frame = bounds
    }
    if sizeChanged && !svgXml.isEmpty {
      rasterizeIfNeeded()
    }
  }

  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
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

  private func tryRenderFastVector() -> Bool {
    let bw = bounds.width
    let bh = bounds.height
    guard bw > 0, bh > 0 else { return false }

    let applyFromBuffer: (UnsafeBufferPointer<UInt8>) -> Bool = { buf in
      let n = buf.count
      guard n >= 20 else { return false }
      var i = 0
      while i < n && bakeIsAsciiSpace(buf[i]) { i += 1 }
      guard bakeBytesMatchAt(buf, at: i, end: n, "<svg"),
            i + 4 < n,
            bakeIsAsciiSpace(buf[i + 4]) || buf[i + 4] == 0x3E else {
        return false
      }
      let svgStart = i
      while i < n && buf[i] != 0x3E { i += 1 }
      guard i < n else { return false }
      if i > svgStart && buf[i - 1] == 0x2F { return false } // self-closing <svg/>
      let svgTagRange = svgStart..<(i + 1)
      i += 1

      // Reject complex SVG attributes on root <svg>
      if bakeBytesContain(buf, svgTagRange, "style=")
        || bakeBytesContain(buf, svgTagRange, "transform=")
        || bakeBytesContain(buf, svgTagRange, "filter=")
        || bakeBytesContain(buf, svgTagRange, "mask=")
        || bakeBytesContain(buf, svgTagRange, "opacity=")
        || bakeBytesContain(buf, svgTagRange, "url(")
      {
        return false
      }

      while i < n && bakeIsAsciiSpace(buf[i]) { i += 1 }
      let isPolyline = bakeBytesMatchAt(buf, at: i, end: n, "<polyline") && i + 9 < n && bakeIsAsciiSpace(buf[i + 9])
      let isPolygon = !isPolyline && bakeBytesMatchAt(buf, at: i, end: n, "<polygon") && i + 8 < n && bakeIsAsciiSpace(buf[i + 8])
      guard isPolyline || isPolygon else { return false }

      let shapeStart = i
      while i < n && buf[i] != 0x3E { i += 1 }
      guard i < n else { return false }
      let selfClosed = i > shapeStart && buf[i - 1] == 0x2F
      let shapeTagRange = shapeStart..<(i + 1)
      i += 1

      if bakeBytesContain(buf, shapeTagRange, "style=")
        || bakeBytesContain(buf, shapeTagRange, "transform=")
        || bakeBytesContain(buf, shapeTagRange, "filter=")
        || bakeBytesContain(buf, shapeTagRange, "mask=")
        || bakeBytesContain(buf, shapeTagRange, "opacity=")
        || bakeBytesContain(buf, shapeTagRange, "stroke-dasharray=")
        || bakeBytesContain(buf, shapeTagRange, "url(")
      {
        return false
      }

      while i < n && bakeIsAsciiSpace(buf[i]) { i += 1 }
      if !selfClosed {
        if isPolyline {
          guard bakeBytesMatchAt(buf, at: i, end: n, "</polyline>") else { return false }
          i += 11
        } else {
          guard bakeBytesMatchAt(buf, at: i, end: n, "</polygon>") else { return false }
          i += 10
        }
        while i < n && bakeIsAsciiSpace(buf[i]) { i += 1 }
      }
      guard bakeBytesMatchAt(buf, at: i, end: n, "</svg>") else { return false }
      i += 6
      while i < n && bakeIsAsciiSpace(buf[i]) { i += 1 }
      guard i == n else { return false }

      // Parse viewBox or width/height
      let vbX: Double
      let vbY: Double
      let vbW: Double
      let vbH: Double
      if let vbRange = bakeExtractXmlAttr(buf, in: svgTagRange, name: "viewBox") {
        var vi = vbRange.lowerBound
        guard let x = bakeParseNextFloat(buf, idx: &vi, end: vbRange.upperBound),
              let y = bakeParseNextFloat(buf, idx: &vi, end: vbRange.upperBound),
              let w = bakeParseNextFloat(buf, idx: &vi, end: vbRange.upperBound),
              let h = bakeParseNextFloat(buf, idx: &vi, end: vbRange.upperBound),
              w > 0, h > 0 else { return false }
        vbX = x
        vbY = y
        vbW = w
        vbH = h
      } else if let wRange = bakeExtractXmlAttr(buf, in: svgTagRange, name: "width"),
                let hRange = bakeExtractXmlAttr(buf, in: svgTagRange, name: "height")
      {
        var wi = wRange.lowerBound
        var hi = hRange.lowerBound
        guard let w = bakeParseNextFloat(buf, idx: &wi, end: wRange.upperBound),
              let h = bakeParseNextFloat(buf, idx: &hi, end: hRange.upperBound),
              w > 0, h > 0 else { return false }
        vbX = 0
        vbY = 0
        vbW = w
        vbH = h
      } else {
        return false
      }

      // Aspect ratio mapping
      let sx: CGFloat
      let sy: CGFloat
      let ox: CGFloat
      let oy: CGFloat
      let strokeScale: CGFloat
      if let parRange = bakeExtractXmlAttr(buf, in: svgTagRange, name: "preserveAspectRatio") {
        if bakeBytesEqual(buf, parRange, "none", caseInsensitive: true) {
          sx = bw / CGFloat(vbW)
          sy = bh / CGFloat(vbH)
          ox = -CGFloat(vbX) * sx
          oy = -CGFloat(vbY) * sy
          strokeScale = min(sx, sy)
        } else if bakeBytesEqual(buf, parRange, "xMidYMid meet", caseInsensitive: true) {
          let s = min(bw / CGFloat(vbW), bh / CGFloat(vbH))
          sx = s
          sy = s
          ox = (bw - CGFloat(vbW) * s) * 0.5 - CGFloat(vbX) * s
          oy = (bh - CGFloat(vbH) * s) * 0.5 - CGFloat(vbY) * s
          strokeScale = s
        } else {
          return false
        }
      } else {
        let s = min(bw / CGFloat(vbW), bh / CGFloat(vbH))
        sx = s
        sy = s
        ox = (bw - CGFloat(vbW) * s) * 0.5 - CGFloat(vbX) * s
        oy = (bh - CGFloat(vbH) * s) * 0.5 - CGFloat(vbY) * s
        strokeScale = s
      }

      guard let ptsRange = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "points"),
            let cgPath = bakeBuildPolylinePath(buf, range: ptsRange, sx: sx, sy: sy, ox: ox, oy: oy, closed: isPolygon)
      else {
        return false
      }

      // Stroke color (default: none)
      let strokeColor: CGColor?
      if let r = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "stroke")
        ?? bakeExtractXmlAttr(buf, in: svgTagRange, name: "stroke")
      {
        guard let parsed = bakeParseSvgFastColor(buf, range: r, tintArgb: self.tintArgb) else { return false }
        switch parsed {
        case .clear: strokeColor = nil
        case .color(let c): strokeColor = c
        }
      } else {
        strokeColor = nil
      }

      // Fill color (SVG default: black)
      let fillColor: CGColor?
      if let r = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "fill")
        ?? bakeExtractXmlAttr(buf, in: svgTagRange, name: "fill")
      {
        guard let parsed = bakeParseSvgFastColor(buf, range: r, tintArgb: self.tintArgb) else { return false }
        switch parsed {
        case .clear: fillColor = nil
        case .color(let c): fillColor = c
        }
      } else {
        fillColor = UIColor.black.cgColor
      }

      // Stroke width (default: 1.0)
      var strokeWidth: CGFloat = 1.0
      if let r = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "stroke-width")
        ?? bakeExtractXmlAttr(buf, in: svgTagRange, name: "stroke-width")
      {
        var si = r.lowerBound
        if let parsed = bakeParseNextFloat(buf, idx: &si, end: r.upperBound), parsed >= 0 {
          strokeWidth = CGFloat(parsed)
        } else {
          return false
        }
      }
      var nonScalingStroke = false
      if let ve = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "vector-effect"),
         bakeBytesEqual(buf, ve, "non-scaling-stroke", caseInsensitive: true)
      {
        nonScalingStroke = true
      }

      // Line cap & join
      var lineCap: CAShapeLayerLineCap = .butt
      if let r = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "stroke-linecap")
        ?? bakeExtractXmlAttr(buf, in: svgTagRange, name: "stroke-linecap")
      {
        if bakeBytesEqual(buf, r, "round", caseInsensitive: true) { lineCap = .round }
        else if bakeBytesEqual(buf, r, "square", caseInsensitive: true) { lineCap = .square }
      }
      var lineJoin: CAShapeLayerLineJoin = .miter
      if let r = bakeExtractXmlAttr(buf, in: shapeTagRange, name: "stroke-linejoin")
        ?? bakeExtractXmlAttr(buf, in: svgTagRange, name: "stroke-linejoin")
      {
        if bakeBytesEqual(buf, r, "round", caseInsensitive: true) { lineJoin = .round }
        else if bakeBytesEqual(buf, r, "bevel", caseInsensitive: true) { lineJoin = .bevel }
      }

      let vl = self.vectorLayer ?? {
        let s = CAShapeLayer()
        s.actions = Self.noActions
        s.contentsScale = max(1.0, self.window?.screen.scale ?? UIScreen.main.scale)
        self.layer.addSublayer(s)
        self.vectorLayer = s
        return s
      }()
      vl.contentsScale = max(1.0, self.window?.screen.scale ?? UIScreen.main.scale)
      vl.frame = self.bounds
      vl.path = cgPath
      vl.strokeColor = strokeColor
      vl.fillColor = fillColor
      vl.lineWidth = nonScalingStroke ? strokeWidth : (strokeWidth * strokeScale)
      vl.lineCap = lineCap
      vl.lineJoin = lineJoin
      vl.isHidden = false
      self.imageView.isHidden = true
      self.imageView.image = nil
      return true
    }

    if let result = svgXml.utf8.withContiguousStorageIfAvailable(applyFromBuffer) {
      return result
    }
    let bytes = Array(svgXml.utf8)
    return bytes.withUnsafeBufferPointer(applyFromBuffer)
  }

  private func rasterizeIfNeeded() {
    guard !svgXml.isEmpty, bounds.width > 0, bounds.height > 0 else {
      renderGeneration &+= 1
      imageView.image = nil
      vectorLayer?.isHidden = true
      vectorLayer?.path = nil
      return
    }
    if tryRenderFastVector() {
      renderGeneration &+= 1
      return
    }
    vectorLayer?.isHidden = true
    vectorLayer?.path = nil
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
    if let cg = decoded.image.cgImage {
      return cg.bytesPerRow * cg.height
    }
    let s = decoded.image.scale > 0 ? decoded.image.scale : 1.0
    return max(1, Int(decoded.image.size.width * s) * Int(decoded.image.size.height * s) * 4)
  }
  private let contentClipView = UIView()
  private let imageView = UIImageView()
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
  private var onLoadListener: (@MainActor () -> Void)?
  private var onErrorListener: (@MainActor (String) -> Void)?
  private var lastImageLayoutSize: CGSize = CGSize(width: -1, height: -1)
  var bundleDirectory: URL?
  var onNaturalSize: (@MainActor (CGFloat, CGFloat) -> Void)?
  private(set) var sourceUri: String = ""

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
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

  func setLoadHandlers(onLoad: (@MainActor () -> Void)?, onError: (@MainActor (String) -> Void)?) {
    onLoadListener = onLoad
    onErrorListener = onError
    if (onLoad != nil || onError != nil), loadState != 0, !sourceUri.isEmpty, notifiedSource != sourceUri {
      scheduleLoadNotification(expectedSrc: sourceUri)
    }
  }

  private func scheduleLoadNotification(expectedSrc: String) {
    guard !expectedSrc.isEmpty else { return }
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.sourceUri == expectedSrc, self.notifiedSource != expectedSrc else { return }
        if self.loadState == 1, let cb = self.onLoadListener {
          self.notifiedSource = expectedSrc
          cb()
        } else if self.loadState == 2, let cb = self.onErrorListener {
          self.notifiedSource = expectedSrc
          cb(self.lastErrorMessage)
        }
      }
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
    applyCommonVisual(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    let tl = CGFloat(visual.radius_tl)
    let tr = CGFloat(visual.radius_tr)
    let br = CGFloat(visual.radius_br)
    let bl = CGFloat(visual.radius_bl)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    bakeSyncShapeBorder(
      on: self,
      visual: visual,
      uniformRadius: uniformRadius,
      tl: tl,
      tr: tr,
      br: br,
      bl: bl,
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
    let bw = bounds.width
    let bh = bounds.height
    let il = CGFloat(currentSpec.inset_left).clamped(to: 0...max(0, bw))
    let it = CGFloat(currentSpec.inset_top).clamped(to: 0...max(0, bh))
    let ir = CGFloat(currentSpec.inset_right).clamped(to: 0...max(0, bw - il))
    let ib = CGFloat(currentSpec.inset_bottom).clamped(to: 0...max(0, bh - it))
    let cw = max(0, bw - il - ir)
    let ch = max(0, bh - it - ib)

    let visual = lastVisual
    let tl = CGFloat(visual?.radius_tl ?? 0)
    let tr = CGFloat(visual?.radius_tr ?? 0)
    let br = CGFloat(visual?.radius_br ?? 0)
    let bl = CGFloat(visual?.radius_bl ?? 0)
    let uniformRadius = abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
    let outerClamped = bakeClampedRadius(lastCornerRadius, bounds: bounds)
    if uniformRadius {
      layer.cornerRadius = outerClamped
      layer.cornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular
    }
    if let visual {
      bakeLayoutShapeBorder(
        in: bounds,
        visual: visual,
        uniformRadius: uniformRadius,
        tl: tl,
        tr: tr,
        br: br,
        bl: bl,
        cornerMaskLayer: cornerMaskLayer,
        borderOverlayLayer: borderOverlayLayer
      )
    }

    let maxInset = max(max(il, it), max(ir, ib))
    contentClipView.frame = CGRect(x: il, y: it, width: cw, height: ch)
    contentClipView.layer.cornerRadius = max(0, outerClamped - maxInset)
    contentClipView.layer.cornerCurve = ((visual?.border_curve ?? 0) & 0x01) == 1 ? .continuous : .circular

    guard let decoded = currentDecoded,
          cw > 0,
          ch > 0,
          decoded.naturalSize.width > 0,
          decoded.naturalSize.height > 0 else {
      imageView.frame = contentClipView.bounds
      return
    }

    let natW = decoded.naturalSize.width
    let natH = decoded.naturalSize.height
    let fitMode = currentSpec.object_fit & 0x7F
    let drawSize: CGSize = switch fitMode {
    case 1: // contain
      {
        let s = min(cw / natW, ch / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    case 2: // fill
      CGSize(width: cw, height: ch)
    case 3: // none
      CGSize(width: natW, height: natH)
    case 4: // scale-down
      {
        let s = min(1.0, min(cw / natW, ch / natH))
        return CGSize(width: natW * s, height: natH * s)
      }()
    default: // cover (0)
      {
        let s = max(cw / natW, ch / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    }

    let dx = (cw - drawSize.width) * CGFloat(currentSpec.pos_x_pct) + CGFloat(currentSpec.pos_x_px)
    let dy = (ch - drawSize.height) * CGFloat(currentSpec.pos_y_pct) + CGFloat(currentSpec.pos_y_px)
    imageView.frame = CGRect(x: dx, y: dy, width: drawSize.width, height: drawSize.height)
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

  func applySource(_ src: String, objectFit: UInt8) {
    applySource(
      src,
      spec: bake_image_spec(
        object_fit: objectFit,
        pos_x_pct: 0.5,
        pos_x_px: 0,
        pos_y_pct: 0.5,
        pos_y_px: 0,
        inset_top: 0,
        inset_right: 0,
        inset_bottom: 0,
        inset_left: 0
      )
    )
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
      currentDecoded = nil
      imageView.image = nil
      lastNaturalSize = .zero
      layoutImageContent()
      return
    }

    let scale = max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    let cacheKeyStr = "\(bundleDirectory?.path ?? "")|\(src)"
    let cacheKey = cacheKeyStr as NSString
    if let cached = Self.cache.object(forKey: cacheKey) {
      currentDecoded = cached
      imageView.image = cached.image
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
      currentDecoded = nil
      imageView.image = nil
      let expectedSrc = src
      let gen = decodeGeneration
      let task = URLSession.shared.dataTask(with: url) { [weak self] data, _, error in
        let decoded = data.flatMap { bakeDecodeNetworkImageOffMain($0, scale: scale) }
        let errMsg = error?.localizedDescription ?? "decode failed: \(expectedSrc)"
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            if let decoded {
              Self.cache.setObject(decoded, forKey: cacheKeyStr as NSString, cost: Self.imageCost(decoded))
            }
            guard let self, self.decodeGeneration == gen, self.sourceUri == expectedSrc else { return }
            if let decoded {
              self.currentDecoded = decoded
              self.imageView.image = decoded.image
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
              self.currentDecoded = decoded
              self.imageView.image = decoded.image
              self.layoutImageContent()
              if self.bounds.width <= 1 || self.bounds.height <= 1 {
                self.notifyNaturalSize(of: decoded)
              }
              self.loadState = 1
            } else {
              self.currentDecoded = nil
              self.imageView.image = nil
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
      currentDecoded = decoded
      imageView.image = decoded.image
      layoutImageContent()
      if bounds.width <= 1 || bounds.height <= 1 {
        notifyNaturalSize(of: decoded)
      }
      loadState = 1
    } else {
      currentDecoded = nil
      imageView.image = nil
      layoutImageContent()
      loadState = 2
      lastErrorMessage = "missing image: \(src)"
    }
    scheduleLoadNotification(expectedSrc: src)
  }
}

private extension Comparable {
  func clamped(to limits: ClosedRange<Self>) -> Self {
    min(max(self, limits.lowerBound), limits.upperBound)
  }
}

/// A text field's content-box insets from set_text's meta.
func bakeTextMetaInsets(_ meta: bake_text_meta) -> UIEdgeInsets {
  UIEdgeInsets(
    top: CGFloat(meta.inset_top),
    left: CGFloat(meta.inset_left),
    bottom: CGFloat(meta.inset_bottom),
    right: CGFloat(meta.inset_right)
  )
}

/// A text field's `text-align` (and `direction` for the start side).
func bakeFieldAlignment(_ meta: bake_text_meta) -> NSTextAlignment {
  switch meta.text_align {
  case 1: .center
  case 2: .right
  case 3: .justified
  default: meta.direction == 1 ? .right : .natural
  }
}

// MARK: - BakeTextInput

@MainActor
final class BakeTextInput: UITextField, UITextFieldDelegate, BakeFramedView {
  let textEditing = BakeTextEditing()
  private var onChangeHandler: (@MainActor (String) -> Void)?
  private var onFocusHandler: (@MainActor () -> Void)?
  private var onBlurHandler: (@MainActor () -> Void)?
  private var onSubmitHandler: (@MainActor (String) -> Void)?
  private var valueAtFocus: String = ""
  private var isReadOnly: Bool = false
  private var maxLength: Int?
  private var lastCornerRadius: CGFloat = 0
  private var explicitA11yLabel: String?
  private var suppressTextChange: Bool = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    delegate = self
    borderStyle = .none
    backgroundColor = .clear
    returnKeyType = .done
    addAction(UIAction { [weak self] _ in
      guard let self, !self.suppressTextChange else { return }
      self.textEditing.didChange(self, value: self.text ?? "")
    }, for: .editingChanged)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyA11yLabel(_ label: String?) {
    explicitA11yLabel = (label?.isEmpty == false) ? label : nil
    accessibilityLabel = explicitA11yLabel ?? placeholder
  }

  /// The field's content box: its text, placeholder and caret are laid out there, after the
  /// border and the padding, as Chromium draws them.
  private var contentInsets = UIEdgeInsets.zero

  /// The field's text style and content-box insets from the core (set_text's meta).
  func applyTextStyle(_ meta: bake_text_meta) {
    font = bakeFont(size: CGFloat(meta.font_size), weight: meta.weight, italic: meta.italic != 0)
    textColor = bakeColor(meta.argb)
    // Transparent fields can delegate the visible caret to custom input slots.
    tintColor = meta.argb >> 24 == 0 ? .clear : nil
    textAlignment = bakeFieldAlignment(meta)
    let insets = bakeTextMetaInsets(meta)
    if insets != contentInsets {
      contentInsets = insets
      setNeedsLayout()
    }
  }

  override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }
  override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }
  override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.inset(by: contentInsets) }

  private func applyProgrammaticText(_ value: String) {
    guard markedTextRange == nil, (text ?? "") != value else { return }
    suppressTextChange = true
    text = value
    suppressTextChange = false
    textEditing.reset(value: value)
  }

  func applyControl(value: String, disabled: Bool, placeholderText: String? = nil, secure: Bool? = nil) {
    isEnabled = !disabled
    if let placeholderText {
      placeholder = placeholderText
      if explicitA11yLabel == nil { accessibilityLabel = placeholderText }
    }
    if let secure {
      isSecureTextEntry = secure
    }
    applyProgrammaticText(value)
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if let ph = obj["placeholder"] as? String {
      placeholder = ph
      if explicitA11yLabel == nil { accessibilityLabel = ph }
    }
    if let val = obj["value"] as? String {
      applyProgrammaticText(val)
    }
    if let ro = obj["readOnly"] as? Bool {
      isReadOnly = ro
    }
    if let ml = obj["maxLength"] as? Int {
      maxLength = ml > 0 ? ml : nil
    } else if let ml = obj["maxLength"] as? Double {
      maxLength = ml > 0 ? Int(ml) : nil
    }
    BakeInputTraits(object: obj).apply(to: self, defaultReturnKey: .done)
  }

  func setHandlers(
    onChange: (@MainActor (String) -> Void)?,
    onFocus: (@MainActor () -> Void)?,
    onBlur: (@MainActor () -> Void)?,
    onSubmit: (@MainActor (String) -> Void)?
  ) {
    onChangeHandler = onChange
    onFocusHandler = onFocus
    onBlurHandler = onBlur
    onSubmitHandler = onSubmit
  }

  override func insertText(_ text: String) {
    if isReadOnly { return }
    if text == "\n" {
      _ = handleReturnKey()
      return
    }
    textEditing.run(.insertText, text, composing: markedTextRange != nil) {
      super.insertText(text)
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func deleteBackward() {
    if isReadOnly { return }
    // Safari reports the key, but no beforeinput when there is no text to delete.
    textEditing.run(.deleteBackward, "", composing: markedTextRange != nil, beforeInput: hasText) {
      super.deleteBackward()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    if isReadOnly { return }
    textEditing.run(.none, markedText ?? "", composing: true) {
      super.setMarkedText(markedText, selectedRange: selectedRange)
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func unmarkText() {
    let wasMarked = markedTextRange != nil
    let committed = markedTextRange.flatMap { text(in: $0) }
    super.unmarkText()
    if wasMarked {
      textEditing.didUnmark(self, value: self.text ?? "", committed: committed)
    }
  }

  func textField(
    _ textField: UITextField,
    shouldChangeCharactersIn range: NSRange,
    replacementString string: String
  ) -> Bool {
    if isReadOnly { return false }
    if suppressTextChange { return true }
    let currentStr = textField.text ?? ""
    if let maxLength, markedTextRange == nil,
       currentStr.utf16.count - range.length + string.utf16.count > maxLength
    {
      return false
    }
    let nsCurrent = currentStr as NSString
    let safeLoc = min(range.location, nsCurrent.length)
    let safeLen = min(range.length, max(0, nsCurrent.length - safeLoc))
    let removed = nsCurrent.substring(with: NSRange(location: safeLoc, length: safeLen))
    return textEditing.shouldChange(
      string.isEmpty ? .deleteBackward : .insertText,
      data: string,
      composing: markedTextRange != nil,
      changesText: removed != string
    )
  }

  func textFieldDidBeginEditing(_ textField: UITextField) {
    let current = textField.text ?? ""
    valueAtFocus = current
    textEditing.reset(value: current)
    onFocusHandler?()
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    let current = textField.text ?? ""
    if current != valueAtFocus {
      valueAtFocus = current
      onChangeHandler?(current)
    }
    onBlurHandler?()
  }

  private var lastReturnTime: CFTimeInterval = 0

  private func handleReturnKey() -> Bool {
    let now = CACurrentMediaTime()
    guard now - lastReturnTime > 0.05 else { return false }
    lastReturnTime = now
    var allowed = false
    textEditing.run(.submit, "", composing: markedTextRange != nil, beforeInput: false) {
      allowed = true
      let current = text ?? ""
      onSubmitHandler?(current)
      if current != valueAtFocus {
        valueAtFocus = current
        onChangeHandler?(current)
      }
      resignFirstResponder()
    }
    return allowed
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if markedTextRange == nil {
      for press in presses {
        if let key = press.key,
           key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter {
          _ = handleReturnKey()
          return
        }
      }
    }
    super.pressesBegan(presses, with: event)
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    handleReturnKey()
  }
}

// MARK: - BakeTextArea

@MainActor
final class BakeTextArea: UITextView, UITextViewDelegate, BakeFramedView {
  let textEditing = BakeTextEditing()
  private var onChangeHandler: (@MainActor (String) -> Void)?
  private var onFocusHandler: (@MainActor () -> Void)?
  private var onBlurHandler: (@MainActor () -> Void)?
  private let placeholderLabel = UILabel()
  private var valueAtFocus: String = ""
  private var isReadOnly: Bool = false
  private var maxLength: Int?
  private var lastCornerRadius: CGFloat = 0
  private var explicitA11yLabel: String?
  private var suppressTextChange: Bool = false

  override init(frame: CGRect, textContainer: NSTextContainer?) {
    super.init(frame: frame, textContainer: textContainer)
    delegate = self
    backgroundColor = .clear
    font = UIFont.systemFont(ofSize: 15)

    placeholderLabel.textColor = .placeholderText
    placeholderLabel.font = font
    placeholderLabel.numberOfLines = 0
    placeholderLabel.isUserInteractionEnabled = false
    placeholderLabel.isHidden = true
    addSubview(placeholderLabel)
  }

  convenience init() {
    self.init(frame: .zero, textContainer: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
    bakePlaceBoxDecorations(of: self)  // fixed while the text scrolls
    let inset = textContainerInset
    let pad = textContainer.lineFragmentPadding
    let w = max(0, bounds.width - inset.left - inset.right - pad * 2)
    let sz = placeholderLabel.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude))
    placeholderLabel.frame = CGRect(x: inset.left + pad, y: inset.top, width: w, height: sz.height)
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
    lastCornerRadius = CGFloat(max(visual.radius_tl, max(visual.radius_tr, max(visual.radius_br, visual.radius_bl))))
    layer.cornerRadius = bakeClampedRadius(lastCornerRadius, bounds: bounds)
  }

  func applyA11yLabel(_ label: String?) {
    explicitA11yLabel = (label?.isEmpty == false) ? label : nil
    accessibilityLabel = explicitA11yLabel ?? placeholderLabel.text
  }

  /// The field's text style and content-box insets from the core (set_text's meta): the text,
  /// placeholder and caret start at the content box's edge, as Chromium's do.
  func applyTextStyle(_ meta: bake_text_meta) {
    let f = bakeFont(size: CGFloat(meta.font_size), weight: meta.weight, italic: meta.italic != 0)
    font = f
    placeholderLabel.font = f
    textColor = bakeColor(meta.argb)
    // Transparent fields can delegate the visible caret to custom input slots.
    tintColor = meta.argb >> 24 == 0 ? .clear : nil
    textAlignment = bakeFieldAlignment(meta)
    placeholderLabel.textAlignment = textAlignment
    textContainer.lineFragmentPadding = 0
    let insets = bakeTextMetaInsets(meta)
    if insets != textContainerInset {
      textContainerInset = insets
      setNeedsLayout()
    }
  }

  private func syncPlaceholderVisibility() {
    let hasPlaceholder = !(placeholderLabel.text ?? "").isEmpty
    placeholderLabel.isHidden = !hasPlaceholder || !(text ?? "").isEmpty
  }

  private func applyProgrammaticText(_ value: String) {
    guard markedTextRange == nil, (text ?? "") != value else { return }
    suppressTextChange = true
    text = value
    suppressTextChange = false
    textEditing.reset(value: value)
    syncPlaceholderVisibility()
  }

  func applyControl(value: String, disabled: Bool) {
    isEditable = !disabled && !isReadOnly
    isSelectable = !disabled
    applyProgrammaticText(value)
    syncPlaceholderVisibility()
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if let ph = obj["placeholder"] as? String {
      placeholderLabel.text = ph
      if explicitA11yLabel == nil { accessibilityLabel = ph }
      syncPlaceholderVisibility()
      setNeedsLayout()
    }
    if let val = obj["value"] as? String {
      applyProgrammaticText(val)
    }
    if let ro = obj["readOnly"] as? Bool {
      isReadOnly = ro
      if ro { isEditable = false }
    }
    if let ml = obj["maxLength"] as? Int {
      maxLength = ml > 0 ? ml : nil
    } else if let ml = obj["maxLength"] as? Double {
      maxLength = ml > 0 ? Int(ml) : nil
    }
    BakeInputTraits(object: obj).apply(to: self, defaultReturnKey: .default)
  }

  func setHandlers(
    onChange: (@MainActor (String) -> Void)?,
    onFocus: (@MainActor () -> Void)?,
    onBlur: (@MainActor () -> Void)?
  ) {
    onChangeHandler = onChange
    onFocusHandler = onFocus
    onBlurHandler = onBlur
  }

  override func insertText(_ text: String) {
    if isReadOnly { return }
    textEditing.run(text == "\n" ? .lineBreak : .insertText, text, composing: markedTextRange != nil) {
      super.insertText(text)
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func deleteBackward() {
    if isReadOnly { return }
    // Safari reports the key, but no beforeinput when there is no text to delete.
    textEditing.run(.deleteBackward, "", composing: markedTextRange != nil, beforeInput: hasText) {
      super.deleteBackward()
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    if isReadOnly { return }
    textEditing.run(.none, markedText ?? "", composing: true) {
      super.setMarkedText(markedText, selectedRange: selectedRange)
      syncPlaceholderVisibility()
      textEditing.didChange(self, value: self.text ?? "")
    }
  }

  override func unmarkText() {
    let wasMarked = markedTextRange != nil
    let committed = markedTextRange.flatMap { text(in: $0) }
    super.unmarkText()
    if wasMarked {
      textEditing.didUnmark(self, value: self.text ?? "", committed: committed)
    }
  }

  func textView(
    _ textView: UITextView,
    shouldChangeTextIn range: NSRange,
    replacementText replacement: String
  ) -> Bool {
    if isReadOnly { return false }
    if suppressTextChange { return true }
    let currentStr = textView.text ?? ""
    if let maxLength, markedTextRange == nil,
       currentStr.utf16.count - range.length + replacement.utf16.count > maxLength
    {
      return false
    }
    let kind: BakeTextEditKind = replacement.isEmpty ? .deleteBackward : (replacement == "\n" ? .lineBreak : .insertText)
    let nsCurrent = currentStr as NSString
    let safeLoc = min(range.location, nsCurrent.length)
    let safeLen = min(range.length, max(0, nsCurrent.length - safeLoc))
    let removed = nsCurrent.substring(with: NSRange(location: safeLoc, length: safeLen))
    return textEditing.shouldChange(
      kind,
      data: replacement,
      composing: markedTextRange != nil,
      changesText: removed != replacement
    )
  }

  func textViewDidChange(_ textView: UITextView) {
    syncPlaceholderVisibility()
    if !suppressTextChange {
      textEditing.didChange(textView, value: textView.text ?? "")
    }
  }

  func textViewDidBeginEditing(_ textView: UITextView) {
    let current = textView.text ?? ""
    valueAtFocus = current
    textEditing.reset(value: current)
    onFocusHandler?()
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    let val = textView.text ?? ""
    if val != valueAtFocus {
      valueAtFocus = val
      onChangeHandler?(val)
    }
    onBlurHandler?()
  }
}

// MARK: - BakeControlContainer (Switch/Checkbox/Radio, Slider, Select/Picker, Spinner, Progress/Meter)

@MainActor
final class BakeControlContainer: UIView, BakeFramedView {
  private enum ActiveKind: Equatable {
    case toggle
    case checkbox
    case radio
    case slider
    case select
    case spinner
    case progress
  }

  private struct SelectOption {
    let value: String
    let label: String
  }

  private var activeKind: ActiveKind = .toggle
  private var switchControl: UISwitch?
  private var checkButton: UIButton?
  private var radioButton: UIButton?
  private var radioDotView: UIView?
  private var radioTapGesture: BakeNativeTapGesture?
  private var sliderControl: UISlider?
  private var selectButton: UIButton?
  /// A select whose box is the author's (`appearance: none` or author paint) shows the label the
  /// core sends as text over the author's box; the menu button stays, drawing nothing, for the
  /// picker on tap. `nil` for any other control.
  private(set) var authorLabel: BakeText?
  private var spinnerControl: UIActivityIndicatorView?
  private var progressControl: UIProgressView?

  private var isChecked: Bool = false
  private var sliderMin: Double = 0
  private var sliderMax: Double = 1
  private var sliderStep: Double = 0
  private var hasExplicitSliderRange: Bool = false
  private var selectOptions: [SelectOption] = []
  private var selectedValue: String = ""
  private var isDisabled: Bool = false

  private var a11yIdentifier: String?
  private var a11yLabel: String?
  private var a11yTraits: UIAccessibilityTraits?
  private var a11yValue: String?
  private var a11yIsCustomTraitRole: Bool = false

  private var onToggleChange: (@MainActor (Bool) -> Void)?
  private var onSliderInput: (@MainActor (Double) -> Void)?
  private var onSliderChange: (@MainActor (Double) -> Void)?
  private var onSelectChange: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    ensureControl(kind: .toggle)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutActiveControl()
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layoutActiveControl()
  }

  /// The control's box (background, border, radius, shadow) behind the platform control, for
  /// every kind: the core leaves the background out where Chromium paints none (bake-core
  /// `paints_background`: a checkbox, radio, switch or slider with `appearance: auto`, a
  /// progress bar), as on Android (BakeControlView) and the GPUI host.
  func applyVisual(_ visual: bake_applied_visual) {
    applyCommonVisual(self, visual)
  }

  func applyA11y(
    identifier: String?,
    label: String?,
    traits: UIAccessibilityTraits,
    value: String?,
    overrideNativeTraits: Bool
  ) {
    a11yIdentifier = identifier
    a11yLabel = label
    a11yTraits = traits
    a11yValue = value
    a11yIsCustomTraitRole = overrideNativeTraits
    syncControlA11y()
  }

  private func syncControlA11y() {
    if activeKind == .radio {
      isAccessibilityElement = true
      if let sub = activeSubview() {
        sub.isAccessibilityElement = false
      }
      accessibilityIdentifier = a11yIdentifier
      accessibilityLabel = a11yLabel
      var traits = a11yTraits ?? (isChecked ? [.selected] : [])
      traits.remove(.button)
      accessibilityTraits = traits
      accessibilityValue = a11yValue ?? (isChecked ? "radio button, checked" : "radio button, unchecked")
      return
    }
    isAccessibilityElement = false
    accessibilityIdentifier = nil
    accessibilityLabel = nil
    accessibilityTraits = []
    accessibilityValue = nil
    guard let sub = activeSubview() else { return }
    sub.isAccessibilityElement = true
    sub.accessibilityIdentifier = a11yIdentifier
    if let lbl = a11yLabel, !lbl.isEmpty {
      sub.accessibilityLabel = lbl
    }
    if activeKind == .checkbox || a11yIsCustomTraitRole {
      if let t = a11yTraits {
        sub.accessibilityTraits = t
      }
      if let v = a11yValue {
        sub.accessibilityValue = v
      }
    }
  }

  private var lastRadioActivateTime: CFTimeInterval = 0

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    if activeKind == .radio || activeKind == .checkbox {
      return bounds.insetBy(dx: -8, dy: -8).contains(point)
    }
    return super.point(inside: point, with: event)
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    if activeKind == .radio && !isDisabled, let touch = touches.first {
      let pt = touch.location(in: self)
      if bounds.insetBy(dx: -12, dy: -12).contains(pt) {
        activateRadio(forceNotify: true)
        return
      }
    }
    super.touchesEnded(touches, with: event)
  }

  private func activateRadio(forceNotify: Bool = false) {
    guard !isDisabled else { return }
    let now = CACurrentMediaTime()
    if now - lastRadioActivateTime < 0.05 { return }
    lastRadioActivateTime = now
    let changed = !isChecked
    if changed {
      isChecked = true
      updateRadioAppearance()
      if var t = a11yTraits {
        t.insert(.selected)
        t.remove(.button)
        a11yTraits = t
      }
      if a11yValue == "radio button, unchecked" {
        a11yValue = "radio button, checked"
      }
      syncControlA11y()
    }
    if changed || forceNotify {
      onToggleChange?(true)
    }
  }

  override func accessibilityActivate() -> Bool {
    if activeKind == .radio && !isDisabled {
      activateRadio(forceNotify: true)
      return true
    }
    return super.accessibilityActivate()
  }

  func setControlHandlers(
    onToggle: (@MainActor (Bool) -> Void)?,
    onSliderInput: (@MainActor (Double) -> Void)?,
    onSliderChange: (@MainActor (Double) -> Void)?,
    onSelect: (@MainActor (String) -> Void)?
  ) {
    self.onToggleChange = onToggle
    self.onSliderInput = onSliderInput
    self.onSliderChange = onSliderChange
    self.onSelectChange = onSelect
  }

  private static func jsonDouble(_ raw: Any?) -> Double? {
    if let d = raw as? Double { return d.isFinite ? d : nil }
    if let i = raw as? Int { return Double(i) }
    if let s = raw as? String, let d = Double(s) { return d.isFinite ? d : nil }
    return nil
  }

  private func snappedSliderValue(_ raw: Float) -> Double {
    let d = Double(raw)
    guard sliderStep > 0 else { return d }
    let steps = ((d - sliderMin) / sliderStep).rounded()
    let snapped = sliderMin + steps * sliderStep
    return min(sliderMax, max(sliderMin, snapped))
  }

  private func updateCheckboxAppearance() {
    guard let btn = checkButton else { return }
    btn.isEnabled = !isDisabled
    btn.alpha = isDisabled ? 0.45 : 1.0
    if isChecked {
      btn.backgroundColor = .systemBlue
      btn.layer.borderColor = UIColor.systemBlue.cgColor
      btn.layer.borderWidth = 0
      let img = UIImage(
        systemName: "checkmark",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold)
      )?.withRenderingMode(.alwaysTemplate)
      btn.setImage(img, for: .normal)
      btn.tintColor = .white
    } else {
      btn.backgroundColor = .clear
      btn.layer.borderColor = UIColor.secondaryLabel.cgColor
      btn.layer.borderWidth = 1.5
      btn.setImage(nil, for: .normal)
    }
  }

  private func updateRadioAppearance() {
    guard let btn = radioButton, let dot = radioDotView else { return }
    btn.isEnabled = !isDisabled
    btn.alpha = isDisabled ? 0.45 : 1.0
    if isChecked {
      btn.layer.borderColor = UIColor.systemBlue.cgColor
      btn.layer.borderWidth = 2.0
      dot.backgroundColor = .systemBlue
      dot.isHidden = false
    } else {
      btn.layer.borderColor = UIColor.secondaryLabel.cgColor
      btn.layer.borderWidth = 1.5
      dot.isHidden = true
    }
  }

  /// ControlKind codes from `bake-core/src/controls.rs`:
  /// 1=Toggle, 2=Checkbox, 3=Slider, 4=Select, 5=Progress, 6=Spinner, 7=Meter, 12=Radio
  func applyControl(kind: UInt8, value: String, checked: Bool, disabled: Bool, numericValue: Double) {
    isDisabled = disabled
    let mapped: ActiveKind = switch kind {
    case 2: .checkbox
    case 3: .slider
    case 4: .select
    case 5, 7: .progress
    case 6: .spinner
    case 12: .radio
    default: .toggle
    }
    ensureControl(kind: mapped)

    switch mapped {
    case .toggle:
      guard let sw = switchControl else { return }
      sw.isEnabled = !disabled
      if sw.isOn != checked { sw.setOn(checked, animated: false) }
    case .checkbox:
      isChecked = checked
      updateCheckboxAppearance()
    case .radio:
      isChecked = checked
      updateRadioAppearance()
      syncControlA11y()
    case .slider:
      guard let sl = sliderControl else { return }
      sl.isEnabled = !disabled
      if hasExplicitSliderRange {
        sl.minimumValue = Float(sliderMin)
        sl.maximumValue = Float(max(sliderMin, sliderMax))
      }
      let v = Float(numericValue.isFinite ? numericValue : (Double(value) ?? sliderMin))
      if !hasExplicitSliderRange {
        if v > sl.maximumValue {
          sl.maximumValue = v <= 100 ? 100 : v
          sliderMax = Double(sl.maximumValue)
        }
        if v < sl.minimumValue {
          sl.minimumValue = v
          sliderMin = Double(sl.minimumValue)
        }
      }
      if !sl.isTracking && abs(sl.value - v) > 0.0001 {
        sl.value = v
      }
    case .select:
      selectedValue = value
      selectButton?.isEnabled = !disabled
      rebuildSelectMenu()
    case .spinner:
      if disabled {
        spinnerControl?.stopAnimating()
      } else {
        spinnerControl?.startAnimating()
      }
    case .progress:
      guard let pv = progressControl else { return }
      let raw = numericValue.isFinite ? numericValue : (Double(value) ?? 0)
      let normalized = raw > 1.0 ? Float(raw / 100.0) : Float(raw)
      pv.progress = max(0, min(1, normalized))
    }
    layoutActiveControl()
    syncControlA11y()
  }

  func applyPayload(_ json: String, authorAppearance: Bool = false) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    // Select / Picker payload: { options: [{value, label} | string], value: "..." }
    if let rawOptions = obj["options"] as? [Any] {
      ensureControl(kind: .select)
      setAuthorAppearance(authorAppearance)
      selectOptions = rawOptions.compactMap { item -> SelectOption? in
        if let dict = item as? [String: Any] {
          let val = (dict["value"] as? String) ?? (dict["id"] as? String) ?? (dict["label"] as? String) ?? ""
          let lbl = (dict["label"] as? String) ?? (dict["title"] as? String) ?? val
          return SelectOption(value: val, label: lbl)
        }
        if let s = item as? String {
          return SelectOption(value: s, label: s)
        }
        return nil
      }
      if let v = obj["value"] as? String {
        selectedValue = v
      } else if selectedValue.isEmpty, let first = selectOptions.first {
        selectedValue = first.value
      }
      rebuildSelectMenu()
    }

    // Slider range payload: { min, max, step, value }
    let parsedMin = Self.jsonDouble(obj["min"])
    let parsedMax = Self.jsonDouble(obj["max"])
    let parsedStep = Self.jsonDouble(obj["step"])
    let parsedVal = Self.jsonDouble(obj["value"])
    if parsedMin != nil || parsedMax != nil || parsedStep != nil {
      if let minV = parsedMin { sliderMin = minV }
      if let maxV = parsedMax { sliderMax = maxV }
      if let stepV = parsedStep { sliderStep = max(0, stepV) }
      hasExplicitSliderRange = true
    }
    if let sl = sliderControl {
      if let minV = parsedMin { sl.minimumValue = Float(minV) }
      if let maxV = parsedMax { sl.maximumValue = Float(max(sliderMin, maxV)) }
      if let val = parsedVal, !sl.isTracking {
        sl.value = Float(val)
      }
    }
  }

  private func ensureControl(kind: ActiveKind) {
    if activeKind == kind && activeSubview() != nil { return }
    activeSubview()?.removeFromSuperview()
    if let tap = radioTapGesture {
      removeGestureRecognizer(tap)
      radioTapGesture = nil
    }
    authorLabel?.removeFromSuperview()
    authorLabel = nil
    switchControl = nil
    checkButton = nil
    radioButton = nil
    radioDotView = nil
    sliderControl = nil
    selectButton = nil
    spinnerControl = nil
    progressControl = nil
    activeKind = kind

    switch kind {
    case .toggle:
      let sw = UISwitch()
      sw.addAction(UIAction { [weak self] _ in
        guard let self, let s = self.switchControl else { return }
        self.onToggleChange?(s.isOn)
      }, for: .valueChanged)
      addSubview(sw)
      switchControl = sw

    case .checkbox:
      let btn = UIButton(type: .custom)
      btn.layer.cornerRadius = 5
      btn.layer.cornerCurve = .continuous
      btn.clipsToBounds = true
      btn.addAction(UIAction { [weak self] _ in
        guard let self, !self.isDisabled else { return }
        self.isChecked.toggle()
        self.updateCheckboxAppearance()
        self.onToggleChange?(self.isChecked)
      }, for: .touchUpInside)
      addSubview(btn)
      checkButton = btn
      updateCheckboxAppearance()

    case .radio:
      let btn = UIButton(type: .custom)
      btn.backgroundColor = .clear
      btn.isAccessibilityElement = false
      btn.isUserInteractionEnabled = false
      let dot = UIView()
      dot.isUserInteractionEnabled = false
      dot.isHidden = true
      btn.addSubview(dot)
      addSubview(btn)
      let tap = BakeNativeTapGesture { [weak self] _ in
        self?.activateRadio(forceNotify: true)
      }
      addGestureRecognizer(tap)
      radioTapGesture = tap
      radioButton = btn
      radioDotView = dot
      updateRadioAppearance()

    case .slider:
      let sl = UISlider()
      sl.minimumValue = Float(sliderMin)
      sl.maximumValue = Float(max(sliderMin, sliderMax))
      sl.addAction(UIAction { [weak self] _ in
        guard let self, let s = self.sliderControl else { return }
        let snapped = self.snappedSliderValue(s.value)
        if self.sliderStep > 0 && abs(Double(s.value) - snapped) > 0.0001 {
          s.value = Float(snapped)
        }
        self.onSliderInput?(snapped)
      }, for: .valueChanged)
      let commitAction = UIAction { [weak self] _ in
        guard let self, let s = self.sliderControl else { return }
        let snapped = self.snappedSliderValue(s.value)
        if self.sliderStep > 0 && abs(Double(s.value) - snapped) > 0.0001 {
          s.value = Float(snapped)
        }
        self.onSliderChange?(snapped)
      }
      sl.addAction(commitAction, for: .touchUpInside)
      sl.addAction(commitAction, for: .touchUpOutside)
      sl.addAction(commitAction, for: .touchCancel)
      addSubview(sl)
      sliderControl = sl

    case .select:
      let btn = UIButton(type: .system)
      btn.configuration = Self.platformSelectConfiguration()
      btn.showsMenuAsPrimaryAction = true
      btn.changesSelectionAsPrimaryAction = false
      addSubview(btn)
      selectButton = btn
      rebuildSelectMenu()

    case .spinner:
      let ai = UIActivityIndicatorView(style: .medium)
      ai.startAnimating()
      addSubview(ai)
      spinnerControl = ai

    case .progress:
      let pv = UIProgressView(progressViewStyle: .default)
      addSubview(pv)
      progressControl = pv
    }
    layoutActiveControl()
    syncControlA11y()
  }

  private func activeSubview() -> UIView? {
    switch activeKind {
    case .toggle: switchControl
    case .checkbox: checkButton
    case .radio: radioButton
    case .slider: sliderControl
    case .select: selectButton
    case .spinner: spinnerControl
    case .progress: progressControl
    }
  }

  private static func platformSelectConfiguration() -> UIButton.Configuration {
    var cfg = UIButton.Configuration.gray()
    cfg.cornerStyle = .medium
    cfg.image = UIImage(systemName: "chevron.up.chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold))
    cfg.imagePlacement = .trailing
    cfg.imagePadding = 6
    cfg.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 10, bottom: 4, trailing: 10)
    return cfg
  }

  /// The author's select: the button draws nothing (no title, chevron or fill) over the author's
  /// box and `authorLabel`, and still opens the menu on tap.
  private func setAuthorAppearance(_ author: Bool) {
    guard let btn = selectButton, author != (authorLabel != nil) else { return }
    if author {
      var cfg = UIButton.Configuration.plain()
      cfg.background.backgroundColor = .clear
      btn.configuration = cfg
      let label = BakeText()
      // The button is the select for VoiceOver: its label, and the selected option as its value.
      label.isAccessibilityElement = false
      label.accessibilityElementsHidden = true
      label.isUserInteractionEnabled = false
      insertSubview(label, belowSubview: btn)
      authorLabel = label
    } else {
      btn.configuration = Self.platformSelectConfiguration()
      authorLabel?.removeFromSuperview()
      authorLabel = nil
    }
    rebuildSelectMenu()
    layoutActiveControl()
  }

  private func rebuildSelectMenu() {
    guard let btn = selectButton else { return }
    let currentLabel = selectOptions.first(where: { $0.value == selectedValue })?.label
      ?? (selectedValue.isEmpty ? (selectOptions.first?.label ?? "Select") : selectedValue)
    if authorLabel == nil {
      var cfg = btn.configuration ?? Self.platformSelectConfiguration()
      cfg.title = currentLabel
      btn.configuration = cfg
      btn.accessibilityValue = nil
    } else {
      btn.accessibilityValue = currentLabel
    }

    if !selectOptions.isEmpty {
      let actions = selectOptions.map { opt in
        UIAction(
          title: opt.label,
          state: opt.value == selectedValue ? .on : .off
        ) { [weak self] _ in
          guard let self else { return }
          self.selectedValue = opt.value
          self.rebuildSelectMenu()
          self.onSelectChange?(opt.value)
        }
      }
      btn.menu = UIMenu(children: actions)
      btn.showsMenuAsPrimaryAction = true
    } else {
      btn.menu = nil
    }
  }

  private func layoutActiveControl() {
    switch activeKind {
    case .toggle:
      guard let sw = switchControl else { return }
      sw.sizeToFit()
      sw.center = CGPoint(x: bounds.midX, y: bounds.midY)
    case .checkbox:
      guard let btn = checkButton else { return }
      let side = bounds.width > 0 && bounds.height > 0 ? min(min(bounds.width, bounds.height), 24) : 20
      let clampedSide = max(16, side)
      btn.frame = CGRect(
        x: (bounds.width - clampedSide) * 0.5,
        y: (bounds.height - clampedSide) * 0.5,
        width: clampedSide,
        height: clampedSide
      )
      btn.layer.cornerRadius = min(5, clampedSide * 0.25)
    case .radio:
      guard let btn = radioButton else { return }
      let side = bounds.width > 0 && bounds.height > 0 ? min(min(bounds.width, bounds.height), 24) : 20
      let clampedSide = max(16, side)
      btn.frame = CGRect(
        x: (bounds.width - clampedSide) * 0.5,
        y: (bounds.height - clampedSide) * 0.5,
        width: clampedSide,
        height: clampedSide
      )
      btn.layer.cornerRadius = clampedSide * 0.5
      if let dot = radioDotView {
        let dotSide = (clampedSide * 0.5).rounded()
        dot.frame = CGRect(
          x: (clampedSide - dotSide) * 0.5,
          y: (clampedSide - dotSide) * 0.5,
          width: dotSide,
          height: dotSide
        )
        dot.layer.cornerRadius = dotSide * 0.5
      }
    case .slider:
      sliderControl?.frame = bounds
    case .select:
      selectButton?.frame = bounds
      authorLabel?.applyFrame(bounds)
    case .spinner:
      guard let ai = spinnerControl else { return }
      ai.sizeToFit()
      ai.center = CGPoint(x: bounds.midX, y: bounds.midY)
    case .progress:
      guard let pv = progressControl else { return }
      let h = max(4, pv.intrinsicContentSize.height)
      pv.frame = CGRect(x: 0, y: (bounds.height - h) * 0.5, width: bounds.width, height: h)
    }
  }
}

// MARK: - BakeHeaderView (Native iOS Navigation Bar Chrome)

struct BakeHeaderItem: Equatable {
  let id: String
  let title: String?
  let systemImage: String?
  let tintColor: UIColor?
  let badge: String?
  let disabled: Bool
}

struct BakeHeaderSpec: Equatable {
  let title: String?
  let subtitle: String?
  let largeTitle: Bool
  let transparent: Bool
  let blurEffect: String?
  let backgroundColor: UIColor?
  let tintColor: UIColor?
  let titleColor: UIColor?
  let shadowVisible: Bool
  let backTitle: String?
  let hidden: Bool
  let leftItems: [BakeHeaderItem]
  let rightItems: [BakeHeaderItem]
}

@MainActor
final class BakeHeaderView: UIView, BakeFramedView {
  private static var symbolCache: [String: UIImage] = [:]
  private var blurView: UIVisualEffectView?
  private let hairline = UIView()
  private let titleLabel = UILabel()
  private let subtitleLabel = UILabel()
  private let leftContainer = UIView()
  private let rightContainer = UIView()
  private var leftButtons: [UIButton] = []
  private var rightButtons: [UIButton] = []
  private var payloadGeneration: UInt64 = 0

  private var isLargeTitle = false
  private var itemTintColor: UIColor = .tintColor
  private var visualOpacity: CGFloat = 1.0
  private(set) var spec: BakeHeaderSpec?
  var hostedExternally: Bool = false {
    didSet {
      if oldValue != hostedExternally {
        syncExternalHostState()
      }
    }
  }
  var onSpecChanged: (@MainActor () -> Void)?
  var onItemPress: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false

    hairline.backgroundColor = .separator
    addSubview(hairline)

    titleLabel.font = bakeFont(size: 17, weight: 600)
    titleLabel.textColor = .label
    titleLabel.textAlignment = .center
    titleLabel.lineBreakMode = .byTruncatingTail
    addSubview(titleLabel)

    subtitleLabel.font = bakeFont(size: 12, weight: 400)
    subtitleLabel.textColor = .secondaryLabel
    subtitleLabel.textAlignment = .center
    subtitleLabel.isHidden = true
    addSubview(subtitleLabel)

    addSubview(leftContainer)
    addSubview(rightContainer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutChrome()
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    layoutChrome()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    visualOpacity = CGFloat(visual.opacity)
    alpha = hostedExternally ? 0 : visualOpacity
    layer.zPosition = bakePaintLevel(visual)
    let bgAlpha = (visual.bg_argb >> 24) & 0xFF
    if bgAlpha > 0 {
      backgroundColor = bakeColor(visual.bg_argb)
    }
  }

  private func syncExternalHostState() {
    alpha = hostedExternally ? 0 : visualOpacity
    isUserInteractionEnabled = !hostedExternally
    accessibilityElementsHidden = hostedExternally
  }

  private static func parseItems(_ raw: Any?) -> [BakeHeaderItem] {
    guard let list = raw as? [[String: Any]] else { return [] }
    return list.map { item in
      let id = (item["id"] as? String) ?? (item["title"] as? String) ?? ""
      let rawTitle = item["title"] as? String
      let title = (rawTitle?.isEmpty == false) ? rawTitle : nil
      let rawIcon = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let systemImage = (rawIcon?.isEmpty == false) ? rawIcon : nil
      let disabled = (item["disabled"] as? Bool) ?? false
      let tint = BakeResourceLoader.parseCssColor(item["tintColor"] as? String)
      let badgeStr: String? = if let b = item["badge"] as? String, !b.isEmpty {
        b
      } else if let n = item["badge"] as? Int, n > 0 {
        String(n)
      } else {
        nil
      }
      return BakeHeaderItem(
        id: id,
        title: title,
        systemImage: systemImage,
        tintColor: tint,
        badge: badgeStr,
        disabled: disabled
      )
    }
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    let titleText = obj["title"] as? String ?? ""
    let subtitleText = obj["subtitle"] as? String ?? ""
    isLargeTitle = (obj["largeTitle"] as? Bool) ?? false
    let transparent = (obj["transparent"] as? Bool) ?? false
    let shadowVisible = (obj["shadowVisible"] as? Bool) ?? true
    let hidden = (obj["hidden"] as? Bool) ?? false
    let blurEffect = obj["blurEffect"] as? String
    let bgCss = BakeResourceLoader.parseCssColor(obj["backgroundColor"] as? String)
    let tintCss = BakeResourceLoader.parseCssColor(obj["tintColor"] as? String)
    let titleColCss = BakeResourceLoader.parseCssColor(obj["titleColor"] as? String)
    let backTitle = obj["backTitle"] as? String
    let leftRaw = obj["leftItems"] as? [[String: Any]] ?? []
    let rightRaw = obj["rightItems"] as? [[String: Any]] ?? []

    let parsedSpec = BakeHeaderSpec(
      title: titleText.isEmpty ? nil : titleText,
      subtitle: subtitleText.isEmpty ? nil : subtitleText,
      largeTitle: isLargeTitle,
      transparent: transparent,
      blurEffect: (blurEffect?.isEmpty == false && blurEffect != "none") ? blurEffect : nil,
      backgroundColor: bgCss,
      tintColor: tintCss,
      titleColor: titleColCss,
      shadowVisible: shadowVisible,
      backTitle: backTitle,
      hidden: hidden,
      leftItems: Self.parseItems(leftRaw),
      rightItems: Self.parseItems(rightRaw)
    )
    let specChanged = spec != parsedSpec
    spec = parsedSpec

    isHidden = hidden
    hairline.isHidden = !shadowVisible || transparent
    syncExternalHostState()

    if let tintCss {
      itemTintColor = tintCss
    } else {
      itemTintColor = .tintColor
    }
    if let titleColCss {
      titleLabel.textColor = titleColCss
    } else {
      titleLabel.textColor = .label
    }

    if transparent {
      backgroundColor = .clear
      blurView?.isHidden = true
    } else if let bgCss {
      backgroundColor = bgCss
      blurView?.isHidden = true
    } else if let blurEffect, !blurEffect.isEmpty && blurEffect != "none" {
      backgroundColor = .clear
      let bv = blurView ?? {
        let v = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterial))
        insertSubview(v, at: 0)
        blurView = v
        return v
      }()
      bv.isHidden = false
    } else {
      backgroundColor = .clear
      blurView?.isHidden = true
    }

    if !specChanged {
      return
    }
    titleLabel.text = titleText
    titleLabel.font = isLargeTitle
      ? bakeFont(size: 30, weight: 700)
      : bakeFont(size: 17, weight: 600)
    titleLabel.textAlignment = isLargeTitle ? .left : .center

    subtitleLabel.text = subtitleText
    subtitleLabel.isHidden = subtitleText.isEmpty
    subtitleLabel.textAlignment = isLargeTitle ? .left : .center

    payloadGeneration &+= 1
    let gen = payloadGeneration
    var pendingSymbols: [(UIButton, String)] = []
    rebuildItems(in: leftContainer, buttons: &leftButtons, items: leftRaw, pendingSymbols: &pendingSymbols)
    rebuildItems(in: rightContainer, buttons: &rightButtons, items: rightRaw, pendingSymbols: &pendingSymbols)
    layoutChrome()
    if !pendingSymbols.isEmpty {
      let names = Array(Set(pendingSymbols.map(\.1)))
      let targets = pendingSymbols
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        var resolved: [String: UIImage] = [:]
        resolved.reserveCapacity(names.count)
        for name in names {
          if let img = UIImage(systemName: name) {
            resolved[name] = img
          }
        }
        BakeReadyQueue.shared.enqueue {
          for (name, img) in resolved {
            Self.symbolCache[name] = img
          }
          guard let self, self.payloadGeneration == gen else { return }
          for (btn, name) in targets {
            if let img = resolved[name] {
              btn.setImage(img, for: .normal)
            }
          }
        }
      }
    }
    onSpecChanged?()
  }

  private func rebuildItems(
    in container: UIView,
    buttons: inout [UIButton],
    items: [[String: Any]],
    pendingSymbols: inout [(UIButton, String)]
  ) {
    for v in buttons {
      v.removeFromSuperview()
    }
    buttons.removeAll(keepingCapacity: true)
    for item in items {
      let id = (item["id"] as? String) ?? (item["title"] as? String) ?? ""
      let title = item["title"] as? String
      let iconName = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let disabled = (item["disabled"] as? Bool) ?? false
      let badgeStr: String? = if let b = item["badge"] as? String, !b.isEmpty {
        b
      } else if let n = item["badge"] as? Int, n > 0 {
        String(n)
      } else {
        nil
      }

      let btn = UIButton(type: .system)
      btn.tintColor = BakeResourceLoader.parseCssColor(item["tintColor"] as? String) ?? itemTintColor
      btn.isEnabled = !disabled
      if let iconName, !iconName.isEmpty {
        btn.accessibilityLabel = title ?? iconName
        if let cached = Self.symbolCache[iconName] {
          btn.setImage(cached, for: .normal)
        } else {
          pendingSymbols.append((btn, iconName))
        }
        btn.frame = CGRect(x: 0, y: 0, width: 34, height: 32)
      } else if let title {
        btn.setTitle(title, for: .normal)
        btn.titleLabel?.font = bakeFont(size: 16, weight: 400)
        btn.sizeToFit()
        btn.frame.size.width = max(32, btn.frame.width + 4)
        btn.frame.size.height = max(32, btn.frame.height)
      } else {
        btn.frame = CGRect(x: 0, y: 0, width: 32, height: 32)
      }
      btn.addAction(UIAction { [weak self] _ in
        self?.onItemPress?(id)
      }, for: .touchUpInside)

      if let badgeStr {
        let pill = UILabel()
        pill.text = badgeStr
        pill.font = bakeFont(size: 10, weight: 700)
        pill.textColor = .white
        pill.backgroundColor = .systemRed
        pill.textAlignment = .center
        pill.layer.cornerRadius = 8
        pill.clipsToBounds = true
        let w = max(16, pill.intrinsicContentSize.width + 8)
        pill.frame = CGRect(x: btn.bounds.width - w * 0.6, y: -2, width: w, height: 16)
        btn.addSubview(pill)
      }
      container.addSubview(btn)
      buttons.append(btn)
    }
  }

  private func layoutButtonRow(_ buttons: [UIButton]) -> CGSize {
    guard !buttons.isEmpty else { return .zero }
    let spacing: CGFloat = 8
    var maxH: CGFloat = 0
    for btn in buttons {
      maxH = max(maxH, btn.frame.height)
    }
    var x: CGFloat = 0
    for (idx, btn) in buttons.enumerated() {
      if idx > 0 { x += spacing }
      let bw = btn.frame.width
      let bh = btn.frame.height
      btn.frame = CGRect(x: x, y: (maxH - bh) * 0.5, width: bw, height: bh)
      x += bw
    }
    return CGSize(width: x, height: maxH)
  }

  private func layoutChrome() {
    let w = bounds.width
    let h = bounds.height
    blurView?.frame = bounds
    let px = 1.0 / max(1.0, window?.screen.scale ?? UIScreen.main.scale)
    hairline.frame = CGRect(x: 0, y: h - px, width: w, height: px)

    let leftSize = layoutButtonRow(leftButtons)
    let rightSize = layoutButtonRow(rightButtons)

    if isLargeTitle && leftButtons.isEmpty && h < 76 {
      // Single-row large title bar: bold title on left, action icons on right.
      rightContainer.frame = CGRect(x: max(16, w - rightSize.width - 16), y: (h - rightSize.height) * 0.5, width: rightSize.width, height: rightSize.height)
      let titleMaxW = max(0, rightContainer.frame.minX - 24)
      titleLabel.frame = CGRect(x: 16, y: 0, width: titleMaxW, height: h)
      subtitleLabel.frame = .zero
      leftContainer.frame = .zero
      return
    }

    let topBarH: CGFloat = isLargeTitle ? min(44, h * 0.5) : h
    leftContainer.frame = CGRect(x: 12, y: (topBarH - leftSize.height) * 0.5, width: leftSize.width, height: leftSize.height)
    rightContainer.frame = CGRect(x: max(12, w - rightSize.width - 12), y: (topBarH - rightSize.height) * 0.5, width: rightSize.width, height: rightSize.height)

    if isLargeTitle {
      let y = topBarH + 2
      titleLabel.frame = CGRect(x: 16, y: y, width: max(0, w - 32), height: max(28, h - y - 6))
      subtitleLabel.frame = .zero
    } else {
      let sidePad = max(leftSize.width, rightSize.width) + 20
      let titleW = max(0, w - sidePad * 2)
      if subtitleLabel.isHidden {
        titleLabel.frame = CGRect(x: sidePad, y: 0, width: titleW, height: h)
      } else {
        titleLabel.frame = CGRect(x: sidePad, y: max(0, h * 0.5 - 16), width: titleW, height: 20)
        subtitleLabel.frame = CGRect(x: sidePad, y: titleLabel.frame.maxY, width: titleW, height: 15)
      }
    }
  }
}

// MARK: - BakeTabBarView (Native UITabBar)

@MainActor
final class BakeTabBarView: UIView, UITabBarDelegate, BakeFramedView {
  private static var symbolCache: [String: UIImage] = [:]
  private let tabBar = UITabBar()
  private var tabIds: [String] = []
  private var lastBgColorStr: String?
  var onTabSelect: (@MainActor (String) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    tabBar.delegate = self
    addSubview(tabBar)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func layoutSubviews() {
    super.layoutSubviews()
    tabBar.frame = bounds
  }

  func applyFrame(_ rect: CGRect) {
    bakeApplyFrame(self, rect)
    tabBar.frame = bounds
  }

  func applyVisual(_ visual: bake_applied_visual) {
    alpha = CGFloat(visual.opacity)
    layer.zPosition = bakePaintLevel(visual)
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    isHidden = (obj["hidden"] as? Bool) ?? false
    let labeled = (obj["labeled"] as? Bool) ?? true
    let selectedId = obj["selected"] as? String ?? ""

    if let tint = BakeResourceLoader.parseCssColor(obj["tintColor"] as? String) {
      tabBar.tintColor = tint
    }
    if let inactive = BakeResourceLoader.parseCssColor(obj["inactiveTintColor"] as? String) {
      tabBar.unselectedItemTintColor = inactive
    }
    let bgStr = obj["backgroundColor"] as? String
    if bgStr != lastBgColorStr {
      lastBgColorStr = bgStr
      if let bg = BakeResourceLoader.parseCssColor(bgStr) {
        let appearance = UITabBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = bg
        tabBar.standardAppearance = appearance
        tabBar.scrollEdgeAppearance = appearance
      }
    }

    let rawItems = obj["items"] as? [[String: Any]] ?? []
    var ids: [String] = []
    ids.reserveCapacity(rawItems.count)
    for (idx, item) in rawItems.enumerated() {
      ids.append((item["id"] as? String) ?? String(idx))
    }

    let existingItems = tabBar.items ?? []
    let reuseInPlace = (ids == tabIds) && (existingItems.count == rawItems.count)
    var uiItems: [UITabBarItem] = reuseInPlace ? existingItems : []
    if !reuseInPlace {
      uiItems.reserveCapacity(rawItems.count)
    }
    var selectedItem: UITabBarItem?

    for (idx, item) in rawItems.enumerated() {
      let id = ids[idx]
      let title = labeled ? (item["title"] as? String ?? item["label"] as? String) : nil
      let iconName = (item["icon"] as? String) ?? (item["systemImage"] as? String)
      let selectedIconName = (item["selectedSystemImage"] as? String) ?? (item["selectedIcon"] as? String)
      let img = iconName.flatMap { Self.resolveSymbol($0) }
      let selImg = selectedIconName.flatMap { Self.resolveSymbol($0) } ?? img
      let badgeVal: String?
      if let badge = item["badge"] as? String, !badge.isEmpty {
        badgeVal = badge
      } else if let n = item["badge"] as? Int, n > 0 {
        badgeVal = String(n)
      } else {
        badgeVal = nil
      }

      let barItem: UITabBarItem
      if reuseInPlace {
        barItem = existingItems[idx]
        if barItem.title != title { barItem.title = title }
        if barItem.image !== img { barItem.image = img }
        if barItem.selectedImage !== selImg { barItem.selectedImage = selImg }
        if barItem.badgeValue != badgeVal { barItem.badgeValue = badgeVal }
        barItem.tag = idx
      } else {
        barItem = UITabBarItem(title: title, image: img, selectedImage: selImg)
        barItem.tag = idx
        barItem.badgeValue = badgeVal
        uiItems.append(barItem)
      }
      if id == selectedId {
        selectedItem = barItem
      }
    }

    if !reuseInPlace {
      tabIds = ids
      tabBar.setItems(uiItems, animated: false)
    }
    let targetSelected = selectedItem ?? uiItems.first
    if tabBar.selectedItem !== targetSelected {
      tabBar.selectedItem = targetSelected
    }
  }

  private static func resolveSymbol(_ name: String) -> UIImage? {
    guard !name.isEmpty else { return nil }
    if let cached = symbolCache[name] { return cached }
    var resolved = UIImage(systemName: name)
    if resolved == nil {
      let fallback: String? = switch name.lowercased() {
      case "home": "house"
      case "inbox": "tray"
      case "profile": "person"
      case "settings": "gearshape"
      case "search": "magnifyingglass"
      case "list": "list.bullet"
      case "sliders", "controls": "slider.horizontal.3"
      case "info", "about": "info.circle"
      default: nil
      }
      resolved = fallback.flatMap { UIImage(systemName: $0) }
    }
    if let resolved {
      symbolCache[name] = resolved
    }
    return resolved
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard item.tag >= 0 && item.tag < tabIds.count else { return }
    onTabSelect?(tabIds[item.tag])
  }
}

// MARK: - BakeModalView (Overlay Container + Backdrop Tap / Escape Dismiss)

@MainActor
final class BakeModalView: BakeView {
  private var backdropTap: BakeNativeTapGesture?
  var onDismiss: (@MainActor () -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    let tap = BakeNativeTapGesture { [weak self] g in
      guard let self else { return }
      // Never light-dismiss a modal dialog (`dialog.showModal()`) or sheet hoisted into a VC.
      if self.bakeIsHoistedOverlay { return }
      let pt = g.location(in: self)
      // Only dismiss if tap landed on the modal backdrop itself, not inside a child content card.
      let hitChild = self.subviews.contains { sub in
        !sub.isHidden && sub.alpha > 0.01 && sub.frame.contains(pt)
      }
      if !hitChild {
        self.onDismiss?()
      }
    }
    tap.cancelsTouchesInView = false
    addGestureRecognizer(tap)
    backdropTap = tap
  }

  override var canBecomeFirstResponder: Bool { true }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if !bakeIsHoistedOverlay {
      for press in presses where press.key?.keyCode == .keyboardEscape {
        onDismiss?()
        return
      }
    }
    super.pressesBegan(presses, with: event)
  }

  func showModal() {
    isHidden = false
    superview?.bringSubviewToFront(self)
    _ = becomeFirstResponder()
  }

  func hideOverlay() {
    if isFirstResponder { resignFirstResponder() }
    isHidden = true
  }
}

// MARK: - BakeVideoView (AVPlayer + AVPlayerLayer)

@MainActor
final class BakeVideoView: BakeView {
  private let playerLayer = AVPlayerLayer()
  private let posterView = UIImageView()
  private let playPauseButton = UIButton(type: .system)
  private var player: AVPlayer?
  nonisolated(unsafe) private var endObserver: NSObjectProtocol?
  nonisolated(unsafe) private var statusObserver: NSKeyValueObservation?
  nonisolated(unsafe) private var timeObserver: Any?
  nonisolated(unsafe) private var timeObserverPlayer: AVPlayer?
  private var currentSrc: String = ""
  private var shouldLoop = false
  private var showControls = true
  private var naturalVideoWidth: Int = 0
  private var naturalVideoHeight: Int = 0
  private var hasEnded = false
  private var metadataEmitted = false
  var bundleDirectory: URL?
  var onNaturalSize: (@MainActor (CGFloat, CGFloat) -> Void)?
  var onMediaEvent: (@MainActor (String, [String: Any]) -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    backgroundColor = .black

    playerLayer.videoGravity = .resizeAspect
    layer.addSublayer(playerLayer)

    posterView.contentMode = .scaleAspectFit
    posterView.clipsToBounds = true
    addSubview(posterView)

    var cfg = UIButton.Configuration.filled()
    cfg.baseBackgroundColor = UIColor.black.withAlphaComponent(0.55)
    cfg.baseForegroundColor = .white
    cfg.cornerStyle = .capsule
    cfg.image = UIImage(systemName: "play.fill")
    playPauseButton.configuration = cfg
    playPauseButton.addAction(UIAction { [weak self] _ in
      self?.togglePlayPause()
    }, for: .touchUpInside)
    addSubview(playPauseButton)
  }

  deinit {
    statusObserver?.invalidate()
    if let obs = timeObserver, let p = timeObserverPlayer {
      p.removeTimeObserver(obs)
    }
    if let obs = endObserver {
      NotificationCenter.default.removeObserver(obs)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutVideoLayers()
  }

  override func applyFrame(_ rect: CGRect) {
    super.applyFrame(rect)
    layoutVideoLayers()
  }

  private func layoutVideoLayers() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    playerLayer.frame = bounds
    CATransaction.commit()
    posterView.frame = bounds
    let btnSize: CGFloat = 44
    playPauseButton.frame = CGRect(
      x: (bounds.width - btnSize) * 0.5,
      y: (bounds.height - btnSize) * 0.5,
      width: btnSize,
      height: btnSize
    )
  }

  private func currentMediaState(
    pausedOverride: Bool? = nil,
    endedOverride: Bool? = nil,
    errorMessage: String? = nil
  ) -> [String: Any] {
    var ct: Double = 0
    if let p = player {
      let s = CMTimeGetSeconds(p.currentTime())
      if s.isFinite && s >= 0 { ct = s }
    }
    var dur: Double?
    if let item = player?.currentItem {
      let d = CMTimeGetSeconds(item.duration)
      if d.isFinite && d >= 0 { dur = d }
    }
    let isPaused = pausedOverride ?? ((player?.rate ?? 0) <= 0)
    let isEnded = endedOverride ?? hasEnded
    var payload: [String: Any] = [
      "currentTime": ct,
      "paused": isPaused,
      "ended": isEnded,
      "videoWidth": naturalVideoWidth,
      "videoHeight": naturalVideoHeight,
    ]
    if let dur {
      payload["duration"] = dur
    } else {
      payload["duration"] = NSNull()
    }
    if let errorMessage {
      payload["error"] = ["code": 4, "message": errorMessage]
    }
    return payload
  }

  private func emitMediaEvent(
    _ type: String,
    pausedOverride: Bool? = nil,
    endedOverride: Bool? = nil,
    errorMessage: String? = nil
  ) {
    let payload = currentMediaState(
      pausedOverride: pausedOverride,
      endedOverride: endedOverride,
      errorMessage: errorMessage
    )
    onMediaEvent?(type, payload)
  }

  func applyObjectFit(_ fit: String) {
    switch fit.lowercased() {
    case "cover":
      playerLayer.videoGravity = .resizeAspectFill
      posterView.contentMode = .scaleAspectFill
    case "fill", "stretch":
      playerLayer.videoGravity = .resize
      posterView.contentMode = .scaleToFill
    default:
      playerLayer.videoGravity = .resizeAspect
      posterView.contentMode = .scaleAspectFit
    }
  }

  func applyPayload(_ json: String) {
    guard let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

    let src = obj["src"] as? String ?? ""
    let poster = obj["poster"] as? String ?? ""
    let muted = (obj["muted"] as? Bool) ?? false
    let loop = (obj["loop"] as? Bool) ?? false
    let autoplay = (obj["autoplay"] as? Bool) ?? false
    let controls = (obj["controls"] as? Bool) ?? true
    if let fit = obj["objectFit"] as? String, !fit.isEmpty {
      applyObjectFit(fit)
    }

    shouldLoop = loop
    showControls = controls
    playPauseButton.isHidden = !controls

    if !poster.isEmpty, let posterURL = BakeResourceLoader.resolveURL(poster, bundleDirectory: bundleDirectory) {
      if posterURL.isFileURL {
        posterView.image = UIImage(contentsOfFile: posterURL.path)
      }
    } else if poster.isEmpty {
      posterView.image = nil
    }

    if src != currentSrc {
      currentSrc = src
      teardownPlayer()
      if !src.isEmpty, let mediaURL = BakeResourceLoader.resolveURL(src, bundleDirectory: bundleDirectory) {
        let item = AVPlayerItem(url: mediaURL)
        let p = AVPlayer(playerItem: item)
        p.isMuted = muted
        player = p
        playerLayer.player = p

        statusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] observedItem, _ in
          DispatchQueue.main.async {
            MainActor.assumeIsolated {
              guard let self, self.player?.currentItem === observedItem else { return }
              switch observedItem.status {
              case .readyToPlay:
                let sz = observedItem.presentationSize
                if sz.width > 0 && sz.height > 0 {
                  self.naturalVideoWidth = Int(sz.width.rounded())
                  self.naturalVideoHeight = Int(sz.height.rounded())
                  self.onNaturalSize?(sz.width, sz.height)
                  if !self.metadataEmitted {
                    self.metadataEmitted = true
                    self.emitMediaEvent("loadedmetadata")
                  }
                } else {
                  let asset = observedItem.asset
                  Task { @MainActor [weak self] in
                    guard let self, self.player?.currentItem === observedItem else { return }
                    if let tracks = try? await asset.loadTracks(withMediaType: .video),
                       let track = tracks.first,
                       let natural = try? await track.load(.naturalSize),
                       let prefTransform = try? await track.load(.preferredTransform) {
                      let transformed = natural.applying(prefTransform)
                      let tw = abs(transformed.width)
                      let th = abs(transformed.height)
                      if tw > 0 && th > 0 {
                        self.naturalVideoWidth = Int(tw.rounded())
                        self.naturalVideoHeight = Int(th.rounded())
                        self.onNaturalSize?(tw, th)
                      }
                    }
                    if !self.metadataEmitted {
                      self.metadataEmitted = true
                      self.emitMediaEvent("loadedmetadata")
                    }
                  }
                }
              case .failed:
                let msg = observedItem.error?.localizedDescription ?? "Media playback error"
                self.emitMediaEvent("error", pausedOverride: true, errorMessage: msg)
              default:
                break
              }
            }
          }
        }

        let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
        timeObserverPlayer = p
        timeObserver = p.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
          MainActor.assumeIsolated {
            guard let self, let curPlayer = self.player, curPlayer.rate > 0 else { return }
            self.emitMediaEvent("timeupdate", pausedOverride: false, endedOverride: false)
          }
        }

        endObserver = NotificationCenter.default.addObserver(
          forName: .AVPlayerItemDidPlayToEndTime,
          object: item,
          queue: .main
        ) { [weak self] _ in
          MainActor.assumeIsolated {
            guard let self else { return }
            self.emitMediaEvent("timeupdate", pausedOverride: false, endedOverride: false)
            if self.shouldLoop {
              self.hasEnded = false
              self.player?.seek(to: .zero)
              self.player?.play()
            } else {
              self.hasEnded = true
              self.updateControlGlyph(playing: false)
              self.emitMediaEvent("pause", pausedOverride: true, endedOverride: true)
              self.emitMediaEvent("ended", pausedOverride: true, endedOverride: true)
            }
          }
        }

        if autoplay {
          play()
        } else {
          updateControlGlyph(playing: false)
        }
      } else if !src.isEmpty {
        emitMediaEvent("error", pausedOverride: true, errorMessage: "Unable to resolve media URL: \(src)")
      }
    } else {
      player?.isMuted = muted
    }
  }

  func play() {
    guard let player else { return }
    if hasEnded {
      hasEnded = false
      player.seek(to: .zero)
    }
    posterView.isHidden = true
    player.play()
    updateControlGlyph(playing: true)
    emitMediaEvent("play", pausedOverride: false, endedOverride: false)
  }

  func pause() {
    player?.pause()
    updateControlGlyph(playing: false)
    emitMediaEvent("pause", pausedOverride: true)
  }

  func seek(to seconds: Double) {
    guard let player, seconds.isFinite else { return }
    hasEnded = false
    let time = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
    player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.emitMediaEvent("timeupdate")
        }
      }
    }
  }

  private func togglePlayPause() {
    guard let player else { return }
    if player.rate > 0 {
      pause()
    } else {
      play()
    }
  }

  private func updateControlGlyph(playing: Bool) {
    var cfg = playPauseButton.configuration ?? UIButton.Configuration.filled()
    cfg.image = UIImage(systemName: playing ? "pause.fill" : "play.fill")
    playPauseButton.configuration = cfg
    playPauseButton.alpha = playing ? 0.45 : 0.9
  }

  private func teardownPlayer() {
    statusObserver?.invalidate()
    statusObserver = nil
    if let obs = timeObserver, let p = timeObserverPlayer {
      p.removeTimeObserver(obs)
    }
    timeObserver = nil
    timeObserverPlayer = nil
    if let obs = endObserver {
      NotificationCenter.default.removeObserver(obs)
      endObserver = nil
    }
    player?.pause()
    playerLayer.player = nil
    player = nil
    naturalVideoWidth = 0
    naturalVideoHeight = 0
    hasEnded = false
    metadataEmitted = false
    posterView.isHidden = false
  }
}

// MARK: - BakeScrollView (with Sticky / Fixed Constraints + Scroll Offset Sync)

@MainActor
final class BakeScrollView: UIScrollView, UIScrollViewDelegate, BakeFramedView {
  private struct StickyEntry {
    weak var view: UIView?
    var constraint: bake_sticky_constraint
  }

  var nodePtr: OpaquePointer?
  private var onScrollOffset: (@MainActor (CGPoint, CGSize) -> Void)?
  private var stickyEntries: [ObjectIdentifier: StickyEntry] = [:]
  private var stickyViewport: CGSize = .zero
  private var contentSizeDirty: Bool = false
  private var lastVisual: bake_applied_visual?

  override init(frame: CGRect) {
    super.init(frame: frame)
    delegate = self
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    clipsToBounds = true
    contentInsetAdjustmentBehavior = .never
    keyboardDismissMode = .onDrag
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  override func willMove(toSuperview newSuperview: UIView?) {
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      bakeDetachOuterRing(of: self)
    }
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    bakeLayoutOuterRing(of: self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateContentSizeIfNeeded()
    if !stickyEntries.isEmpty && stickyViewport != bounds.size { applyStickyOffsets() }
    // Called on every scroll: the box decorations stay put while the content scrolls
    // (background-attachment: scroll).
    bakePlaceBoxDecorations(of: self)
    bakeLayoutOuterRing(of: self)
  }

  func markContentSizeDirty() {
    if !contentSizeDirty {
      contentSizeDirty = true
      setNeedsLayout()
    }
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === panGestureRecognizer {
      let pt = panGestureRecognizer.location(in: self)
      let hit = hitTest(pt, with: nil)
      let axes = bakeEffectiveTouchActionAxes(from: hit, stopAt: self)
      if !axes.allowX && !axes.allowY {
        return false
      }
      let vel = panGestureRecognizer.velocity(in: self)
      if !axes.allowX && abs(vel.x) > abs(vel.y) {
        return false
      }
      if !axes.allowY && abs(vel.y) >= abs(vel.x) {
        return false
      }
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged {
      markContentSizeDirty()
    }
    applyStickyOffsets()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    lastVisual = visual
    applyCommonVisual(self, visual)
    if bakeAuxState(for: self, create: false)?.effectsHostLayer != nil {
      suppressNativeBoxPaintForEffects()
      bakeLayoutEffectsHostLayer(of: self)
    }
  }

  func applyEffectsBitmap(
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
  ) {
    _ = padRight
    _ = padBottom
    _ = suppressChildren
    guard bakeApplySuperlayerEffectsBitmap(
      to: self,
      padLeft: padLeft,
      padTop: padTop,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale
    ) else { return }
    suppressNativeBoxPaintForEffects()
  }

  func clearEffectsBitmap() {
    guard bakeClearSuperlayerEffectsBitmap(of: self) else { return }
    if let v = lastVisual {
      applyCommonVisual(self, v)
    }
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.borderWidth = 0
    layer.shadowOpacity = 0
    bakePaddingBoxBackground(of: self)?.isHidden = true
    for sub in subviews where sub is BakeBorderRing {
      sub.isHidden = true
    }
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
  }

  func setScrollHandler(_ handler: (@MainActor (CGPoint, CGSize) -> Void)?) {
    onScrollOffset = handler
  }

  override func adjustedContentInsetDidChange() {
    super.adjustedContentInsetDidChange()
    applyStickyOffsets()
  }

  func setSticky(view: UIView, constraint: bake_sticky_constraint?) {
    let key = ObjectIdentifier(view)
    if let constraint {
      stickyEntries[key] = StickyEntry(view: view, constraint: constraint)
      view.bakeIsFixedPosition = (constraint.edge_mask & 16) != 0
      view.bakeHasStickyConstraint = constraint.edge_mask != 0
      view.layer.zPosition = max(view.layer.zPosition, 10)
    } else {
      stickyEntries.removeValue(forKey: key)
      view.bakeIsFixedPosition = false
      view.bakeHasStickyConstraint = false
      view.bakeStickyOffset = .zero
    }
    applyStickyOffsets()
  }

  func updateContentSizeIfNeeded() {
    guard contentSizeDirty else { return }
    contentSizeDirty = false
    if let node = nodePtr {
      // The layout's scroll range includes trailing padding beyond the last child.
      var metrics = bake_frame()
      bake_node_get_scroll_size(node, &metrics)
      let next = CGSize(width: bounds.width + CGFloat(metrics.x), height: bounds.height + CGFloat(metrics.y))
      if contentSize != next { contentSize = next }
      return
    }
    var maxW: CGFloat = bounds.width
    var maxH: CGFloat = bounds.height
    // A background the scroll view draws in a subview (BakeDecorationView) follows the visible
    // bounds: it is not content.
    for sub in subviews where !(sub is BakeDecorationView) {
      // Use untransformed layout bounds + position when a sticky offset is applied
      let sticky = sub.bakeStickyOffset
      let f = sub.frame
      maxW = max(maxW, f.maxX - sticky.x)
      maxH = max(maxH, f.maxY - sticky.y)
    }
    let next = CGSize(width: maxW, height: maxH)
    if contentSize != next { contentSize = next }
  }

  func applyStickyOffsets() {
    guard !stickyEntries.isEmpty else { return }
    stickyViewport = bounds.size
    let inset = adjustedContentInset
    let scrollX = Float(contentOffset.x + inset.left)
    let scrollY = Float(contentOffset.y + inset.top)
    let vpW = Float(max(0, bounds.width - inset.left - inset.right))
    let vpH = Float(max(0, bounds.height - inset.top - inset.bottom))

    // Resolve parents from their constraints so dictionary order and the previous frame
    // cannot change a nested sticky view's position.
    func remainingScroll(above view: UIView) -> (Float, Float) {
      var ancestor = view.superview
      while let parent = ancestor, parent !== self {
        if let entry = stickyEntries[ObjectIdentifier(parent)], !parent.bakeIsHoistedOverlay {
          let (x, y) = remainingScroll(above: parent)
          let (dx, dy) = entry.constraint.offsetForScroll(x, y, vpW, vpH)
          return (x - dx, y - dy)
        }
        ancestor = parent.superview
      }
      return (scrollX, scrollY)
    }

    var staleKeys: [ObjectIdentifier] = []
    for (key, entry) in stickyEntries {
      guard let v = entry.view else {
        staleKeys.append(key)
        continue
      }
      if v.bakeIsHoistedOverlay {
        if v.bakeStickyOffset != .zero {
          v.bakeStickyOffset = .zero
        }
        continue
      }
      let (x, y) = stickyEntries.count == 1 ? (scrollX, scrollY) : remainingScroll(above: v)
      let (dx, dy) = entry.constraint.offsetForScroll(x, y, vpW, vpH)
      v.bakeStickyOffset = CGPoint(x: CGFloat(dx), y: CGFloat(dy))
    }
    for k in staleKeys {
      stickyEntries.removeValue(forKey: k)
    }
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    if keyboardDismissMode == .onDrag {
      window?.endEditing(true)
    }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    applyStickyOffsets()
    if let node = nodePtr {
      bake_node_set_scroll_offset(node, Float(scrollView.contentOffset.x), Float(scrollView.contentOffset.y))
    }
    onScrollOffset?(scrollView.contentOffset, scrollView.bounds.size)
  }
}
#endif
