import CBakeNativeRust
import CoreGraphics
import Foundation

/// Clamps `value` into `limits`.
@inline(__always)
func bakeClamped<T: Comparable>(_ value: T, to limits: ClosedRange<T>) -> T {
  min(max(value, limits.lowerBound), limits.upperBound)
}

/// Unpacked normalized RGBA channels and raw bytes from an `0xAARRGGBB` color word.
struct BakeViewARGBComponents: Equatable, Sendable {
  let alphaByte: UInt32
  let redByte: UInt32
  let greenByte: UInt32
  let blueByte: UInt32
  let r: CGFloat
  let g: CGFloat
  let b: CGFloat
  let a: CGFloat

  @inline(__always)
  init(argb: UInt32) {
    let ab = (argb >> 24) & 0xFF
    let rb = (argb >> 16) & 0xFF
    let gb = (argb >> 8) & 0xFF
    let bb = argb & 0xFF
    self.alphaByte = ab
    self.redByte = rb
    self.greenByte = gb
    self.blueByte = bb
    self.a = CGFloat(ab) / 255.0
    self.r = CGFloat(rb) / 255.0
    self.g = CGFloat(gb) / 255.0
    self.b = CGFloat(bb) / 255.0
  }
}

/// Nine-level CSS font weight quantization shared between font cache keys and UIKit weight mapping.
enum BakeViewFontWeightBucket: Int, Equatable, Sendable {
  case ultraLight = 0
  case thin = 1
  case light = 2
  case regular = 3
  case medium = 4
  case semibold = 5
  case bold = 6
  case heavy = 7
  case black = 8

  @inline(__always)
  init(weight: UInt16) {
    switch weight {
    case 0...150: self = .ultraLight
    case 151...250: self = .thin
    case 251...350: self = .light
    case 351...450: self = .regular
    case 451...550: self = .medium
    case 551...650: self = .semibold
    case 651...750: self = .bold
    case 751...850: self = .heavy
    default: self = .black
    }
  }
}

/// Packs font size (quarter-point quantized), numeric variant bits, normalized weight bucket,
/// and italic bit into a cache key.
@inline(__always)
func bakeFontCacheKey(
  size: CGFloat,
  weight: UInt16,
  italic: Bool,
  fontVariantNumeric: UInt8 = 0
) -> UInt64 {
  let safeSize: CGFloat = size.isFinite ? max(1, min(size, 65_535)) : 1
  let sizeQ = UInt64((safeSize * 4.0).rounded())
  let wBucket = UInt64(BakeViewFontWeightBucket(weight: weight).rawValue)
  let numericBits = UInt64(fontVariantNumeric & BakeFontVariantNumeric.supportedMask)
  return (sizeQ << 13) | (numericBits << 5) | (wBucket << 1) | (italic ? 1 : 0)
}

/// Platform-independent edge insets value type mirroring `UIEdgeInsets`.
struct BakeViewEdgeInsets: Equatable, Sendable {
  var top: CGFloat
  var left: CGFloat
  var bottom: CGFloat
  var right: CGFloat

  static let zero = BakeViewEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)

  var sum: CGFloat { top + left + bottom + right }
  var isZero: Bool { top == 0 && left == 0 && bottom == 0 && right == 0 }

  /// Applies edge insets identically to `CGRect.inset(by: UIEdgeInsets)`.
  func inset(_ rect: CGRect) -> CGRect {
    CGRect(
      x: rect.origin.x + left,
      y: rect.origin.y + top,
      width: rect.size.width - left - right,
      height: rect.size.height - top - bottom
    )
  }
}

/// A corner's horizontal and vertical radius.
typealias BakeCornerRadii = (x: CGFloat, y: CGFloat)

/// Clamps a raw corner radius to half the shorter side of `bounds` when `bounds` is non-empty.
@inline(__always)
func bakeClampedRadius(_ raw: CGFloat, bounds: CGRect) -> CGFloat {
  guard raw.isFinite, raw > 0 else { return 0 }
  if bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0 {
    return min(raw, min(bounds.width, bounds.height) * 0.5)
  }
  return raw
}

