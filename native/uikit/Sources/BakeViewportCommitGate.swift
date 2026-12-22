import CoreGraphics

/// Everything one layout pass measures before it can size the page viewport.
struct BakeViewportInputs: Equatable, Sendable {
  /// The root's own size. Rotation and a host resize change it; a collapsing bar never does.
  var rootSize: CGSize
  /// The size the document lays out in (`100vh`, `useWindowDimensions()`).
  var viewport: CGSize
  /// `effectiveLayoutSafeInsets`: what the page box keeps clear.
  var layoutInsets: BakeRootInsets
  /// `env(safe-area-inset-*)`.
  var cssInsets: BakeRootInsets
  var tabBarInset: CGFloat
  /// The scroll view insets the page for an opaque bar (`contentInsetAdjustmentBehavior`).
  var adjustsForBar: Bool
  var hostsHeader: Bool
  var ignoresSafeArea: Bool
  var fitsContent: Bool
  var displayScale: Float = 1
}

/// The one decision about when a measured viewport reaches the document. Every caller of
/// `commitViewportIfNeeded` goes through it, whichever UIKit callback it came from.
///
/// A large-title bar changes height on every frame of the drag that collapses it. Laying the page
/// out at each height would move it under the finger, so a change that only the top bar can have
/// made waits until the drag and its deceleration end. Anything else commits at once.
struct BakeViewportCommitGate: Equatable, Sendable {
  enum Decision: Equatable, Sendable {
    case upToDate
    case waitForScroll
    case commit(sizeChanged: Bool, safeAreaChanged: Bool)
  }

  private(set) var committed: BakeViewportInputs?
  private(set) var isWaiting = false
  private(set) var commitCount = 0

  /// `reportedCssInsets` are the `env()` insets the document has now.
  mutating func decide(
    _ next: BakeViewportInputs,
    reportedCssInsets: BakeRootInsets,
    scrollInProgress: Bool
  ) -> Decision {
    let scaleChanged = committed.map { $0.displayScale != next.displayScale } ?? false
    let sizeChanged = scaleChanged || BakeRootLayoutLogic.viewportSizeChanged(
      next: next.viewport,
      previous: committed?.viewport ?? .zero,
      fitsContent: next.fitsContent
    )
    let layoutInsetsChanged = committed.map { !BakeRootInsets.insetsEqual($0.layoutInsets, next.layoutInsets) } ?? false
    let safeAreaChanged = layoutInsetsChanged || !BakeRootInsets.insetsEqual(reportedCssInsets, next.cssInsets)
    guard sizeChanged || safeAreaChanged else {
      // Keep the size the document really has, or steps below the tolerance would add up unseen.
      var current = next
      current.viewport = committed?.viewport ?? next.viewport
      current.layoutInsets = committed?.layoutInsets ?? next.layoutInsets
      committed = current
      isWaiting = false
      return .upToDate
    }
    if !scaleChanged, scrollInProgress, let committed,
       Self.onlyTopBarMoved(from: committed, to: next, reportedCssInsets: reportedCssInsets)
    {
      isWaiting = true
      return .waitForScroll
    }
    committed = next
    isWaiting = false
    commitCount += 1
    return .commit(sizeChanged: sizeChanged, safeAreaChanged: safeAreaChanged)
  }

  /// The document was laid out in `inputs` outside `decide` (the first frame of a bundle).
  mutating func begin(with inputs: BakeViewportInputs) {
    committed = inputs
    isWaiting = false
  }

  /// Whether the top insets, and the height they leave, are the only difference.
  private static func onlyTopBarMoved(
    from old: BakeViewportInputs,
    to new: BakeViewportInputs,
    reportedCssInsets: BakeRootInsets
  ) -> Bool {
    func sameBelowTop(_ a: BakeRootInsets, _ b: BakeRootInsets) -> Bool {
      var a = a
      a.top = b.top
      return BakeRootInsets.insetsEqual(a, b)
    }
    return abs(old.rootSize.width - new.rootSize.width) <= 0.5
      && abs(old.rootSize.height - new.rootSize.height) <= 0.5
      && sameBelowTop(old.layoutInsets, new.layoutInsets)
      && sameBelowTop(reportedCssInsets, new.cssInsets)
      && abs(old.tabBarInset - new.tabBarInset) <= 0.5
      && old.adjustsForBar == new.adjustsForBar
      && old.hostsHeader == new.hostsHeader
      && old.ignoresSafeArea == new.ignoresSafeArea
      && old.fitsContent == new.fitsContent
  }
}
