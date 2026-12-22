#if canImport(UIKit)
import ObjectiveC
import UIKit

/// The root an app's own native view was made for. A view in a `<Modal>` is not below the root's view.
@MainActor
enum BakeCustomViewRoot {
  private final class Link {
    weak var root: BakeNativeRootView?
    init(_ root: BakeNativeRootView) { self.root = root }
  }

  private static var key: UInt8 = 0

  static func set(_ root: BakeNativeRootView?, of view: UIView) {
    objc_setAssociatedObject(view, &key, root.map { Link($0) }, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
  }

  static func root(of view: UIView) -> BakeNativeRootView? {
    (objc_getAssociatedObject(view, &key) as? Link)?.root
  }
}
#endif
