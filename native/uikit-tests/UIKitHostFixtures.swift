#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit

extension BakeNativeRootView {
  /// The core's document itself, for a test that keeps the root open while it uses it.
  var core: OpaquePointer? { doc?.use { $0 } }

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

  /// Commits, and brings the label its font as the app does after each of its commits.
  func commitForTesting(width: Float, height: Float) {
    guard let doc else { return }
    doc.use { core in _ = bake_native_doc_commit(core, width, height) }
    host.applyEffects(doc: doc)
  }

  /// The width of a word on one line in the font of `box`: the one that the core gives it, and the one that the label
  /// draws. They differ when the core measures in another font than the label has.
  func wordWidthsForTesting(like box: String, width: Float, height: Float) -> (core: CGFloat, label: CGFloat, pixel: CGFloat)? {
    let word = "$121.42"
    let style = "width: auto; min-width: 0; height: auto; min-height: 0; padding: 0; overflow: visible; letter-spacing: 0"
    guard let core, let node = bake_native_node_create(core, 1) else { return nil }
    bake_native_node_set_attr(node, "class", 5, box, box.utf8.count)
    bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
    bake_native_node_set_text(node, word, word.utf8.count)
    bake_native_node_insert(bake_native_doc_root(core), node, nil)
    commitForTesting(width: width, height: height)
    guard let view = bake_native_node_view(node), let label = bakeMountedView(view) as? BakeText,
          let font = label.font, let meta = label.lastMeta else { return nil }
    let drawn = label.makeCoreTextAttributedString(word, meta: meta, fallbackFont: font, baseAttrs: [.font: font]).attr
    let line = CTLineCreateWithAttributedString(drawn)
    return (
      label.bounds.width - label.contentInsets.left - label.contentInsets.right,
      CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)), 1 / CGFloat(label.textScale)
    )
  }

  func simulateCommitForTesting() {
    guard let doc, viewportSize.width > 0, viewportSize.height > 0 else { return }
    var stats = bake_commit_stats()
    doc.use { core in bake_native_doc_commit_current(core, &stats) }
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
