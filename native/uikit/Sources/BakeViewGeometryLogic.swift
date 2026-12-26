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

/// Nine-level CSS font weight quantization for the weights of the system font.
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

/// The size a font is made with. The core keeps a `font-size` as a `Float`, so two sizes that are the same there are one.
@inline(__always)
func bakeFontSize(_ size: CGFloat) -> Float {
  let size = Float(size)
  return size.isFinite ? max(1, size) : 1
}

/// Packs the bits of the font size, numeric variant bits, weight and italic bit into a cache key. Nothing is rounded:
/// layout and drawing would else get the size that came first (#620), and a family can draw 500 and 501 with
/// different files.
@inline(__always)
func bakeFontCacheKey(
  size: CGFloat,
  weight: UInt16,
  italic: Bool,
  fontVariantNumeric: UInt8 = 0
) -> UInt64 {
  let sizeBits = UInt64(bakeFontSize(size).bitPattern)
  let numericBits = UInt64(fontVariantNumeric & BakeFontVariantNumeric.supportedMask)
  return (sizeBits << 25) | (numericBits << 17) | (UInt64(weight) << 1) | (italic ? 1 : 0)
}

/// Platform-independent edge insets value type mirroring `UIEdgeInsets`.
struct BakeViewEdgeInsets: Equatable, Sendable {
  var top: CGFloat
  var left: CGFloat
  var bottom: CGFloat
  var right: CGFloat

  static let zero = BakeViewEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)

  var sum: CGFloat { top + left + bottom + right }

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

extension bake_applied_visual {
  var cornerRadii: (tl: CGFloat, tr: CGFloat, br: CGFloat, bl: CGFloat) {
    (CGFloat(radius_tl), CGFloat(radius_tr), CGFloat(radius_br), CGFloat(radius_bl))
  }

  /// All four corners agree within the sub-hundredth-point threshold.
  var hasUniformCornerRadii: Bool {
    let (tl, tr, br, bl) = cornerRadii
    return abs(tl - tr) < 0.01 && abs(tr - br) < 0.01 && abs(br - bl) < 0.01
  }
}

/// Builds a clockwise rounded-rectangle `CGPath` with independent corner radii.
func bakeRoundedRectPath(in rect: CGRect, tl: CGFloat, tr: CGFloat, br: CGFloat, bl: CGFloat) -> CGPath {
  bakeEllipticalRoundedRectPath(in: rect, (tl, tl), (tr, tr), (br, br), (bl, bl))
}

/// The display list supplies fitted horizontal and vertical corner radii.
func bakeEllipticalRoundedRectPath(
  in rect: CGRect, _ tl: BakeCornerRadii, _ tr: BakeCornerRadii, _ br: BakeCornerRadii, _ bl: BakeCornerRadii
) -> CGPath {
  let (a, b, c, d) = (tl, tr, br, bl)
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

struct BakeBorderPaint {
  var contour = SIMD8<Float>.zero
  var stroke = SIMD4<Float>.zero
  var dash = SIMD2<Float>.zero
  var unequal = false
  /// How far the line between two sides goes beyond the padding box, x and y for each corner
  /// clockwise from the top left (`BORDER_JOINS`).
  var joins = SIMD8<Float>.zero

  /// The part of `bounds` in which `side` (top, right, bottom, left) paints the border. `inner` is the
  /// padding box.
  func sidePath(_ side: Int, in bounds: CGRect, inner: CGRect) -> CGPath {
    func corner(_ i: Int, _ rect: CGRect, x: CGFloat = 0, y: CGFloat = 0) -> CGPoint {
      CGPoint(x: i == 1 || i == 2 ? rect.maxX - x : rect.minX + x, y: i >= 2 ? rect.maxY - y : rect.minY + y)
    }
    func join(_ i: Int) -> CGPoint {
      corner(i, inner, x: CGFloat(joins[2 * i]), y: CGFloat(joins[2 * i + 1]))
    }
    let next = (side + 1) % 4
    let path = CGMutablePath()
    path.addLines(between: [corner(side, bounds), corner(next, bounds), join(next), join(side)])
    path.closeSubpath()
    return path
  }

  func path(in bounds: CGRect) -> CGPath {
    func corner(_ i: Int) -> BakeCornerRadii {
      (CGFloat(contour[i]), CGFloat(contour[i + 1]))
    }
    return bakeEllipticalRoundedRectPath(in: bounds, corner(0), corner(2), corner(4), corner(6))
  }

  func strokePath(in bounds: CGRect) -> CGPath {
    bakeRoundedRectPath(in: bounds, tl: CGFloat(stroke.x), tr: CGFloat(stroke.y),
                        br: CGFloat(stroke.z), bl: CGFloat(stroke.w))
  }

  func ring(_ visual: bake_applied_visual, bounds: CGRect, edge: CGRect) -> CGPath {
    let (tl, tr, br, bl) = visual.cornerRadii
    let path = CGMutablePath()
    path.addPath(bakeRoundedRectPath(in: bounds, tl: tl, tr: tr, br: br, bl: bl))
    path.addPath(self.path(in: edge))
    return path
  }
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
    && a.background_clip == b.background_clip
    && a.border_widths == b.border_widths
    && a.shadow.color_argb == b.shadow.color_argb
    && a.shadow.offset_x == b.shadow.offset_x
    && a.shadow.offset_y == b.shadow.offset_y
    && a.shadow.radius == b.shadow.radius
    && a.shadow.opacity == b.shadow.opacity
    && a.shadow.elevation == b.shadow.elevation
    && a.gradient.stop_count == b.gradient.stop_count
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
