#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension BakeVNextUIKitHost {
  func create(kind: BakeHostNodeKind, customType: UInt32) -> UIView {
    if let services {
      if UInt32(kind) == BAKE_HOST_CUSTOM || UInt32(kind) == BAKE_HOST_SWITCH {
        switch customType {
        case BAKE_CUSTOM_TYPE_HEADER: return services.createView(kind: BAKE_VIEW_KIND_HEADER)
        case BAKE_CUSTOM_TYPE_TABBAR: return services.createView(kind: BAKE_VIEW_KIND_TABBAR)
        case BAKE_CUSTOM_TYPE_DATE, BAKE_CUSTOM_TYPE_TIME, BAKE_CUSTOM_TYPE_DATETIME, BAKE_CUSTOM_TYPE_COLOR:
          services.viewsCreated += 1
          return BakeVNextPicker.create(customType)
        default: break
        }
        if let subtype = Self.controlSubtype(customType) {
          let control = services.createView(kind: BAKE_VIEW_KIND_CONTROL)
          controlSubtypes.setObject(NSNumber(value: subtype), forKey: control)
          return control
        }
      }
      switch UInt32(kind) {
      case BAKE_HOST_TEXT_INPUT: return BakeVNextLeaf()
      case BAKE_HOST_VIEW where customType == BAKE_CUSTOM_TYPE_CONTROL:
        let leaf = BakeVNextLeaf()
        services.pendingChrome.append(BakeUIKitHost.WeakViewBox(leaf))
        return leaf
      case BAKE_HOST_LIST: return services.createView(kind: BAKE_VIEW_KIND_LIST)
      case BAKE_HOST_TEXT: return services.createView(kind: BAKE_VIEW_KIND_TEXT)
      case BAKE_HOST_IMAGE: return services.createView(kind: BAKE_VIEW_KIND_IMAGE)
      case BAKE_HOST_ACTIVITY_INDICATOR, BAKE_HOST_SWITCH, BAKE_HOST_SLIDER:
        return services.createView(kind: BAKE_VIEW_KIND_CONTROL)
      case BAKE_HOST_CUSTOM:
        if customType == 0 || customType == BAKE_CUSTOM_TYPE_CONTROL || customType == BAKE_CUSTOM_TYPE_AUTHOR_CONTROL {
          return services.createView(kind: BAKE_VIEW_KIND_CONTROL)
        }
        return services.createCustomView(kind: BAKE_VIEW_KIND_CUSTOM, customTypeId: customType)
      default: services.viewsCreated += 1
      }
    }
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

  // ControlKind codes from bake-core/controls.rs. The broad switch patch
  // alone cannot distinguish a toggle from a checkbox or radio.
  private static func controlSubtype(_ type: UInt32) -> UInt8? {
    switch type {
    case BAKE_CUSTOM_TYPE_CHECKBOX: return 2
    case BAKE_CUSTOM_TYPE_RADIO: return 12
    case BAKE_CUSTOM_TYPE_SELECT: return 4
    case BAKE_CUSTOM_TYPE_PROGRESS: return 5
    case BAKE_CUSTOM_TYPE_METER: return 7
    default: return nil
    }
  }

  func insert(_ child: UIView, into parent: UIView, at index: Int) {
    defer { refreshSticky(in: child) }
    if let services { services.insertChild(parent: parent, child: child, index: index); return }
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
    if let services { services.removeChild(parent: parent, child: child); return }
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
    if let services { services.applyFrame(v, rect); return }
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
    (v as? BakeVNextLeaf)?.pendingTransform = (t, ox, oy)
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

  func applyPayload(_ payload: BakeCustomPayload, to view: UIView) {
    let value = BakeVNextPayloads.string(payload.utf8_ptr, payload.utf8_len)
    if value == "bake-portal-root" {
      view.isHidden = true
      view.isUserInteractionEnabled = false
      view.accessibilityElementsHidden = true
      services?.portalRootView = view
    } else if value.hasPrefix("bake-portal:") {
      let parts = value.dropFirst("bake-portal:".count).split(separator: ":")
      if parts.count == 2, let host = Int(parts[0]), let portal = Int(parts[1]) {
        services?.registerPortalView(view, hostId: host, portalId: portal)
      }
    } else if let leaf = view as? BakeVNextLeaf {
      leaf.payload = value
    } else if view is BakeHeaderView || view is BakeTabBarView || view is BakeTextInput || view is BakeTextArea {
      BakeVNextLeaf.apply(value, to: view)
    } else if let control = view as? BakeControlContainer {
      control.applyPayload(value, authorAppearance: payload.custom_type_id == BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
    } else {
      Self.custom(view, payload)
    }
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
      isTextView: v is BakeVNextText || v is BakeText, hasSubviews: !v.subviews.isEmpty,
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
