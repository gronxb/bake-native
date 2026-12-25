#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// Stable TextInput handle until the first control patch supplies the multiline flag.
@MainActor
final class BakeHostLeaf: BakeView {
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
    if let visual {
      (target as? BakeFramedView)?.applyVisual(visual)
      target.applyPointerEvents(visual.border_curve, nil)
    }
    if let directOpacity { target.layer.opacity = directOpacity }
    if let (matrix, ox, oy) = pendingTransform {
      BakeNativeUIKitHost.transform(target, matrix, ox, oy)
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
  return (raw as? BakeHostLeaf)?.mounted ?? raw
}
#endif
