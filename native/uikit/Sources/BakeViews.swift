#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

@MainActor
protocol BakeFramedView: AnyObject {
  func applyFrame(_ rect: CGRect)
  func applyVisual(_ visual: bake_applied_visual)
}

// Resolve the built-in views without asking the Swift runtime to search
// loaded images for each protocol conformance on the first commit.
@MainActor
extension UIView {
  var bakeFramedView: BakeFramedView? {
    if let box = self as? BakeView { return box }
    if let text = self as? BakeText { return text }
    return bakeFramedViewExceptBoxAndText
  }

  /// For a caller that has already ruled out `BakeView` and `BakeText`.
  var bakeFramedViewExceptBoxAndText: BakeFramedView? {
    if let svg = self as? BakeSvgView { return svg }
    if let scroll = self as? BakeScrollView { return scroll }
    return self as? BakeFramedView
  }

  var bakeIsDecoration: Bool {
    if type(of: self) == BakeView.self || self is BakeText || self is BakeSvgView || self is BakeScrollView {
      return false
    }
    return self is BakeDecorationView
  }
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

  /// Whether a view can be created now. An app may register views while the bundle runs.
  func isRegistered(typeId: UInt32) -> Bool {
    factories[typeId] != nil || Self.builtins[typeId] != nil
      || typeId == BakeCameraView.customTypeId || typeId == BakeWebView.customTypeId
  }

  public func create(typeId: UInt32) -> UIView? {
    factories[typeId]?.make()
  }
}

// MARK: - Pure Logic <-> UIKit Value Bridges

extension BakeViewEdgeInsets {
  var uiEdgeInsets: UIEdgeInsets {
    UIEdgeInsets(top: top, left: left, bottom: bottom, right: right)
  }

  init(_ insets: UIEdgeInsets) {
    self.init(top: insets.top, left: insets.left, bottom: insets.bottom, right: insets.right)
  }
}

extension BakeTextAlignmentKind {
  var nsTextAlignment: NSTextAlignment {
    switch self {
    case .left: .left
    case .right: .right
    case .center: .center
    case .justified: .justified
    case .natural: .natural
    }
  }

  init(_ alignment: NSTextAlignment) {
    switch alignment {
    case .left: self = .left
    case .right: self = .right
    case .center: self = .center
    case .justified: self = .justified
    default: self = .natural
    }
  }
}

extension BakeViewFontWeightBucket {
  var uiFontWeight: UIFont.Weight {
    switch self {
    case .ultraLight: .ultraLight
    case .thin: .thin
    case .light: .light
    case .regular: .regular
    case .medium: .medium
    case .semibold: .semibold
    case .bold: .bold
    case .heavy: .heavy
    case .black: .black
    }
  }
}

// MARK: - Color & Font Wrappers

@inline(__always)
func bakeColor(_ argb: UInt32) -> UIColor {
  let c = BakeViewARGBComponents(argb: argb)
  return UIColor(red: c.r, green: c.g, blue: c.b, alpha: c.a)
}

/// A font and its CoreText attributes. Layout and drawing take both from the one entry, so they agree on the size.
private struct BakeCachedFont {
  let font: UIFont
  let attributes: CFDictionary
}

@MainActor
private var bakeFontCache: [UInt64: BakeCachedFont] = [:]

@MainActor
enum BakeFontRegistry {
  static var defaultFamily: String?
  static var fallbackFamilies: [String] = []
  static var defaultFaces: BakeDefaultFontFaces?
  /// Counts the changes of the default font. A text that is on screen takes its font again when this is another number.
  private(set) static var generation = 0
  private static var defaultNames: [String] = []
  /// The cache empties itself at 512 entries.
  static var cachedFonts: Int { bakeFontCache.count }

  /// Returns whether the default font is another one now: another family, or other installed files of the same one.
  @discardableResult
  static func setDefaultFamily(_ family: String?) -> Bool {
    let names = family.map { UIFont.fontNames(forFamilyName: $0) } ?? []
    let changed = family != defaultFamily || names != defaultNames
    if changed { generation += 1 }
    defaultFamily = family
    defaultNames = names
    invalidateCaches()
    return changed
  }

  static func setFallbackFamilies(_ families: [String]) {
    if fallbackFamilies == families { return }
    fallbackFamilies = families
    invalidateCaches()
  }

  /// The font that draws a style of the default family.
  static func defaultFont(_ family: String, size: CGFloat, weight: UInt16, italic: Bool) -> UIFont {
    var faces = defaultFaces ?? BakeDefaultFontFaces(family: family)
    defer { defaultFaces = faces }
    if let name = faces.name(weight: weight, italic: italic), let font = UIFont(name: name, size: size) {
      return font
    }
    return UIFont(name: family, size: size)
      ?? UIFont(descriptor: UIFontDescriptor(fontAttributes: [.family: family]), size: size)
  }

  /// Also after a bundle registered more fonts: they can belong to a family that is already known.
  static func invalidateCaches() {
    defaultFaces = nil
    BakeInstalledFonts.shared = BakeInstalledFonts()
    bakeFontCache.removeAll(keepingCapacity: true)
    BakeTextLines.shared.clear()
  }
}

@MainActor
@inline(__always)
func bakeFont(
  size: CGFloat,
  weight: UInt16,
  italic: Bool = false,
  fontVariantNumeric: UInt8 = 0
) -> UIFont {
  bakeCachedFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric).font
}

@MainActor
@inline(__always)
func bakeCTFontAttrs(
  size: CGFloat,
  weight: UInt16,
  italic: Bool = false,
  fontVariantNumeric: UInt8 = 0
) -> (UIFont, CFDictionary) {
  let entry = bakeCachedFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
  return (entry.font, entry.attributes)
}

