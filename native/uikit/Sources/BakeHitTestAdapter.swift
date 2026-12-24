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
    guard let target = child.hitTest(child.convert(point, from: container), with: event) else { return nil }
    return resolveChildHit?(target) ?? target
  }
}
#endif