/// Returns whether all four corner radii are equal within the sub-hundredth-point threshold.
@inline(__always)
func bakeHasUniformCornerRadii(tl: CGFloat, tr: CGFloat, br: CGFloat, bl: CGFloat) -> Bool {
  abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
}

/// Builds a clockwise rounded-rectangle `CGPath` with independent corner radii.
func bakeRoundedRectPath(in rect: CGRect, tl: CGFloat, tr: CGFloat, br: CGFloat, bl: CGFloat) -> CGPath {
  let w = rect.width.isFinite ? max(0, rect.width) : 0
  let h = rect.height.isFinite ? max(0, rect.height) : 0
  let maxR = min(w, h) * 0.5
  let clampCorner = { (r: CGFloat) -> CGFloat in
    r.isFinite ? min(max(0, r), maxR) : 0
  }
  let rTL = clampCorner(tl)
  let rTR = clampCorner(tr)
  let rBR = clampCorner(br)
  let rBL = clampCorner(bl)

  let minX = rect.minX
  let minY = rect.minY
  let maxX = rect.maxX
  let maxY = rect.maxY

  let path = CGMutablePath()
  path.move(to: CGPoint(x: minX + rTL, y: minY))
  path.addLine(to: CGPoint(x: maxX - rTR, y: minY))
  if rTR > 0 {
    path.addArc(
      center: CGPoint(x: maxX - rTR, y: minY + rTR),
      radius: rTR,
      startAngle: -.pi / 2,
      endAngle: 0,
      clockwise: false
    )
  }
  path.addLine(to: CGPoint(x: maxX, y: maxY - rBR))
  if rBR > 0 {
    path.addArc(
      center: CGPoint(x: maxX - rBR, y: maxY - rBR),
      radius: rBR,
      startAngle: 0,
      endAngle: .pi / 2,
      clockwise: false
    )
  }
  path.addLine(to: CGPoint(x: minX + rBL, y: maxY))
  if rBL > 0 {
    path.addArc(
      center: CGPoint(x: minX + rBL, y: maxY - rBL),
      radius: rBL,
      startAngle: .pi / 2,
      endAngle: .pi,
      clockwise: false
    )
  }
  path.addLine(to: CGPoint(x: minX, y: minY + rTL))
  if rTL > 0 {
    path.addArc(
      center: CGPoint(x: minX + rTL, y: minY + rTL),
      radius: rTL,
      startAngle: .pi,
      endAngle: 1.5 * .pi,
      clockwise: false
    )
  }
  path.closeSubpath()
  return path
}

