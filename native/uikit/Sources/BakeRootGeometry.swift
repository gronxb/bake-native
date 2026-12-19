#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // MARK: - Coordinate & Testing Hooks

  var pageViewportOrigin: CGPoint {
    if usesPageScrollView {
      return CGPoint(
        x: pageScrollView.frame.origin.x + pageScrollView.adjustedContentInset.left,
        y: pageScrollView.frame.origin.y + pageScrollView.adjustedContentInset.top
      )
    }
    return pageContentView.frame.origin
  }

  var pageScrollOffset: CGPoint {
    guard usesPageScrollView else { return .zero }
    return CGPoint(
      x: pageScrollView.contentOffset.x + pageScrollView.adjustedContentInset.left,
      y: pageScrollView.contentOffset.y + pageScrollView.adjustedContentInset.top
    )
  }

  var pageScrollViewForTesting: BakeScrollView { pageScrollView }
  var pageContentViewForTesting: UIView { pageContentView }
  var viewportSizeForTesting: CGSize { viewportSize }
  var lastReportedCssSafeInsetsForTesting: UIEdgeInsets { lastReportedCssSafeInsets }
  /// The `state` of each keyboard event queued for JS (no runtime in unit tests), in order.
  var queuedKeyboardStatesForTesting: [String] {
    pendingHostEvents.compactMap { $0.0 == "__bakeKeyboard" ? ($0.1 as? [String: Any])?["state"] as? String : nil }
  }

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

  func syncSystemBarsForTesting() {
    syncSystemBarsToPageBackground()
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
#endif
