#if canImport(UIKit)
import UIKit

/// The root an app's own native view was made for. A view in a `<Modal>` is not below the root's view.
@MainActor
enum BakeCustomViewRoot {
  /// Weak on both sides, so it keeps neither a view nor a root alive.
  private static let roots = NSMapTable<UIView, BakeNativeRootView>.weakToWeakObjects()

  static func set(_ root: BakeNativeRootView?, of view: UIView) {
    roots.setObject(root, forKey: view)
  }

  static func root(of view: UIView) -> BakeNativeRootView? {
    roots.object(forKey: view)
  }
}
#endif
