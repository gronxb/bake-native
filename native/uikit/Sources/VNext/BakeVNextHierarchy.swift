#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension BakeVNextUIKitHost {
  func create(kind: BakeHostNodeKind, customType: UInt32) -> UIView {
    switch UInt32(kind) {
    case BAKE_HOST_TEXT: return BakeVNextText()
    case BAKE_HOST_IMAGE:
      let image = BakeImageView()
      image.bundleDirectory = bundleDirectory
      return image
    case BAKE_HOST_SCROLL_VIEW: return BakeScrollView()
    case BAKE_HOST_LIST:
      let list = BakeCollectionList()
      lists.add(list)
      return list
    case BAKE_HOST_TEXT_INPUT: return BakeVNextInput()
    case BAKE_HOST_SWITCH: return UISwitch()
    case BAKE_HOST_SLIDER: return BakeVNextSlider()
    case BAKE_HOST_ACTIVITY_INDICATOR:
      let indicator = UIActivityIndicatorView(style: .medium)
      indicator.startAnimating()
      return indicator
    case BAKE_HOST_MODAL: return BakeModalView()
    case BAKE_HOST_SVG: return BakeSvgView()
    case BAKE_HOST_WEB_VIEW: return BakeWebView()
    case BAKE_HOST_CUSTOM:
      if let registered = BakeNativeCustomViewRegistry.shared.create(typeId: customType) {
        return registered
      }
      switch customType {
      case BAKE_CUSTOM_TYPE_CHART: return BakeChartView()
      case BAKE_CUSTOM_TYPE_SVG: return BakeSvgView()
      case BAKE_CUSTOM_TYPE_SWIFTUI: return BakeSwiftUIHostView()
      case BAKE_CUSTOM_TYPE_CANVAS: return UIImageView()
      case BAKE_CUSTOM_TYPE_VIDEO:
        let video = BakeVideoView()
        video.bundleDirectory = bundleDirectory
        return video
      case BakeWebView.customTypeId, BakeNativeCustomViewRegistry.typeId(for: "WebView"):
        return BakeWebView()
      case BakeCameraView.customTypeId, BakeNativeCustomViewRegistry.typeId(for: "CameraView"):
        return BakeCameraView()
      default: return BakeView()
      }
    default: return BakeView()
    }
  }

  func insert(_ child: UIView, into parent: UIView, at index: Int) {
    defer { refreshSticky(in: child) }
    if let list = parent as? BakeCollectionList {
      slots.setObject(list, forKey: child)
      list.registerSlot(child, at: index)
      return
    }
    let container = (parent as? BakeNativeChildContainer)?.contentView(forChildAt: index) ?? parent
    let position = container === parent ? index : 0
    let siblings = container.subviews.lazy.filter { $0 !== child && !($0 is BakeDecorationView) }
    if let before = siblings.dropFirst(position).first {
      container.insertSubview(child, belowSubview: before)
    } else {
      container.addSubview(child)
    }
    (container as? BakeScrollView)?.markContentSizeDirty()
  }

  func remove(_ child: UIView, from parent: UIView) {
    defer { refreshSticky(in: child) }
    if let list = parent as? BakeCollectionList {
      slots.removeObject(forKey: child)
      list.unregisterSlot(child)
      return
    }
    child.removeFromSuperview()
    (parent as? BakeScrollView)?.markContentSizeDirty()
  }

  func applyFrame(_ v: UIView, _ rect: CGRect) {
    v.bakeLayoutFrame = rect
    let list = slots.object(forKey: v)
    let frame = list == nil ? rect : CGRect(origin: .zero, size: rect.size)
    if let framed = v as? BakeFramedView { framed.applyFrame(frame) }
    else { bakeApplyFrame(v, frame) }
    (v.superview as? BakeScrollView)?.markContentSizeDirty()
    list?.onSlotMeasuredExtent(v, size: rect.size)
  }

  struct StickyBinding {
    let constraint: BakeStickyConstraint
    weak var owner: BakeScrollView?
  }

  // A subtree move can change the outermost scroll view even when the nearest
  // one stays put. Retain the constraint while waiting for a new ancestor.
  private func refreshSticky(in v: UIView) {
    guard !stickyBindings.isEmpty else { return }
    if let binding = stickyBindings[ObjectIdentifier(v)] {
      sticky(v, binding.constraint)
    }
    for child in v.subviews { refreshSticky(in: child) }
  }

  func sticky(_ v: UIView, _ constraint: BakeStickyConstraint?) {
    let key = ObjectIdentifier(v)
    let old = stickyBindings[key]?.owner
    guard let constraint, constraint.edge_mask != 0 else {
      stickyBindings.removeValue(forKey: key)
      old?.setSticky(view: v, constraint: nil)
      return
    }
    let fixed = BakeEventFlagDecoder.isFixedPosition(edgeMask: constraint.edge_mask)
    var ancestor = v.superview
    var nearest: BakeScrollView?
    var outermost: BakeScrollView?
    while let parent = ancestor {
      if let scroll = parent as? BakeScrollView {
        nearest = nearest ?? scroll
        outermost = scroll
      }
      ancestor = parent.superview
    }
    let next = fixed ? outermost : nearest
    if old !== next { old?.setSticky(view: v, constraint: nil) }
    stickyBindings[key] = StickyBinding(constraint: constraint, owner: next)
    next?.setSticky(view: v, constraint: constraint)
  }

  static func withoutAnimations(_ update: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    UIView.performWithoutAnimation(update)
  }

  static func transform(_ v: UIView, _ t: BakeTransform2D, _ ox: Float, _ oy: Float) {
    if let box = v as? BakeView {
      box.applyDirectTransform(t, ox: CGFloat(ox), oy: CGFloat(oy))
      return
    }
    let layer = v.layer
    let anchor = CGPoint(x: CGFloat(ox) / 100, y: CGFloat(oy) / 100)
    if layer.anchorPoint != anchor {
      let old = layer.anchorPoint
      layer.position = CGPoint(x: layer.position.x + (anchor.x - old.x) * layer.bounds.width,
                               y: layer.position.y + (anchor.y - old.y) * layer.bounds.height)
      layer.anchorPoint = anchor
    }
    let base = CGAffineTransform(a: CGFloat(t.a), b: CGFloat(t.b), c: CGFloat(t.c),
                                 d: CGFloat(t.d), tx: CGFloat(t.tx), ty: CGFloat(t.ty))
    let state = bakeAuxState(for: v, create: true)
    state?.baseTransform = base
    let delta = state?.stickyOffset ?? .zero
    let combined = base.concatenating(CGAffineTransform(translationX: delta.x, y: delta.y))
    layer.transform = CATransform3DMakeAffineTransform(combined)
    bakeLayoutOuterRing(of: v)
  }

  static func custom(_ v: UIView, _ payload: BakeCustomPayload) {
    let value = BakeVNextPayloads.string(payload.utf8_ptr, payload.utf8_len)
    switch v {
    case let svg as BakeSvgView: svg.applySvg(value, tintArgb: payload.accent_argb)
    case let chart as BakeChartView:
      chart.applyChart(pointer: payload.floats_ptr, count: payload.floats_len, colorArgb: payload.accent_argb)
    case let video as BakeVideoView: video.applyPayload(value)
    case let swiftUI as BakeSwiftUIHostView: swiftUI.applyPayload(value)
    case let custom as BakeNativeCustomView: custom.applyCustomPayload(value)
    default: break
    }
  }

  static func accessibility(_ v: UIView, _ props: BakeResolvedA11y) {
    let descriptor = BakeVNextPayloads.accessibility(props)
    let target = (v as? BakeVNextInput)?.editor ?? v
    target.accessibilityIdentifier = descriptor.identifier
    target.accessibilityElementsHidden = descriptor.accessibilityElementsHidden
    target.accessibilityViewIsModal = descriptor.accessibilityViewIsModal
    target.accessibilityContainerType = descriptor.containerKind == .semanticGroup ? .semanticGroup : .none
    let context = BakeA11yViewContext(
      isTextView: v is BakeVNextText, hasSubviews: !v.subviews.isEmpty,
      hasAccessibleButtonChild: v.subviews.contains { $0.isAccessibilityElement && $0.accessibilityTraits.contains(.button) }
    )
    let leaf = descriptor.isAccessibilityElement(in: context)
    target.isAccessibilityElement = leaf
    target.accessibilityLabel = descriptor.resolvedLabel(isAccessibilityElement: leaf)
    let hint = BakeVNextPayloads.string(props.hint_ptr, props.hint_len)
    target.accessibilityHint = hint.isEmpty ? nil : hint
    if !(target is UIControl || target is UITextView) {
      target.accessibilityTraits = descriptor.traits.uiAccessibilityTraits
      target.accessibilityValue = descriptor.value
    }
  }
}
#endif
