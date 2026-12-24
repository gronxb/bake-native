import CBakeNativeRust
import CoreGraphics

/// How a view keeps its children out of its border: `overflow` clips at the padding edge (CSS
/// Overflow 3), `clipsToBounds` at the outside of the border. The core has one clip flag for both
/// axes, so a box that clips on one axis is drawn as one that clips on both.
enum BakeClipBorder: Equatable, Sendable {
  /// It clips nothing, has no border, or needs `behind` where that cannot be drawn. Also a dashed or
  /// dotted border: the style checks refuse one (`css-border-style`), so only its old drawing knows gaps.
  case plain
  /// An opaque border above the children hides what lies under it.
  case above
  /// Children would show through the border: it is drawn behind the view, and a mask cuts them.
  case behind

  /// `colors`: the color of each side (top, right, bottom, left) when they are not all `border_argb`.
  /// `drawsBehind`: whether all that the box paints can go behind the view.
  static func resolve(
    _ visual: bake_applied_visual, clips: Bool, colors: SIMD4<UInt32>?, drawsBehind: Bool
  ) -> BakeClipBorder {
    guard clips, visual.hasInnerBorder, visual.border_style & 15 == 0 else { return .plain }
    let sides = colors ?? SIMD4(repeating: visual.border_argb)
    let w = visual.border_widths
    let widths = SIMD4(w.0, w.1, w.2, w.3)
    if (0..<4).allSatisfy({ widths[$0] <= 0 || sides[$0] >> 24 == 255 }) { return .above }
    // Two layers that are faded one by one show each other, so a faded box keeps its border.
    return drawsBehind && visual.opacity >= 1 ? .behind : .plain
  }
}

extension bake_applied_visual {
  /// A border inside the box. Style 3 is `none`, which can come with a width, and bit 1 of `border_curve`
  /// is a ring around the box.
  var hasInnerBorder: Bool { border_width > 0 && border_style & 15 != 3 && border_curve & 2 == 0 }

  /// The border has the same width on all four sides.
  var hasEqualBorder: Bool {
    let w = border_widths
    return w.0 == w.1 && w.1 == w.2 && w.2 == w.3
  }
}

#if canImport(UIKit)
import UIKit

/// Above every child: `z-index` is an `Int32`. The border needs no new place when children come or move.
let bakeAboveChildrenZ: CGFloat = 4_294_967_296

/// The background and border of a view whose border shows what is behind it, in the layer of the
/// superview right below the view, and the mask that cuts the view at its padding edge.
@MainActor
final class BakeClipBackdrop {
  /// Whether any view ever had one: until then no insertion looks for them.
  private(set) static var inUse = false

  let layer = CALayer()
  let mask = CAShapeLayer()
  private var border: CAShapeLayer?
  private var visual = bake_applied_visual()
  private var paint = BakeBorderPaint()
  private var size = CGSize(width: -1, height: -1)

  init() {
    layer.actions = bakeDisabledLayerActions
    mask.actions = bakeDisabledLayerActions
    Self.inUse = true
  }

  /// `ownsColor`: the background runs under the border. `sided`: the side layers draw the border.
  func apply(_ visual: bake_applied_visual, paint: BakeBorderPaint, elliptical: Bool, ownsColor: Bool, sided: Bool) {
    self.visual = visual
    self.paint = paint
    size = CGSize(width: -1, height: -1)
    layer.backgroundColor = ownsColor ? bakeColor(visual.bg_argb).cgColor : nil
    let color = bakeColor(visual.border_argb).cgColor
    let shown = visual.border_argb >> 24 != 0 && !sided
    let simple = visual.hasEqualBorder && visual.hasUniformCornerRadii && !elliptical
    layer.borderWidth = shown && simple ? CGFloat(visual.border_width) : 0
    layer.borderColor = color
    guard shown && !simple else {
      border?.removeFromSuperlayer()
      border = nil
      return
    }
    let shape = border ?? CAShapeLayer()
    if border == nil {
      shape.actions = bakeDisabledLayerActions
      shape.fillRule = .evenOdd
      layer.addSublayer(shape)
      border = shape
    }
    shape.fillColor = color
  }

  /// `hidden`: an effects bitmap behind the view draws the box.
  func place(under view: UIView, hidden: Bool) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let box = CGRect(origin: .zero, size: view.bounds.size)
    let insets = bakeBorderInsets(visual)
    if size != box.size {
      size = box.size
      let inner = CGRect(
        x: 0, y: 0,
        width: max(0, box.width - insets.left - insets.right), height: max(0, box.height - insets.top - insets.bottom)
      )
      mask.bounds = inner
      mask.path = paint.path(in: inner)
      border?.frame = box
      border?.path = paint.ring(visual, bounds: box, edge: box.inset(by: insets))
    }
    // The mask lies in the scrolled coordinates of the view, and stays on its visible box.
    mask.anchorPoint = .zero
    mask.position = CGPoint(x: view.bounds.minX + insets.left, y: view.bounds.minY + insets.top)
    if let parent = view.superview {
      if layer.superlayer !== parent.layer {
        bakeAuxState(for: parent, create: true)?.holdsClipBackdrops = true
        insert(under: view, in: parent)
      }
      layer.anchorPoint = view.layer.anchorPoint
      layer.bounds = box
      layer.position = view.layer.position
      layer.transform = view.layer.transform
      layer.zPosition = view.layer.zPosition
      layer.opacity = view.layer.opacity
      layer.cornerRadius = view.layer.cornerRadius
      layer.cornerCurve = view.layer.cornerCurve
      layer.isHidden = hidden || view.isHidden
    } else {
      layer.removeFromSuperlayer()
    }
    CATransaction.commit()
  }

  func insert(under view: UIView, in parent: UIView) {
    parent.layer.insertSublayer(layer, below: view.layer)
  }
}

