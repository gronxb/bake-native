#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// A stable retained handle for kinds whose concrete UIKit class is selected after create_view.
/// Editors resolve on their first control patch. Older hosts may also defer chrome.
@MainActor
final class BakeVNextLeaf: BakeView {
  var mounted: UIView?
  var visual: bake_applied_visual?
  var textStyle: bake_text_meta?
  var payload: String?
  var pendingTransform: (BakeTransform2D, Float, Float)?
  var directOpacity: Float?
  var pendingA11y: (BakeA11yDescriptor, String?)?

  func mount(_ kind: UInt32, using host: BakeUIKitHost) -> UIView {
    if let mounted { return mounted }
    let target = host.createView(kind: kind)
    mounted = target
    host.applyFrame(target, bakeLayoutFrame)
    if let visual { (target as? BakeFramedView)?.applyVisual(visual) }
    if let directOpacity { target.layer.opacity = directOpacity }
    if let (matrix, ox, oy) = pendingTransform {
      BakeVNextUIKitHost.transform(target, matrix, ox, oy)
    }
    if let textStyle {
      (target as? BakeTextInput)?.applyTextStyle(textStyle)
      (target as? BakeTextArea)?.applyTextStyle(textStyle)
    }
    if let payload { Self.apply(payload, to: target) }
    if let (descriptor, hint) = pendingA11y {
      host.applyA11y(view: target, descriptor: descriptor, hint: hint)
    }
    self.payload = nil
    pendingA11y = nil
    if let parent = superview {
      parent.insertSubview(target, belowSubview: self)
      removeFromSuperview()
    }
    return target
  }

  static func apply(_ payload: String, to target: UIView) {
    switch target {
    case let header as BakeHeaderView: header.applyPayload(payload)
    case let tabs as BakeTabBarView: tabs.applyPayload(payload)
    case let field as BakeTextInput: field.applyPayload(payload)
    case let area as BakeTextArea: area.applyPayload(payload)
    default: break
    }
  }
}

@MainActor
func bakeMountedView(_ handle: UnsafeMutableRawPointer) -> UIView {
  let raw = Unmanaged<UIView>.fromOpaque(handle).takeUnretainedValue()
  return (raw as? BakeVNextLeaf)?.mounted ?? raw
}

extension BakeUIKitHost {
  func resolveNativeChrome() {
    let pending = pendingChrome
    pendingChrome.removeAll(keepingCapacity: true)
    for box in pending {
      guard let leaf = box.view as? BakeVNextLeaf, let node = findNode(for: leaf) else { continue }
      let kind = bake_vnext_node_view_kind(node)
      guard kind == BAKE_VIEW_KIND_HEADER || kind == BAKE_VIEW_KIND_TABBAR else { continue }
      let target = leaf.mount(kind, using: self)
      viewToNode.removeValue(forKey: ObjectIdentifier(leaf))
      viewToNode[ObjectIdentifier(target)] = node
    }
  }
}
#endif
