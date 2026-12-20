#if canImport(UIKit)
import CBakeNativeRust
import UIKit

extension BakeNativeUIKitHost {
  func create(kind: BakeHostNodeKind, customType: UInt32) -> UIView {
    if UInt32(kind) == BAKE_HOST_CUSTOM || UInt32(kind) == BAKE_HOST_SWITCH {
      switch customType {
      case BAKE_CUSTOM_TYPE_DATE, BAKE_CUSTOM_TYPE_TIME, BAKE_CUSTOM_TYPE_DATETIME, BAKE_CUSTOM_TYPE_COLOR:
        services.viewsCreated += 1
        return BakeHostPicker.create(customType)
      default: break
      }
      if let subtype = Self.controlSubtype(customType) {
        let control = services.createView(kind: BAKE_VIEW_KIND_CONTROL)
        controlSubtypes.setObject(NSNumber(value: subtype), forKey: control)
        return control
      }
    }
    switch UInt32(kind) {
    case BAKE_HOST_TEXT_INPUT: return BakeHostLeaf()
    case BAKE_HOST_WEB_VIEW:
      return services.createCustomView(kind: BAKE_VIEW_KIND_CUSTOM, customTypeId: BakeWebView.customTypeId)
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
    switch UInt32(kind) {
    case BAKE_HOST_SCROLL_VIEW: return BakeScrollView()
    case BAKE_HOST_MODAL: return BakeModalView()
    case BAKE_HOST_SVG: return BakeSvgView()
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

  static func withoutAnimations(_ update: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    UIView.performWithoutAnimation(update)
  }

  static func transform(_ v: UIView, _ t: BakeTransform2D, _ ox: Float, _ oy: Float) {
    (v as? BakeHostLeaf)?.pendingTransform = (t, ox, oy)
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
    let value = BakeHostPayloads.string(payload.utf8_ptr, payload.utf8_len)
    if let label = view as? BakeText {
      label.applyInlineAccessibility(value)
    } else if value == "bake-portal-root" {
      view.isHidden = true
      view.isUserInteractionEnabled = false
      view.accessibilityElementsHidden = true
      services.portalRootView = view
    } else if value.hasPrefix("bake-portal:") {
      let parts = value.dropFirst("bake-portal:".count).split(separator: ":")
      if parts.count == 2, let host = Int(parts[0]), let portal = Int(parts[1]) {
        services.registerPortalView(view, hostId: host, portalId: portal)
      }
    } else if let leaf = view as? BakeHostLeaf {
      leaf.payload = value
    } else if view is BakeHeaderView || view is BakeTabBarView || view is BakeTextInput || view is BakeTextArea {
      BakeHostLeaf.apply(value, to: view)
    } else if let control = view as? BakeControlContainer {
      control.applyPayload(value, authorAppearance: payload.custom_type_id == BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
    } else {
      Self.custom(view, payload)
    }
  }

  static func custom(_ v: UIView, _ payload: BakeCustomPayload) {
    let value = BakeHostPayloads.string(payload.utf8_ptr, payload.utf8_len)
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
}
#endif
