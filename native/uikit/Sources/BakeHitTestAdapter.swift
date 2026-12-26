#if canImport(UIKit)
import UIKit

@MainActor
func bakeHitTest(
  container: UIView,
  point: CGPoint,
  with event: UIEvent?,
  passesPointerThrough: Bool,
  resolveChildHit: ((UIView) -> UIView)? = nil
) -> UIView? {
  if container.isHidden || !container.isUserInteractionEnabled || container.alpha <= 0.01 {
    return nil
  }
  return BakeHitTestLogic.hitTest(
    container: container,
    inside: container.point(inside: point, with: event),
    clips: container.clipsToBounds,
    showsChildren: container.bounds.inset(by: bakeClipInsets(of: container)).contains(point),
    passesPointerThrough: passesPointerThrough,
    subviews: container.subviews
  ) { child in
    guard let target = bakeHitChild(child, of: container, at: point, with: event) else { return nil }
    return resolveChildHit?(target) ?? target
  }
}

/// What a touch at `point` of `container` hits in `child`. Nothing, if that is `child` itself and its style has
/// `pointer-events: none`. It does not ask whether `container` takes touches: a label without a press does not, and
/// still hands them to the images in it.
@MainActor
func bakeHitChild(_ child: UIView, of container: UIView, at point: CGPoint, with event: UIEvent?) -> UIView? {
  guard let hit = child.hitTest(child.convert(point, from: container), with: event), !child.bakeLeaves(hit) else {
    return nil
  }
  return hit
}

@MainActor
extension UIView {
  /// Whether `pointer-events: none` of this view gives up `hit`, a view that UIKit found in it: the parts of a system
  /// view belong to it, another view of the page inside it does not. `BakeView`, `BakeText` and `BakeScrollView` look
  /// at their own value and are never asked to. Without the value this is one lookup.
  func bakeLeaves(_ hit: UIView) -> Bool {
    guard bakeAuxState(for: self, create: false)?.passesPointerThrough == true else { return false }
    var part: UIView? = hit
    while let view = part, view !== self {
      if view is BakeFramedView || view is BakeNativeCustomView { return false }
      part = view.superview
    }
    return part != nil
  }
}
#endif
