#if canImport(UIKit)
import UIKit

/// `BakeRootMotion` with UIKit: the insets the page has, and a frame callback that runs only while the root moves.
extension BakeNativeRootView {
  /// The insets for the page. While the root only moves in the window, these stay as they were.
  func pageSafeAreaInsets() -> UIEdgeInsets {
    let current = safeAreaInsets
    guard !edgeInsetsEqual(current, takenSafeAreaInsets) else { return takenSafeAreaInsets }
    if rootMotion.takes(at: currentPlace(), animated: isMovedByAnimation()) {
      takenSafeAreaInsets = current
      stopWatchingMotion()
    } else {
      watchMotion()
    }
    return takenSafeAreaInsets
  }

  /// The root was laid out, or came into a window: its insets belong to this place, unless it waits for rest.
  func notePlaceOfInsets() {
    _ = pageSafeAreaInsets()
    let place = currentPlace()
    guard place == nil || !rootMotion.isMoving else { return }
    rootMotion.take(at: place)
    stopWatchingMotion()
  }

  func stopWatchingMotion() {
    rootMotionLink?.invalidate()
    rootMotionLink = nil
  }

  private func watchMotion() {
    guard rootMotionLink == nil else { return }
    let link = BakeNativeDisplayLink { [weak self] link in self?.motionFrame(at: link.timestamp) }
    link.add()
    rootMotionLink = link
  }

  private func motionFrame(at time: Double) {
    guard let place = currentPlace() else { return takeInsetsAtRest(nil) }
    if rootMotion.isAtRest(origin: place.origin, touched: isScrolledAround(), at: time) { takeInsetsAtRest(place) }
  }

  private func takeInsetsAtRest(_ place: BakeRootPlace?) {
    stopWatchingMotion()
    rootMotion.take(at: place)
    takenSafeAreaInsets = safeAreaInsets
    updateSafeAreaAndLayoutIfNeeded()
  }

  /// Nil without a window, and without a document: then nothing waits.
  private func currentPlace() -> BakeRootPlace? {
    guard let window, doc != nil else { return nil }
    let screen = hostViewController()?.viewIfLoaded.flatMap { $0.window === window ? $0 : nil } ?? window
    return BakeRootPlace(
      window: ObjectIdentifier(window),
      windowInsets: window.safeAreaInsets.bakeRootInsets,
      screenOrigin: screen.convert(screen.bounds.origin, to: window),
      screenInsets: screen.safeAreaInsets.bakeRootInsets,
      origin: convert(bounds.origin, to: window),
      size: bounds.size
    )
  }

  /// UIKit gives a view the insets of the end when an animation of it, or of a view around it, starts.
  private func isMovedByAnimation() -> Bool {
    if UIView.inheritedAnimationDuration > 0 { return true }
    var next: UIView? = self
    while let view = next {
      for key in view.layer.animationKeys() ?? [] {
        let path = (view.layer.animation(forKey: key) as? CAPropertyAnimation)?.keyPath ?? key
        if ["position", "bounds", "transform"].contains(where: path.hasPrefix) { return true }
      }
      next = view.superview
    }
    return false
  }

  private func isScrolledAround() -> Bool {
    var next = superview
    while let view = next {
      if let scroll = view as? UIScrollView, scroll.isTracking || scroll.isDragging || scroll.isDecelerating { return true }
      next = view.superview
    }
    return false
  }
}
#endif