/// The rect with elliptical corners (tl, tr, br, bl), scaled down together until adjacent radii
/// fit each side (CSS Backgrounds 3 §5.5).
func bakeEllipticalRoundedRectPath(
  in rect: CGRect, _ tl: BakeCornerRadii, _ tr: BakeCornerRadii, _ br: BakeCornerRadii, _ bl: BakeCornerRadii
) -> CGPath {
  let w = rect.width.isFinite ? max(0, rect.width) : 0
  let h = rect.height.isFinite ? max(0, rect.height) : 0
  let clean = { (c: BakeCornerRadii) -> BakeCornerRadii in
    c.x.isFinite && c.y.isFinite && c.x > 0 && c.y > 0 ? c : (0, 0)
  }
  let ctl = clean(tl)
  let ctr = clean(tr)
  let cbr = clean(br)
  let cbl = clean(bl)
  let fit = { (len: CGFloat, sum: CGFloat) -> CGFloat in sum > len ? len / sum : 1 }
  let f = min(fit(w, ctl.x + ctr.x), fit(w, cbl.x + cbr.x), fit(h, ctl.y + cbl.y), fit(h, ctr.y + cbr.y))
  let s = { (c: BakeCornerRadii) -> BakeCornerRadii in c.x > 0 && c.y > 0 ? (c.x * f, c.y * f) : (0, 0) }
  let (a, b, c, d) = (s(ctl), s(ctr), s(cbr), s(cbl))
  let path = CGMutablePath()
  // A quarter ellipse: a unit arc scaled by the radii about the corner's center.
  func corner(_ r: BakeCornerRadii, cx: CGFloat, cy: CGFloat, from: CGFloat) {
    guard r.x > 0 else { return }
    path.addArc(
      center: .zero,
      radius: 1,
      startAngle: from,
      endAngle: from + .pi / 2,
      clockwise: false,
      transform: CGAffineTransform(a: r.x, b: 0, c: 0, d: r.y, tx: cx, ty: cy)
    )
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

/// The border width of each side (`border_widths`: top, right, bottom, left).
func bakeBorderEdgeInsets(_ visual: bake_applied_visual) -> BakeViewEdgeInsets {
  let w = visual.border_widths
  return BakeViewEdgeInsets(
    top: w.0.isFinite ? CGFloat(max(0, w.0)) : 0,
    left: w.3.isFinite ? CGFloat(max(0, w.3)) : 0,
    bottom: w.2.isFinite ? CGFloat(max(0, w.2)) : 0,
    right: w.1.isFinite ? CGFloat(max(0, w.1)) : 0
  )
}

/// `background-clip: padding-box`: the padding box's insets from the border box (each side's
/// border width), or nil when the background fills the border box.
func bakePaddingBoxEdgeInsets(_ visual: bake_applied_visual) -> BakeViewEdgeInsets? {
  guard visual.background_clip == 1, visual.border_width > 0 else { return nil }
  let i = bakeBorderEdgeInsets(visual)
  return i.sum > 0 ? i : nil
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

/// Bit 1 (`0x02`) of `visual.border_curve` marks a spread-only `box-shadow` ring (Tailwind `ring-*`),
/// which paints OUTSIDE the element's border box and is not clipped by the element's own `overflow: hidden`.
@inline(__always)
func bakeIsOuterRing(_ visual: bake_applied_visual) -> Bool {
  (visual.border_curve & 0x02) != 0
}

/// The padding box's corner radii (tl, tr, br, bl) for a view of `bounds`: each outer radius,
/// clamped to the view, less the left / right border horizontally and less the top / bottom
/// border vertically, at least 0 (CSS Backgrounds 3 §4.2, as Chromium shapes it).
func bakePaddingBoxInnerRadii(
  _ outer: (CGFloat, CGFloat, CGFloat, CGFloat), edgeInsets i: BakeViewEdgeInsets, bounds: CGRect
) -> (BakeCornerRadii, BakeCornerRadii, BakeCornerRadii, BakeCornerRadii) {
  let c = { (r: CGFloat, x: CGFloat, y: CGFloat) -> BakeCornerRadii in
    let clamped = bakeClampedRadius(r, bounds: bounds)
    return (max(0, clamped - x), max(0, clamped - y))
  }
  return (
    c(outer.0, i.left, i.top),
    c(outer.1, i.right, i.top),
    c(outer.2, i.right, i.bottom),
    c(outer.3, i.left, i.bottom)
  )
}

/// The padding box of a view of `bounds` with `visual`, as a path in the view's coordinates.
func bakePaddingBoxPath(_ visual: bake_applied_visual, edgeInsets: BakeViewEdgeInsets, bounds: CGRect) -> CGPath {
  let outer = (CGFloat(visual.radius_tl), CGFloat(visual.radius_tr), CGFloat(visual.radius_br), CGFloat(visual.radius_bl))
  let (tl, tr, br, bl) = bakePaddingBoxInnerRadii(outer, edgeInsets: edgeInsets, bounds: bounds)
  return bakeEllipticalRoundedRectPath(in: edgeInsets.inset(bounds), tl, tr, br, bl)
}

/// Builds the even-odd border ring path between the outer border box and the inner padding box.
func bakeBorderRingPath(_ visual: bake_applied_visual, bounds: CGRect) -> CGPath {
  let r = { (v: Float) in bakeClampedRadius(CGFloat(v), bounds: bounds) }
  let ring = CGMutablePath()
  ring.addPath(
    bakeRoundedRectPath(
      in: bounds,
      tl: r(visual.radius_tl),
      tr: r(visual.radius_tr),
      br: r(visual.radius_br),
      bl: r(visual.radius_bl)
    )
  )
  ring.addPath(bakePaddingBoxPath(visual, edgeInsets: bakeBorderEdgeInsets(visual), bounds: bounds))
  return ring
}

/// Builds the even-odd spread-only outer ring path extending outside `bounds` by `visual.border_width`.
func bakeOuterRingPath(_ visual: bake_applied_visual, bounds: CGRect) -> CGPath {
  let w = visual.border_width.isFinite ? max(0, CGFloat(visual.border_width)) : 0
  let clampR = { (v: Float) in bakeClampedRadius(CGFloat(v), bounds: bounds) }
  let tl = clampR(visual.radius_tl)
  let tr = clampR(visual.radius_tr)
  let br = clampR(visual.radius_br)
  let bl = clampR(visual.radius_bl)
  let spread = { (r: CGFloat) in r > 0 ? r + w : 0 }
  let ringPath = CGMutablePath()
  ringPath.addPath(
    bakeRoundedRectPath(
      in: bounds.insetBy(dx: -w, dy: -w),
      tl: spread(tl),
      tr: spread(tr),
      br: spread(br),
      bl: spread(bl)
    )
  )
  ringPath.addPath(bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl))
  return ringPath
}

/// Positioned siblings share the sticky level at z-index zero, so ties follow tree order.
func bakePaintLevel(_ visual: bake_applied_visual) -> CGFloat {
  let aboveFlow = visual.border_curve & 0x04 != 0 && visual.z_index >= 0
  return CGFloat(visual.z_index) + (aboveFlow ? 10 : 0)
}

/// Computes normalized `CAGradientLayer` start and end points from a CSS linear-gradient angle in degrees.
func bakeGradientPoints(angleDeg: Float) -> (start: CGPoint, end: CGPoint) {
  let deg = angleDeg.isFinite ? Double(angleDeg) : 0
  let rad = deg * .pi / 180.0
  let dx = sin(rad) * 0.5
  let dy = -cos(rad) * 0.5
  return (CGPoint(x: 0.5 - dx, y: 0.5 - dy), CGPoint(x: 0.5 + dx, y: 0.5 + dy))
}

func bakeVisualGeometryEqual(_ a: bake_applied_visual, _ b: bake_applied_visual) -> Bool {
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

func bakeTextMetaEqual(_ a: bake_text_meta, _ b: bake_text_meta) -> Bool {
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

func bakeBgSpecsEqual(_ a: bake_bg_image_spec, _ b: bake_bg_image_spec) -> Bool {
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

/// Resolved 2D transform decomposition combining direct CSS transform and sticky offset.
enum BakeViewTransformMode: Equatable, Sendable {
  case identity
  case pureTranslation(dx: CGFloat, dy: CGFloat)
  case affine(CGAffineTransform)
}

/// Pure 2D transform and anchor-point math shared by frame application and direct transforms.
enum BakeViewTransformMath {
  static func anchorPoint(oxPercent: CGFloat, oyPercent: CGFloat) -> CGPoint {
    let ax = oxPercent.isFinite ? oxPercent / 100.0 : 0.5
    let ay = oyPercent.isFinite ? oyPercent / 100.0 : 0.5
    return CGPoint(x: ax, y: ay)
  }

  static func layerPosition(forFrame rect: CGRect, anchor: CGPoint) -> CGPoint {
    CGPoint(
      x: rect.origin.x + rect.size.width * anchor.x,
      y: rect.origin.y + rect.size.height * anchor.y
    )
  }

  static func transformsEqual(_ a: bake_transform2d, _ b: bake_transform2d) -> Bool {
    a.a == b.a && a.b == b.b && a.c == b.c && a.d == b.d && a.tx == b.tx && a.ty == b.ty
  }

  static func isPureTranslation(_ t: bake_transform2d) -> Bool {
    t.a == 1 && t.b == 0 && t.c == 0 && t.d == 1
  }

  static func resolve(transform: bake_transform2d?, stickyOffset: CGPoint) -> BakeViewTransformMode {
    guard let t = transform else {
      if stickyOffset == .zero { return .identity }
      return .pureTranslation(dx: stickyOffset.x, dy: stickyOffset.y)
    }
    if isPureTranslation(t) {
      let dx = CGFloat(t.tx) + stickyOffset.x
      let dy = CGFloat(t.ty) + stickyOffset.y
      return .pureTranslation(dx: dx, dy: dy)
    }
    var affine = CGAffineTransform(
      a: CGFloat(t.a),
      b: CGFloat(t.b),
      c: CGFloat(t.c),
      d: CGFloat(t.d),
      tx: CGFloat(t.tx),
      ty: CGFloat(t.ty)
    )
    if stickyOffset != .zero {
      affine = affine.concatenating(CGAffineTransform(translationX: stickyOffset.x, y: stickyOffset.y))
    }
    return .affine(affine)
  }
}

/// Pure CSS `background-image` tile size, origin, and tiling bounds calculation.
struct BakeViewBackgroundImageLayout: Equatable, Sendable {
  let tileSize: CGSize
  let origin: CGPoint
  let startX: CGFloat
  let endX: CGFloat
  let startY: CGFloat
  let endY: CGFloat
  let repeatX: Bool
  let repeatY: Bool

  static func compute(
    spec: bake_bg_image_spec,
    naturalSize: CGSize,
    bounds: CGRect,
    borderInsets: BakeViewEdgeInsets = .zero
  ) -> BakeViewBackgroundImageLayout? {
    let bw = bounds.width
    let bh = bounds.height
    let natW = naturalSize.width
    let natH = naturalSize.height
    guard bw.isFinite, bh.isFinite, natW.isFinite, natH.isFinite,
          bw > 0, bh > 0, natW > 0, natH > 0
    else { return nil }

    // CSS `background-origin` defaults to `padding-box` (inset by border widths), while
    // `background-clip` defaults to `border-box` (`bounds`).
    let areaW = max(0, bw - borderInsets.left - borderInsets.right)
    let areaH = max(0, bh - borderInsets.top - borderInsets.bottom)
    guard areaW > 0, areaH > 0 else { return nil }

    let tileSize: CGSize = switch spec.size_mode {
    case UInt8(BAKE_BG_SIZE_COVER):
      {
        let s = max(areaW / natW, areaH / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    case UInt8(BAKE_BG_SIZE_CONTAIN):
      {
        let s = min(areaW / natW, areaH / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    default:
      {
        let wAuto = spec.width_auto != 0
        let hAuto = spec.height_auto != 0
        if !wAuto && !hAuto {
          return CGSize(
            width: max(0, CGFloat(spec.width_pct) * areaW + CGFloat(spec.width_px)),
            height: max(0, CGFloat(spec.height_pct) * areaH + CGFloat(spec.height_px))
          )
        } else if !wAuto {
          let tw = max(0, CGFloat(spec.width_pct) * areaW + CGFloat(spec.width_px))
          return CGSize(width: tw, height: tw * (natH / natW))
        } else if !hAuto {
          let th = max(0, CGFloat(spec.height_pct) * areaH + CGFloat(spec.height_px))
          return CGSize(width: th * (natW / natH), height: th)
        } else {
          return CGSize(width: natW, height: natH)
        }
      }()
    }

    let tw = tileSize.width
    let th = tileSize.height
    guard tw.isFinite, th.isFinite, tw > 0.5, th > 0.5 else { return nil }

    let ox = borderInsets.left + (areaW - tw) * CGFloat(spec.pos_x_pct) + CGFloat(spec.pos_x_px)
    let oy = borderInsets.top + (areaH - th) * CGFloat(spec.pos_y_pct) + CGFloat(spec.pos_y_px)
    guard ox.isFinite, oy.isFinite else { return nil }
    let repeatX = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_X)) != 0
    let repeatY = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_Y)) != 0

    let startX = repeatX ? (ox - ceil(ox / tw) * tw) : ox
    let endX = repeatX ? bw : (ox + tw)
    let startY = repeatY ? (oy - ceil(oy / th) * th) : oy
    let endY = repeatY ? bh : (oy + th)

    return BakeViewBackgroundImageLayout(
      tileSize: tileSize,
      origin: CGPoint(x: ox, y: oy),
      startX: startX,
      endX: endX,
      startY: startY,
      endY: endY,
      repeatX: repeatX,
      repeatY: repeatY
    )
  }

  func tileRects() -> [CGRect] {
    var rects: [CGRect] = []
    let tw = tileSize.width
    let th = tileSize.height
    var y = startY
    while y < endY {
      var x = startX
      while x < endX {
        rects.append(CGRect(x: x, y: y, width: tw, height: th))
        x += tw
      }
      y += th
    }
    return rects
  }
}

/// Pure `object-fit` / `object-position` / content-inset layout calculation for `BakeImageView`.
struct BakeViewImageContentLayout: Equatable, Sendable {
  let clipFrame: CGRect
  let clipCornerRadius: CGFloat
  let imageFrame: CGRect

  static func compute(
    spec: bake_image_spec,
    bounds: CGRect,
    naturalSize: CGSize?,
    outerCornerRadius: CGFloat
  ) -> BakeViewImageContentLayout {
    let bw = bounds.width.isFinite ? max(0, bounds.width) : 0
    let bh = bounds.height.isFinite ? max(0, bounds.height) : 0
    let il = bakeClamped(spec.inset_left.isFinite ? CGFloat(spec.inset_left) : 0, to: 0...bw)
    let it = bakeClamped(spec.inset_top.isFinite ? CGFloat(spec.inset_top) : 0, to: 0...bh)
    let ir = bakeClamped(spec.inset_right.isFinite ? CGFloat(spec.inset_right) : 0, to: 0...max(0, bw - il))
    let ib = bakeClamped(spec.inset_bottom.isFinite ? CGFloat(spec.inset_bottom) : 0, to: 0...max(0, bh - it))
    let cw = max(0, bw - il - ir)
    let ch = max(0, bh - it - ib)

    let maxInset = max(max(il, it), max(ir, ib))
    let clipFrame = CGRect(x: il, y: it, width: cw, height: ch)
    let clipCornerRadius = max(0, outerCornerRadius - maxInset)

    guard let naturalSize,
          cw > 0,
          ch > 0,
          naturalSize.width.isFinite,
          naturalSize.height.isFinite,
          naturalSize.width > 0,
          naturalSize.height > 0
    else {
      return BakeViewImageContentLayout(
        clipFrame: clipFrame,
        clipCornerRadius: clipCornerRadius,
        imageFrame: CGRect(origin: .zero, size: clipFrame.size)
      )
    }

    let natW = naturalSize.width
    let natH = naturalSize.height
    let fitMode = spec.object_fit & 0x7F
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

    let dx = (cw - drawSize.width) * CGFloat(spec.pos_x_pct) + CGFloat(spec.pos_x_px)
    let dy = (ch - drawSize.height) * CGFloat(spec.pos_y_pct) + CGFloat(spec.pos_y_px)
    return BakeViewImageContentLayout(
      clipFrame: clipFrame,
      clipCornerRadius: clipCornerRadius,
      imageFrame: CGRect(x: dx, y: dy, width: drawSize.width, height: drawSize.height)
    )
  }
}