@MainActor
@inline(__always)
private func bakeCachedFont(size: CGFloat, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8) -> BakeCachedFont {
  let key = bakeFontCacheKey(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
  if let cached = bakeFontCache[key] { return cached }
  let font = bakeMakeFont(
    size: CGFloat(bakeFontSize(size)), weight: weight, italic: italic,
    numericBits: fontVariantNumeric & BakeFontVariantNumeric.supportedMask
  )
  let entry = BakeCachedFont(font: font, attributes: [kCTFontAttributeName: font as CTFont] as CFDictionary)
  if bakeFontCache.count >= 512 { bakeFontCache.removeAll(keepingCapacity: true) }
  bakeFontCache[key] = entry
  return entry
}

@MainActor
private func bakeMakeFont(size: CGFloat, weight: UInt16, italic: Bool, numericBits: UInt8) -> UIFont {
  if let fam = BakeFontRegistry.defaultFamily, !fam.isEmpty {
    var desc = BakeFontRegistry.defaultFont(fam, size: size, weight: weight, italic: italic).fontDescriptor
    if italic, !desc.symbolicTraits.contains(.traitItalic), let italicDesc = desc.withSymbolicTraits(.traitItalic) {
      desc = italicDesc
    }
    let fallbacks = BakeFontRegistry.fallbackFamilies.filter { $0.caseInsensitiveCompare(fam) != .orderedSame }
    if !fallbacks.isEmpty {
      let cascade = fallbacks.map { UIFontDescriptor(fontAttributes: [.family: $0]) }
      desc = desc.addingAttributes([.cascadeList: cascade])
    }
    if numericBits != 0 {
      desc = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: desc as CTFontDescriptor) as UIFontDescriptor
    }
    return UIFont(descriptor: desc, size: size)
  }
  let w = BakeViewFontWeightBucket(weight: weight).uiFontWeight
  let base = UIFont.systemFont(ofSize: size, weight: w)
  let resolved: UIFont
  if italic {
    if var desc = base.fontDescriptor.withSymbolicTraits(.traitItalic) {
      if numericBits != 0 {
        desc = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: desc as CTFontDescriptor) as UIFontDescriptor
      }
      resolved = UIFont(descriptor: desc, size: size)
    } else {
      let italicBase = UIFont.italicSystemFont(ofSize: size)
      if numericBits != 0 {
        let desc = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: italicBase.fontDescriptor as CTFontDescriptor) as UIFontDescriptor
        resolved = UIFont(descriptor: desc, size: size)
      } else {
        resolved = italicBase
      }
    }
  } else if numericBits != 0 {
    let desc = BakeTextTypography.applyingFontVariantNumeric(numericBits, to: base.fontDescriptor as CTFontDescriptor) as UIFontDescriptor
    resolved = UIFont(descriptor: desc, size: size)
  } else {
    resolved = base
  }
  return resolved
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
    let targetPos = BakeViewTransformMath.layerPosition(forFrame: rect, anchor: anchor)
    if view.layer.position != targetPos {
      view.layer.position = targetPos
    }
  }
  bakeLayoutOuterRing(of: view)
}

// MARK: - Pointer & Decoration Weak Storage (pure Swift, zero ObjC runtime)

@MainActor
internal final class BakeViewAuxState {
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
  /// `pointer-events: none`, as the core resolved it. See `bakeHitChild`.
  var passesPointerThrough = false
  var borderPaint = BakeBorderPaint()
  var gradientPoints: (start: CGPoint, end: CGPoint)?
  var verticalRadii: SIMD4<Float>?
  var edgeLayers: [CAShapeLayer]?
  var edgePaint: BakePaintEdges?
  var clipBorder = BakeClipBorder.plain
  var clipBackdrop: BakeClipBackdrop?
  /// How far inside its bounds the view cuts its children.
  var clipInsets: UIEdgeInsets = .zero
  /// What a clipping scroll view or list with a border last drew.
  var scrollerVisual: bake_applied_visual?
  /// The layer of this view has the `BakeClipBackdrop` of a child in it.
  var holdsClipBackdrops = false
  var outerRingLayer: CAShapeLayer?
  var outerRingVisual: bake_applied_visual?
  var backdropBlurLayer: CALayer?
  var backdropBlurRadius: CGFloat = 0
  var effectsHostLayer: CALayer?
  var effectsImageLayer: CALayer?
  var effectsHostRect: CGRect = .zero
}

@MainActor
private let bakeAuxTable = NSMapTable<UIView, BakeViewAuxState>.weakToStrongObjects()

@MainActor
internal func bakeAuxState(for view: UIView, create: Bool) -> BakeViewAuxState? {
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

  func bakeSetPointerHandler(
    rootView: BakeNativeRootView? = nil,
    _ handler: (@MainActor (String, [String: Any]) -> Void)?
  ) {
    if let existing = bakeAuxState(for: self, create: false)?.pointerRecognizer {
      removeGestureRecognizer(existing)
      bakeAuxState(for: self, create: false)?.pointerRecognizer = nil
    }
    if let handler {
      let rec = BakePointerRecognizer(rootView: rootView, onPointer: handler)
      addGestureRecognizer(rec)
      bakeAuxState(for: self, create: true)?.pointerRecognizer = rec
      isUserInteractionEnabled = true
      isMultipleTouchEnabled = true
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

  var bakeAuxEdgePaint: BakePaintEdges? { bakeAuxState(for: self, create: false)?.edgePaint }

  var bakeBorderPaint: BakeBorderPaint {
    bakeAuxState(for: self, create: false)?.borderPaint ?? BakeBorderPaint()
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
#endif
