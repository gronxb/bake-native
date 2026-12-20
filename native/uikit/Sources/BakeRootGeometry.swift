#if canImport(UIKit)
import UIKit

extension BakeNativeRootView {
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
}
#endif
