#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit

extension BakeNativeRootView {
  func invokeKeyboardModuleForTesting(_ method: String, args: [Any] = []) -> Any? {
    switch host.invokeModule(reqId: 0, module: "Keyboard", method: method, args: args) {
    case .sync(let value): return value
    case .asyncPending: return "__async__"
    case .error(let msg): return "__error__:\(msg)"
    }
  }

  /// `view`'s box in the core's page coordinates (`getBoundingClientRect()`).
  func coreRectForTesting(_ view: UIView) -> CGRect? {
    guard let node = host.findNode(for: view) else { return nil }
    var f = bake_frame()
    bake_native_node_get_rect(node, &f)
    return CGRect(x: CGFloat(f.x), y: CGFloat(f.y), width: CGFloat(f.w), height: CGFloat(f.h))
  }

  func simulateCommitForTesting() {
    guard let doc, viewportSize.width > 0, viewportSize.height > 0 else { return }
    var stats = bake_commit_stats()
    bake_native_doc_commit_current(doc, &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
  }
}

extension BakeText {
  func applyTextForTesting(
    _ str: String,
    fontSize: Float,
    lineHeight: Float,
    insets: UIEdgeInsets = .zero
  ) {
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = fontSize
    meta.weight = 400
    meta.line_height = lineHeight
    meta.inset_top = Float(insets.top)
    meta.inset_right = Float(insets.right)
    meta.inset_bottom = Float(insets.bottom)
    meta.inset_left = Float(insets.left)
    applyText(str, meta: meta)
  }
}

extension BakeUIKitHost {
  /// A view that a test makes itself, with the fonts that `createView` gives a view of this host.
  func adoptForTesting<V: UIView>(_ view: V) -> V {
    switch view {
    case let text as BakeText: text.fonts = fonts
    case let field as BakeTextInput: field.fonts = fonts
    case let area as BakeTextArea: area.fonts = fonts
    case let control as BakeControlContainer: control.fonts = fonts
    default: break
    }
    return view
  }

  func setStickyForTesting(
    view: UIView,
    edgeMask: UInt32,
    insetTop: Float = 0,
    insetRight: Float = 0,
    insetBottom: Float = 0,
    insetLeft: Float = 0,
    flowX: Float = 0,
    flowY: Float = 0,
    flowW: Float = 0,
    flowH: Float = 0,
    limitX: Float = 0,
    limitY: Float = 0,
    limitW: Float = 0,
    limitH: Float = 0
  ) {
    var c = bake_sticky_constraint()
    c.edge_mask = edgeMask
    c.inset_top = insetTop
    c.inset_right = insetRight
    c.inset_bottom = insetBottom
    c.inset_left = insetLeft
    c.flow_x = flowX
    c.flow_y = flowY
    c.flow_w = flowW
    c.flow_h = flowH
    c.limit_x = limitX
    c.limit_y = limitY
    c.limit_w = limitW
    c.limit_h = limitH
    setSticky(view: view, constraint: edgeMask == 0 ? nil : c)
  }
}
#endif
