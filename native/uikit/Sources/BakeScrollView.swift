#if canImport(UIKit)
import CBakeNativeRust
import UIKit

// MARK: - BakeScrollView (with Sticky / Fixed Constraints + Scroll Offset Sync)

@MainActor
final class BakeScrollView: UIScrollView, UIScrollViewDelegate, BakeFramedView, BakePressableView {
  private struct StickyEntry {
    weak var view: UIView?
    var constraint: bake_sticky_constraint
  }

  weak var documentHost: BakeUIKitHost?
  /// How far the content can scroll, from the core. Nil in a scroll view that the core has no range for, as the one of
  /// the page: that one holds its children.
  private var coreRange: CGSize?
  /// No finger moves it sideways, however wide its content is. A command of the app does (CSS `overflow-x: hidden`).
  var holdsSideways = false
  /// Where it stood sideways before the finger came, or where the app has sent it since.
  private var heldX: CGFloat = 0
  private var drag = BakeScrollDrag()
  var dragOptions = BakeScrollSnap() {
    didSet { drag.updateGrid(dragOptions) }
  }
  var onDragEvent: (@MainActor (String, CGPoint) -> Void)?
  private var onScrollOffset: (@MainActor (CGPoint, CGSize) -> Void)?
  private var onAdjustedContentInsetChange: (@MainActor () -> Void)?
  private var onScrollDidSettle: (@MainActor () -> Void)?
  /// A finger is on the content, or it still coasts. Replaceable: a test cannot hold a real drag.
  var scrollActivity: @MainActor (BakeScrollView) -> Bool = { $0.isTracking || $0.isDragging || $0.isDecelerating }
  var isUserScrolling: Bool { scrollActivity(self) }
  private var stickyEntries: [ObjectIdentifier: StickyEntry] = [:]
  private var stickyViewport: CGSize = .zero
  private var contentSizeDirty: Bool = false
  private var lastVisual: bake_applied_visual?
  private var tapGesture: BakeNativeTapGesture?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    delegate = self
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    clipsToBounds = true
    contentInsetAdjustmentBehavior = .never
    keyboardDismissMode = .onDrag
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  /// Bit 3 (`0x08`) of `visual.border_curve` marks `pointer-events: none` / `box-none`.
  var bakePassesPointerThrough: Bool { ((lastVisual?.border_curve ?? 0) & 0x08) != 0 }

  func setPressHandler(_ handler: (@MainActor () -> Void)?) {
    if let existing = tapGesture { removeGestureRecognizer(existing) }
    tapGesture = handler.map { handler in BakeNativeTapGesture { _ in handler() } }
    if let tapGesture { addGestureRecognizer(tapGesture) }
  }

  override func accessibilityActivate() -> Bool {
    guard let tapGesture else { return super.accessibilityActivate() }
    tapGesture.invoke()
    return true
  }

  override var accessibilityElements: [Any]? {
    get { super.accessibilityElements ?? bakeOverflowAccessibilityElements }
    set { super.accessibilityElements = newValue }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = bakeHitTest(
      container: self,
      point: point,
      with: event,
      passesPointerThrough: bakePassesPointerThrough
    )
    return hit != nil && BakeCoasting.takes(self, event) ? self : hit
  }

  override func willMove(toSuperview newSuperview: UIView?) {
    super.willMove(toSuperview: newSuperview)
    if newSuperview == nil {
      bakeDetachOuterRing(of: self)
    }
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    bakeLayoutOuterRing(of: self)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateContentSizeIfNeeded()
    if !stickyEntries.isEmpty && stickyViewport != bounds.size { applyStickyOffsets() }
    // Called on every scroll: the box decorations stay put while the content scrolls
    // (background-attachment: scroll).
    bakePlaceBoxDecorations(of: self)
    bakeLayoutOuterRing(of: self)
  }

  /// The core sends a new range by itself. Nil when the view leaves the core.
  func applyScrollRange(_ range: CGSize?) {
    coreRange = range
    if range != nil { needNewContentSize() }
  }

  /// A child came, or has another frame. That says nothing where the core sends the range.
  func markContentSizeDirty() {
    if coreRange == nil { needNewContentSize() }
  }