@MainActor
extension UIView {
  var bakeClipBorder: BakeClipBorder { bakeAuxState(for: self, create: false)?.clipBorder ?? .plain }
  var bakeClipBackdrop: BakeClipBackdrop? { bakeAuxState(for: self, create: false)?.clipBackdrop }

  /// The way `visual` is drawn on this view.
  func bakeResolveClipBorder(_ visual: bake_applied_visual) -> BakeClipBorder {
    let isList = self is BakeCollectionList
    guard isList || self is BakeView || self is BakeScrollView else { return .plain }
    return .resolve(
      visual, clips: isList || visual.overflow_clip != 0,
      colors: bakeAuxState(for: self, create: false)?.edgePaint?.colors,
      drawsBehind: (self as? BakeView)?.paintsOnlyLayers ?? true
    )
  }

  /// Whether another opacity, background image or effects bitmap changes the way `visual` is drawn.
  func bakeClipBorderIsStale(_ visual: bake_applied_visual) -> Bool {
    visual.border_width > 0 && bakeResolveClipBorder(visual) != bakeClipBorder
  }
}

/// Sets how `view` draws its border and returns it. Makes or drops the backdrop and the mask.
@MainActor
func bakeSyncClipBorder(_ view: UIView, _ visual: bake_applied_visual) -> BakeClipBorder {
  let next = view.bakeResolveClipBorder(visual)
  let cuts = visual.hasInnerBorder && (visual.overflow_clip != 0 || view is BakeCollectionList)
  guard let state = bakeAuxState(for: view, create: cuts) else { return .plain }
  state.clipBorder = next
  state.clipInsets = cuts ? bakeBorderInsets(visual) : .zero
  state.scrollerVisual = cuts && view is UIScrollView ? visual : nil
  guard next == .behind else {
    if let old = state.clipBackdrop {
      old.layer.removeFromSuperlayer()
      old.layer.mask = nil
      if view.layer.mask === old.mask { view.layer.mask = nil }
      state.clipBackdrop = nil
    }
    bakePlaceEdgeLayers(of: view)
    return next
  }
  let backdrop = state.clipBackdrop ?? BakeClipBackdrop()
  state.clipBackdrop = backdrop
  if view.layer.mask !== backdrop.mask { view.layer.mask = backdrop.mask }
  backdrop.apply(
    visual, paint: state.borderPaint, elliptical: state.verticalRadii != nil,
    ownsColor: bakePaddingBoxInsets(visual) == nil, sided: state.edgePaint != nil
  )
  bakePlaceEdgeLayers(of: view)
  return next
}

/// The border of a faded scroll view or list can be drawn another way. A box does this itself.
@MainActor
func bakeSyncScrollerOpacity(_ view: UIView, _ opacity: Float) {
  guard let state = bakeAuxState(for: view, create: false), var visual = state.scrollerVisual else { return }
  visual.opacity = opacity
  state.scrollerVisual = visual
  if view.bakeClipBorderIsStale(visual) { view.bakeFramedViewExceptBoxAndText?.applyVisual(visual) }
}

@MainActor
func bakeLayoutClipBackdrop(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false), let backdrop = state.clipBackdrop else { return }
  backdrop.place(under: view, hidden: state.effectsHostLayer != nil)
}

/// Puts the four side layers above or below the children, or behind the view, on its visible box.
@MainActor
func bakePlaceEdgeLayers(of view: UIView) {
  guard let state = bakeAuxState(for: view, create: false), let layers = state.edgeLayers else { return }
  let host = state.clipBackdrop?.layer ?? view.layer
  let origin = state.clipBackdrop == nil ? view.bounds.origin : .zero
  CATransaction.begin()
  CATransaction.setDisableActions(true)
  for layer in layers {
    if layer.superlayer !== host { host.addSublayer(layer) }
    layer.zPosition = state.clipBorder == .above ? bakeAboveChildrenZ : -999
    layer.frame = CGRect(origin: origin, size: layer.bounds.size)
  }
  CATransaction.commit()
}

/// UIKit puts `child` right below the next view, so over the backdrop of that one.
@MainActor
func bakeRestoreClipBackdrops(around child: UIView, in parent: UIView) {
  guard BakeClipBackdrop.inUse,
        bakeAuxState(for: parent, create: false)?.holdsClipBackdrops == true else { return }
  let views = parent.subviews
  guard let at = views.firstIndex(where: { $0 === child }) else { return }
  for view in views[at...].prefix(2) {
    if let backdrop = view.bakeClipBackdrop, backdrop.layer.superlayer === parent.layer {
      backdrop.insert(under: view, in: parent)
    }
  }
}
#endif
