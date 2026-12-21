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
  func hit(_ sub: UIView) -> UIView? {
    guard let target = sub.hitTest(sub.convert(point, from: container), with: event) else { return nil }
    return resolveChildHit?(target) ?? target
  }
  if container.bakeUsesCorePaintOrder {
    for child in children.reversed() {
      if let target = hit(child) { return target }
    }
  } else {
    let order = BakeHitTestLogic.partitionFrontToBack(zPositions: children.map { $0.layer.zPosition })
    for idx in order.nonNegative {
      if let target = hit(children[idx]) { return target }
    }
    for idx in order.negative {
      if let target = hit(children[idx]) { return target }
    }
  }

  return (inside && !passesPointerThrough) ? container : nil
}

@MainActor
private var bakeSyncingNegativeZContainers = Set<ObjectIdentifier>()

/// Whether `bakeSyncNegativeZSubviewOrder` is actively reordering `parent`'s subviews.
/// UIKit calls `didAddSubview(_:)` re-entrantly when `insertSubview(_:belowSubview:)` moves an
/// already-attached subview; containers check this to skip duplicate bookkeeping.
@MainActor
func bakeIsSyncingNegativeZSubviewOrder(in parent: UIView) -> Bool {
  bakeSyncingNegativeZContainers.contains(ObjectIdentifier(parent))
}

/// Clears `bakeHasNegativeZContentSubview` on `parent` when its last negative-`zPosition`
/// content subview is removed. Zero overhead when `parent` has no negative-z content subviews.
@MainActor
func bakeNoteRemovingSubview(_ subview: UIView, from parent: UIView) {
  guard parent.bakeHasNegativeZContentSubview,
        !(subview is BakeDecorationView),
        subview.layer.zPosition < 0 else {
    return
  }
  parent.bakeHasNegativeZContentSubview = parent.subviews.contains {
    $0 !== subview && !($0 is BakeDecorationView) && $0.layer.zPosition < 0
  }
}

/// Reorders negative-`zPosition` content subviews in `parent` so they precede non-negative
/// content subviews in ascending `zPosition` order, while keeping `BakeDecorationView`s at
/// the very back and preserving non-negative content subviews in DOM order.
///
/// XCUITest determines element occlusion from `UIView.subviews` index order (later subviews
/// cover earlier ones) rather than `CALayer.zPosition` or `hitTest`. Moving negative-z
/// content subviews behind non-negative siblings aligns UIKit's subview hierarchy with CSS
/// back-to-front stacking without overriding `accessibilityElements`.
@MainActor
func bakeSyncNegativeZSubviewOrder(in parent: UIView) {
  guard !parent.bakeUsesCorePaintOrder else { return }
  let parentId = ObjectIdentifier(parent)
  guard !bakeSyncingNegativeZContainers.contains(parentId) else { return }
  let children = parent.subviews
  var hasNegativeContent = false
  for child in children where !(child is BakeDecorationView) {
    if child.layer.zPosition < 0 {
      hasNegativeContent = true
      break
    }
  }
  parent.bakeHasNegativeZContentSubview = hasNegativeContent
  guard hasNegativeContent, children.count > 1 else { return }

  let items = children.map {
    BakeHitTestLogic.SubviewOrderItem(
      zPosition: $0.layer.zPosition,
      isDecoration: $0 is BakeDecorationView
    )
  }
  guard let targetOrder = BakeHitTestLogic.reorderNegativeZContentSubviews(items) else {
    return
  }

  bakeSyncingNegativeZContainers.insert(parentId)
  defer { bakeSyncingNegativeZContainers.remove(parentId) }

  var leadingFixed = 0
  while leadingFixed < targetOrder.count && targetOrder[leadingFixed] == leadingFixed {
    leadingFixed += 1
  }
  if let firstNonNegPos = targetOrder.firstIndex(where: { idx in
    !items[idx].isDecoration && items[idx].zPosition >= 0
  }) {
    let anchor = children[targetOrder[firstNonNegPos]]
    for i in leadingFixed..<firstNonNegPos {
      parent.insertSubview(children[targetOrder[i]], belowSubview: anchor)
    }
  } else {
    for i in stride(from: targetOrder.count - 2, through: leadingFixed, by: -1) {
      parent.insertSubview(children[targetOrder[i]], belowSubview: children[targetOrder[i + 1]])
    }
  }
}

/// Applies `zPosition` to `view` and synchronizes its superview's subview ordering whenever
/// `view` enters, changes within, or leaves negative `zPosition`.
@MainActor
func bakeApplyZPosition(_ nextZ: CGFloat, to view: UIView) {
  let prevZ = view.layer.zPosition
  view.layer.zPosition = nextZ
  if (nextZ < 0 || prevZ < 0), let superview = view.superview {
    bakeSyncNegativeZSubviewOrder(in: superview)
  }
}
#endif