  private func needNewContentSize() {
    if !contentSizeDirty {
      contentSizeDirty = true
      setNeedsLayout()
    }
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === panGestureRecognizer {
      // Dismissing on the first movement would remove a dialog form's keyboard
      // padding before the user could scroll its actions into view.
      let hierarchy = sequence(first: self as UIView, next: { $0.superview })
      keyboardDismissMode = hierarchy.contains { $0.bakeIsHoistedOverlay } ? .interactive : .onDrag
      let pt = panGestureRecognizer.location(in: self)
      let hit = hitTest(pt, with: nil)
      let axes = bakeEffectiveTouchActionAxes(from: hit, stopAt: self)
      if !axes.allowX && !axes.allowY {
        return false
      }
      let vel = panGestureRecognizer.velocity(in: self)
      if !axes.allowX && abs(vel.x) > abs(vel.y) {
        return false
      }
      if !axes.allowY && abs(vel.y) >= abs(vel.x) {
        return false
      }
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }

  func applyFrame(_ rect: CGRect) {
    let sizeChanged = bounds.size != rect.size
    bakeApplyFrame(self, rect)
    if sizeChanged {
      needNewContentSize()
    }
    applyStickyOffsets()
  }

  func applyVisual(_ visual: bake_applied_visual) {
    lastVisual = visual
    bakeApplyLayers(self, visual)
    bakeLayoutClipBackdrop(of: self)
    if bakeAuxState(for: self, create: false)?.effectsHostLayer != nil {
      suppressNativeBoxPaintForEffects()
      bakeLayoutEffectsHostLayer(of: self)
    }
  }

  func applyEffectsBitmap(
    padLeft: CGFloat,
    padTop: CGFloat,
    padRight: CGFloat,
    padBottom: CGFloat,
    widthPx: Int,
    heightPx: Int,
    rgba: UnsafePointer<UInt8>,
    rgbaLen: Int,
    scale: CGFloat
  ) {
    _ = padRight
    _ = padBottom
    guard bakeApplySuperlayerEffectsBitmap(
      to: self,
      padLeft: padLeft,
      padTop: padTop,
      widthPx: widthPx,
      heightPx: heightPx,
      rgba: rgba,
      rgbaLen: rgbaLen,
      scale: scale
    ) else { return }
    suppressNativeBoxPaintForEffects()
  }

  func clearEffectsBitmap() {
    guard bakeClearSuperlayerEffectsBitmap(of: self) else { return }
    if let v = lastVisual { applyVisual(v) }
  }

  private func suppressNativeBoxPaintForEffects() {
    backgroundColor = .clear
    layer.shadowOpacity = 0
    bakePaddingBoxBackground(of: self)?.isHidden = true
    // The bitmap lies behind the children: an opaque border stays above them.
    if bakeClipBorder != .above {
      layer.borderWidth = 0
      for sub in subviews where sub is BakeBorderRing {
        sub.isHidden = true
      }
    }
    bakeLayoutClipBackdrop(of: self)
    bakeAuxState(for: self, create: false)?.outerRingLayer?.isHidden = true
  }

  func setScrollHandler(_ handler: (@MainActor (CGPoint, CGSize) -> Void)?) {
    onScrollOffset = handler
  }

  func setAdjustedContentInsetHandler(_ handler: (@MainActor () -> Void)?) {
    onAdjustedContentInsetChange = handler
  }

  func setScrollSettleHandler(_ handler: (@MainActor () -> Void)?) {
    onScrollDidSettle = handler
  }

  override func adjustedContentInsetDidChange() {
    super.adjustedContentInsetDidChange()
    applyStickyOffsets()
    onAdjustedContentInsetChange?()
    onScrollOffset?(contentOffset, bounds.size)
  }

  func setSticky(view: UIView, constraint: bake_sticky_constraint?) {
    let key = ObjectIdentifier(view)
    if let constraint {
      stickyEntries[key] = StickyEntry(view: view, constraint: constraint)
    } else {
      stickyEntries.removeValue(forKey: key)
      view.bakeStickyOffset = .zero
    }
    applyStickyOffsets()
  }

  func updateContentSizeIfNeeded() {
    guard contentSizeDirty else { return }
    if let host = documentHost, host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.updateContentSizeIfNeeded() }
      return
    }
    contentSizeDirty = false
    if let range = coreRange {
      let next = CGSize(width: bounds.width + range.width, height: bounds.height + range.height)
      if contentSize != next { contentSize = next }
      return
    }
    var maxW: CGFloat = bounds.width
    var maxH: CGFloat = bounds.height
    // A background the scroll view draws in a subview (BakeDecorationView) follows the visible
    // bounds: it is not content.
    for sub in subviews where !(sub is BakeDecorationView) {
      // Use untransformed layout bounds + position when a sticky offset is applied
      let sticky = sub.bakeStickyOffset
      let f = sub.frame
      maxW = max(maxW, f.maxX - sticky.x)
      maxH = max(maxH, f.maxY - sticky.y)
    }
    let next = CGSize(width: maxW, height: maxH)
    if contentSize != next { contentSize = next }
  }

  func applyStickyOffsets() {
    guard !stickyEntries.isEmpty else { return }
    stickyViewport = bounds.size
    let inset = adjustedContentInset
    let scrollX = Float(contentOffset.x + inset.left)
    let scrollY = Float(contentOffset.y + inset.top)
    let vpW = Float(max(0, bounds.width - inset.left - inset.right))
    let vpH = Float(max(0, bounds.height - inset.top - inset.bottom))

    // Resolve parents from their constraints so dictionary order and the previous frame
    // cannot change a nested sticky view's position.
    func remainingScroll(above view: UIView) -> (Float, Float) {
      var ancestor = view.superview
      while let parent = ancestor, parent !== self {
        if let entry = stickyEntries[ObjectIdentifier(parent)], !parent.bakeIsHoistedOverlay {
          let (x, y) = remainingScroll(above: parent)
          let offset = bake_native_sticky_offset(entry.constraint, x, y, vpW, vpH)
          return (x - offset.x, y - offset.y)
        }
        ancestor = parent.superview
      }
      return (scrollX, scrollY)
    }

    var staleKeys: [ObjectIdentifier] = []
    for (key, entry) in stickyEntries {
      guard let v = entry.view else {
        staleKeys.append(key)
        continue
      }
      if v.bakeIsHoistedOverlay {
        if v.bakeStickyOffset != .zero {
          v.bakeStickyOffset = .zero
        }
        continue
      }
      let (x, y) = stickyEntries.count == 1 ? (scrollX, scrollY) : remainingScroll(above: v)
      let offset = bake_native_sticky_offset(entry.constraint, x, y, vpW, vpH)
      v.bakeStickyOffset = CGPoint(x: CGFloat(offset.x), y: CGFloat(offset.y))
    }
    for k in staleKeys {
      stickyEntries.removeValue(forKey: k)
    }
  }

  func resetScrollDrag() {
    drag = BakeScrollDrag()
    dragOptions = BakeScrollSnap()
    onDragEvent = nil
  }

  private func emitDrag(_ event: String?) {
    if let event { onDragEvent?(event, contentOffset) }
  }

  private func snapped(_ proposed: CGPoint) -> CGPoint {
    let inset = adjustedContentInset
    let snap = drag.snap
    if snap.horizontal {
      let x = snap.target(proposed.x, viewport: bounds.width, content: contentSize.width, start: inset.left, end: inset.right)
      return CGPoint(x: x, y: proposed.y)
    }
    let y = snap.target(proposed.y, viewport: bounds.height, content: contentSize.height, start: inset.top, end: inset.bottom)
    return CGPoint(x: proposed.x, y: y)
  }

  func scrollViewWillEndDragging(
    _ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>
  ) {
    targetContentOffset.pointee = snapped(targetContentOffset.pointee)
    if holdsSideways { targetContentOffset.pointee.x = heldX }
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    emitDrag(drag.begin(dragOptions))
    if keyboardDismissMode == .onDrag {
      window?.endEditing(true)
    }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if !isUserScrolling {
      heldX = contentOffset.x
    } else if holdsSideways {
      // The content can have become narrower since. Not by `contentOffset`, which would end a fling.
      let inset = adjustedContentInset
      let x = min(heldX, max(-inset.left, contentSize.width + inset.right - bounds.width))
      if contentOffset.x != x { bounds.origin.x = x }
    }
    applyStickyOffsets()
    onScrollOffset?(scrollView.contentOffset, scrollView.bounds.size)
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    emitDrag(drag.lift())
    if !decelerate {
      // Without a fling UIKit may never move to the proposed target.
      let target = snapped(contentOffset)
      if target != contentOffset { super.setContentOffset(target, animated: false) }
      reportRest()
    }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
    reportRest()
  }

  private func reportRest() {
    emitDrag(drag.settle())
    onScrollDidSettle?()
  }

  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
    settleIfIdle()
  }

  func scrollViewDidScrollToTop(_ scrollView: UIScrollView) {
    settleIfIdle()
  }

  /// An outer scroll took the touch. Finish this gesture even if UIKit already cleared isDecelerating.
  func stopCoasting() {
    super.setContentOffset(contentOffset, animated: false)
    settleWhenIdle()
  }

  /// A programmatic offset stops a coasting scroll view without `scrollViewDidEndDecelerating`.
  override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) {
    let interruptsDeceleration = isDecelerating
    let waitsForAnimation = animated && drag.snap.reportsDrag
    // A lift listener can scroll before UIKit raises isDecelerating. Cancel before delegate reentry.
    drag.cancelPendingRest()
    heldX = contentOffset.x
    super.setContentOffset(contentOffset, animated: animated)
    if interruptsDeceleration && (!waitsForAnimation || contentOffset == self.contentOffset) { settleWhenIdle() }
  }

  /// Disabling scrolling (a modal locks the page) also ends a drag or a fling.
  override var isScrollEnabled: Bool {
    didSet {
      if oldValue && !isScrollEnabled { settleWhenIdle() }
    }
  }

  /// UIKit clears its scroll flags after the callback that ends the scroll.
  private func settleWhenIdle() {
    guard onScrollDidSettle != nil || drag.snap.reportsDrag else { return }
    DispatchQueue.main.async { [weak self] in self?.settleIfIdle() }
  }

  private func settleIfIdle() {
    if !isUserScrolling {
      if !isScrollEnabled { emitDrag(drag.lift()) }
      reportRest()
    }
  }
}
#endif
