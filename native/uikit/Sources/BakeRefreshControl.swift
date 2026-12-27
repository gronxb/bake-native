#if canImport(UIKit)
import UIKit

/// The system's pull to refresh in a scroller of ours (docs/design/pull-to-refresh.md). It is there while the scroller
/// has an `onRefresh` or loads. UIKit adds it to the scroller's subviews, and it is not one of the core's children.
@MainActor
final class BakeRefreshControl: UIRefreshControl, BakeDecorationView {}

extension BakeUIKitHost {
  func setRefreshColor(_ view: UIView, argb: UInt32) {}
  func setOnRefresh(_ view: UIView, _ on: Bool) {}
  func setRefreshing(_ view: UIView, _ refreshing: Bool) {}
}
#endif
