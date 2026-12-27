#if canImport(UIKit)
import UIKit

/// The system's pull to refresh in a scroller of ours (docs/design/pull-to-refresh.md). UIKit decides when a pull is far
/// enough, and the app's `refreshing` when it ends. UIKit adds the control to the scroller's subviews, and it is not one
/// of the core's children.
@MainActor
final class BakeRefreshControl: UIRefreshControl, BakeDecorationView {
  /// The scroller has an `onRefresh`.
  var hears = false
  /// What the app said last.
  private(set) var loads = false
  var onPull: (() -> Void)?
  /// Replaceable: a test has no finger.
  var fingerIsDown: (UIScrollView) -> Bool = { $0.isTracking }

  private weak var scroller: UIScrollView?
  /// The app's word since the last `settle`. A pull that waits for its answer goes on through any other change.
  private var answer: Bool?
  /// Out of its window since the last `catchUp`, as in a scroller that is hidden.
  private var left = false
  private lazy var pulled = BakeNativeTargetAction { [weak self] _ in
    if let self, self.hears, !self.loads { self.onPull?() }
  }

  init(of scroller: UIScrollView) {
    self.scroller = scroller
    super.init()
    addTarget(pulled, action: BakeNativeTargetAction.selector, for: .valueChanged)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  func say(_ refreshing: Bool) {
    loads = refreshing
    answer = refreshing
  }

  /// Brings the control in line with the props. The control is there while someone listens or the app loads.
  func settle() {
    guard let scroller else { return }
    if answer == false && isRefreshing { endRefreshing() }
    answer = nil
    let control = hears || loads ? self : nil
    if scroller.refreshControl !== control { scroller.refreshControl = control }
    beginIfReady()
  }

  /// UIKit shows a spinner that begins without a pull only when the content has made room for it. It does so at the top and
  /// under no finger, as `revealsOnIos` in cases.json says.
  private func beginIfReady() {
    guard loads, !isRefreshing, window != nil, let scroller, !scroller.bounds.isEmpty else { return }
    let top = -scroller.adjustedContentInset.top
    if scroller.contentOffset.y == top && !fingerIsDown(scroller) {
      scroller.setContentOffset(CGPoint(x: scroller.contentOffset.x, y: top - frame.height), animated: false)
    }
    beginRefreshing()
  }

  /// A spinner that left the window begins again when it is back, because the scroller may stand at its start then.
  private func catchUp() {
    if left && isRefreshing { endRefreshing() }
    left = false
    beginIfReady()
  }

  private func beginLater() {
    guard left || loads && !isRefreshing else { return }
    DispatchQueue.main.async { [weak self] in self?.catchUp() }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { left = true }
    beginLater()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    beginLater()
  }
}

extension BakeUIKitHost {
  func setRefreshColor(_ view: UIView, argb: UInt32) {
    // A hidden scroller sends 0.
    refreshControl(of: view)?.tintColor = bakeColor(argb)
  }

  func setOnRefresh(_ view: UIView, _ on: Bool) {
    guard let control = refreshControl(of: view) else { return }
    control.hears = on
    settleLater(control)
  }

  func setRefreshing(_ view: UIView, _ refreshing: Bool) {
    guard let control = refreshControl(of: view) else { return }
    control.say(refreshing)
    settleLater(control)
  }

  private func refreshControl(of view: UIView) -> BakeRefreshControl? {
    let key = ObjectIdentifier(view)
    if let control = refreshControls[key] { return control }
    guard let scroller = view as? UIScrollView else { return nil }
    let control = BakeRefreshControl(of: scroller)
    control.onPull = { [weak self, weak scroller] in
      guard let self, let scroller, let node = self.viewToNode[ObjectIdentifier(scroller)] else { return }
      self.onDispatchEvent?(node, "refresh", 0, nil)
    }
    refreshControls[key] = control
    return control
  }

  /// The core calls inside its commit. The control scrolls the content, and the core hears of that.
  private func settleLater(_ control: BakeRefreshControl) {
    if docPtr == nil { control.settle() } else { enqueueCommand { [weak control] in control?.settle() } }
  }
}
#endif
