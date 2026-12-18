#if canImport(UIKit)
import UIKit

/// Thin UIKit adapter that applies `BakeHitTestLogic` z-ordered hit-testing to a container view.
/// Respects `clipsToBounds` (`overflow: visible` vs clip), `layer.zPosition` ordering with reverse
/// DOM tie-breaking, and `passesPointerThrough` (`pointer-events: none | box-none`).
@MainActor
func bakeZOrderedHitTest(
  container: UIView,
  point: CGPoint,
  with event: UIEvent?,
  passesPointerThrough: Bool,
  isRootContainer: Bool = false,
  resolveChildHit: ((UIView) -> UIView)? = nil
) -> UIView? {
  _ = isRootContainer
  if container.isHidden || !container.isUserInteractionEnabled || container.alpha <= 0.01 {
    return nil
  }
  let inside = container.point(inside: point, with: event)
  if !inside && container.clipsToBounds {
    return nil
  }
  let children = container.subviews
  let order = BakeHitTestLogic.partitionFrontToBack(zPositions: children.map { $0.layer.zPosition })

  for idx in order.nonNegative {
    let sub = children[idx]
    if let hit = sub.hitTest(sub.convert(point, from: container), with: event) {
      return resolveChildHit?(hit) ?? hit
    }
  }

  for idx in order.negative {
    let sub = children[idx]
    if let hit = sub.hitTest(sub.convert(point, from: container), with: event) {
      return resolveChildHit?(hit) ?? hit
    }
  }

  return (inside && !passesPointerThrough) ? container : nil
}
#endif
